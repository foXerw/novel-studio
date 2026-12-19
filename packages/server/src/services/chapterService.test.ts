import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  ChapterDraftSchema,
  countCharacters,
  newId,
  nowIso,
  type BlueprintDraft,
  type ChapterContextPreview,
  type ExtractionCandidate
} from '@novel-studio/core'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CHAPTER_PROMPT_VERSION_ID,
  CHAPTER_SYSTEM,
  buildChapterPrompt
} from '../ai/prompts'
import { FakeAiProvider } from '../ai/providers/fake'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { ChapterContextService } from './chapterContext'
import { ChapterService } from './chapterService'

const draftMeta = {
  model: 'test-model',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

const longContent = '雨落在城墙上。'.repeat(80)
const validDraftResponse = {
  content: longContent,
  summary: '守夜人发现钟声停了。'
}

/** A preview whose entities section was dropped by the context budget. */
const previewWithDroppedEntities: ChapterContextPreview = {
  sections: [
    {
      id: 'story',
      label: '故事核心',
      content: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
      estimatedTokens: 12,
      included: true
    },
    {
      id: 'chapter-plan',
      label: '本章计划',
      content: '第一章 雨夜\n少年第一次听见影子说话。\n节拍：\n- 雨夜相遇\n- 影子开口',
      estimatedTokens: 18,
      included: true
    },
    {
      id: 'entities',
      label: '实体',
      content: '不应进入提示词的实体内容',
      estimatedTokens: 10,
      included: false
    },
    {
      id: 'anchors',
      label: '锚点',
      content: '【必须】雨夜初遇\n少年第一次听见影子说话',
      estimatedTokens: 14,
      included: true
    },
    {
      id: 'instruction',
      label: '作者指令',
      content: '节奏快一点',
      estimatedTokens: 3,
      included: true
    }
  ],
  totalEstimatedTokens: 57,
  budgetTokens: 12000,
  droppedFor: ['实体']
}

function makeDraft(): BlueprintDraft {
  return {
    premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
    storyContract: {
      genre: '奇幻',
      tone: '温暖而神秘',
      themes: ['成长', '身份认同'],
      audience: '青少年奇幻读者',
      endingDirection: '少年接受光影共存。'
    },
    entities: [
      {
        key: 'boy',
        type: 'character',
        name: '少年',
        aliases: ['守夜人'],
        summary: '在雨夜守城的失忆少年。'
      },
      {
        key: 'shadow',
        type: 'character',
        name: '影子',
        aliases: [],
        summary: '记得被抹去王国的影子。'
      }
    ],
    bibleEntries: [
      {
        entityKey: 'boy',
        kind: 'trait',
        title: '影子同盟',
        content: '少年能与自己的影子对话。'
      },
      {
        entityKey: null,
        kind: 'rule',
        title: '雨夜规则',
        content: '雨夜中影子可以短暂实体化。'
      }
    ],
    anchors: [
      {
        title: '雨夜初遇',
        description: '少年第一次听见影子说话',
        type: 'event',
        hardness: 'must'
      },
      {
        title: '钟声停止',
        description: '城里的钟声在雨里停下',
        type: 'event',
        hardness: 'should'
      }
    ],
    plan: [
      {
        key: 'v1',
        level: 'volume',
        title: '第一卷 雨夜启程',
        summary: '少年发现自己能与影子对话。',
        beats: [],
        children: [
          {
            key: 'v1c1',
            level: 'chapter',
            title: '第一章 雨夜',
            summary: '少年第一次听见影子说话。',
            beats: ['雨夜相遇', '影子开口'],
            children: []
          },
          {
            key: 'v1c2',
            level: 'chapter',
            title: '第二章 无光之城',
            summary: '少年跟随影子进入被抹去的城市。',
            beats: ['踏入城门', '影子开口'],
            children: []
          },
          {
            key: 'v1c3',
            level: 'chapter',
            title: '第三章 守光会',
            summary: '少年直面守光会的秘密。',
            beats: ['会面', '真相'],
            children: []
          }
        ]
      }
    ]
  }
}

interface ServiceFixtureOptions {
  /** Skip `materializeFromPlan` so tests can assert `list` materializes. */
  materialize?: boolean
}

interface ServiceFixture {
  dir: string
  sqlite: SqliteDatabase
  blueprint: BlueprintRepository
  chapters: ChapterRepository
  consistency: ConsistencyRepository
  context: ChapterContextService
  service: ChapterService
  /** Materialized chapter ids in narrative order. */
  chapterIds: string[]
  /** Commits the first chapter and returns its id. */
  commitFirstChapter(): string
}

const activeFixtures: ServiceFixture[] = []

afterEach(() => {
  for (const fixture of activeFixtures.splice(0)) {
    fixture.sqlite.close()
    rmSync(fixture.dir, { recursive: true, force: true })
  }
})

/**
 * Marks a draft revision analysis-ready without calling AI so the Canon commit
 * gate is satisfied. The repository tests own candidate application details.
 */
function markAnalysisReady(
  sqlite: SqliteDatabase,
  chapterId: string,
  revisionId: string
): void {
  const now = nowIso()
  sqlite
    .prepare<[string]>(
      "UPDATE chapter_revisions SET analysis_status = 'ready', analysis_error = NULL WHERE id = ?"
    )
    .run(revisionId)
  sqlite
    .prepare<[string, string, string, string, string, string]>(
      `INSERT INTO extraction_runs (
         id, chapter_id, revision_id, status, stats_json, started_at, finished_at
       ) VALUES (?, ?, ?, 'done', ?, ?, ?)`
    )
    .run(
      newId(),
      chapterId,
      revisionId,
      JSON.stringify({
        chapterTime: { label: null, startTick: null, endTick: null },
        total: 0,
        pending: 0,
        accepted: 0,
        rejected: 0
      }),
      now,
      now
    )
}

/**
 * Real file-backed project database with an approved blueprint driven through
 * the real blueprint/chapter repositories and the chapter context service.
 */
function createServiceFixture(options: ServiceFixtureOptions = {}): ServiceFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-chapter-service-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  try {
    applyProjectMigrations(sqlite)
    const now = nowIso()
    sqlite
      .prepare<[string, string, string, string]>(
        'INSERT INTO project (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)'
      )
      .run(newId(), '测试项目', now, now)

    const blueprint = new BlueprintRepository(sqlite)
    const chapters = new ChapterRepository(sqlite)
    const view = blueprint.saveDraft(makeDraft())
    for (const anchor of view.anchors) {
      if (anchor.hardness === 'must') {
        blueprint.approveAnchor(anchor.id)
      }
    }
    blueprint.approve()

    let chapterIds: string[] = []
    if (options.materialize !== false) {
      chapters.materializeFromPlan()
      chapterIds = chapters.list().map((chapter) => chapter.id)
    }

    const consistency = new ConsistencyRepository(sqlite)
    const context = new ChapterContextService({ blueprint, chapters, consistency })
    const service = new ChapterService({ chapters, consistency, context })
    const fixture: ServiceFixture = {
      dir,
      sqlite,
      blueprint,
      chapters,
      consistency,
      context,
      service,
      chapterIds,
      commitFirstChapter: () => {
        const chapterId = chapterIds[0]!
        const draft = chapters.createDraft(
          chapterId,
          { content: '第一章正文。', summary: '第一章摘要。' },
          draftMeta
        )
        markAnalysisReady(sqlite, chapterId, draft.revision!.id)
        chapters.commit(chapterId, draft.revision!.id)
        return chapterId
      }
    }
    activeFixtures.push(fixture)
    return fixture
  } catch (error) {
    sqlite.close()
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
}

async function captureAppError(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)
    return error as AppError
  }
  throw new Error('预期 Promise 因 AppError 拒绝，但它成功了')
}

describe('chapter prompts', () => {
  it('exposes the versioned chapter prompt id', () => {
    expect(CHAPTER_PROMPT_VERSION_ID).toBe('chapter.generate.v2')
  })

  it('states the JSON-only rule, target lengths, and canon constraints in Chinese', () => {
    expect(CHAPTER_SYSTEM).toContain('只输出 JSON，不要 Markdown 围栏')
    expect(CHAPTER_SYSTEM).toContain('content')
    expect(CHAPTER_SYSTEM).toContain('summary')
    expect(CHAPTER_SYSTEM).toContain('中文')
    expect(CHAPTER_SYSTEM).toContain('中文字符')
    expect(CHAPTER_SYSTEM).toContain('2500–3500')
    expect(CHAPTER_SYSTEM).toContain('150–250')
    expect(CHAPTER_SYSTEM).toContain('已批准')
    expect(CHAPTER_SYSTEM).toContain('本章计划')
    expect(CHAPTER_SYSTEM).toContain('锚点')
    expect(CHAPTER_SYSTEM).toContain('Bible')
  })

  it('builds a prompt containing included sections in order and excluding dropped ones', () => {
    const prompt = buildChapterPrompt(previewWithDroppedEntities)

    expect(prompt).toContain('## 故事核心')
    expect(prompt).toContain('## 本章计划')
    expect(prompt).toContain('## 锚点')
    expect(prompt).not.toContain('## 实体')
    expect(prompt).not.toContain('不应进入提示词的实体内容')
    expect(prompt.indexOf('## 本章计划')).toBeLessThan(prompt.indexOf('## 锚点'))
    expect(prompt.indexOf('## 故事核心')).toBeLessThan(prompt.indexOf('## 本章计划'))
    expect(prompt.indexOf('## 锚点')).toBeLessThan(prompt.indexOf('## 作者指令'))
    expect(prompt).toContain('节奏快一点')
  })

  it('renders section contents verbatim under their labels', () => {
    const prompt = buildChapterPrompt(previewWithDroppedEntities)
    const plan = previewWithDroppedEntities.sections.find(
      (section) => section.id === 'chapter-plan'
    )!

    expect(prompt).toContain(`## ${plan.label}\n${plan.content}`)
    expect(prompt).toContain('【必须】雨夜初遇')
  })
})

describe('ChapterService', () => {
  it('materializes approved chapters before listing', () => {
    const fixture = createServiceFixture({ materialize: false })
    expect(fixture.chapters.list()).toHaveLength(0)

    const list = fixture.service.list()

    expect(list.map((chapter) => chapter.title)).toEqual([
      '第一章 雨夜',
      '第二章 无光之城',
      '第三章 守光会'
    ])
    expect(fixture.chapters.list()).toHaveLength(3)
  })

  it('gets a hydrated chapter and propagates NOT_FOUND', () => {
    const fixture = createServiceFixture()

    const view = fixture.service.get(fixture.chapterIds[1]!)
    expect(view.chapter.title).toBe('第二章 无光之城')
    expect(view.revision).toBeNull()
    expect(view.plan.beats).toEqual(['踏入城门', '影子开口'])

    expect(() => fixture.service.get('missing-chapter')).toThrowError(
      expect.objectContaining({ code: 'NOT_FOUND' })
    )
  })

  it('delegates context previews with the instruction', () => {
    const fixture = createServiceFixture()

    const preview = fixture.service.previewContext(fixture.chapterIds[1]!, '节奏快一点')

    expect(preview).toEqual(fixture.context.preview(fixture.chapterIds[1]!, '节奏快一点'))
    expect(preview.sections[preview.sections.length - 1]).toMatchObject({
      id: 'instruction',
      label: '作者指令',
      content: '节奏快一点',
      included: true
    })
  })

  it('generates a schema-valid draft from assembled context and records its metadata', async () => {
    const fixture = createServiceFixture()
    const chapterId = fixture.chapterIds[0]!
    const provider = new FakeAiProvider()
    provider.enqueue(validDraftResponse, { inputTokens: 120, outputTokens: 80 })
    const usages: AiGenerationUsage[] = []

    const view = await fixture.service.generateDraft({
      chapterId,
      instruction: '节奏快一点',
      provider,
      model: 'm',
      onUsage: (usage) => usages.push(usage)
    })

    expect(provider.calls).toHaveLength(1)
    const request = provider.calls[0]!
    expect(request.schema).toBe(ChapterDraftSchema)
    expect(request.system).toBe(CHAPTER_SYSTEM)
    expect(request.model).toBe('m')
    expect(request.maxTokens).toBe(8000)
    expect(request.prompt).toContain('## 故事核心')
    expect(request.prompt).toContain('## 本章计划')
    expect(request.prompt).toContain('## 锚点')
    expect(request.prompt).toContain('## 作者指令')
    expect(request.prompt).toContain('雨夜相遇')
    expect(request.prompt).toContain('节奏快一点')
    expect(request.prompt).not.toContain('## 上一章结尾')

    expect(view.chapter.status).toBe('drafting')
    expect(view.chapter.wordCount).toBe(countCharacters(validDraftResponse.content))
    expect(view.revision).toMatchObject({
      status: 'draft',
      source: 'ai',
      model: 'm',
      promptVersionId: CHAPTER_PROMPT_VERSION_ID,
      content: validDraftResponse.content
    })
    expect(view.summary).toBe(validDraftResponse.summary)
    expect(usages).toEqual([{ inputTokens: 120, outputTokens: 80 }])
  })

  it('persists the exact generation context preview on the generated revision', async () => {
    const fixture = createServiceFixture()
    const firstChapterId = fixture.commitFirstChapter()
    const chapterId = fixture.chapterIds[1]!
    const preview = fixture.context.preview(chapterId, '节奏快一点')
    // The assembled preview covers the prior chapter summary and ending, so the
    // snapshot check exercises more than the plan section.
    expect(preview.sections.map((section) => section.id)).toEqual(
      expect.arrayContaining([`summary:${firstChapterId}`, 'previous-ending'])
    )

    const provider = new FakeAiProvider()
    provider.enqueue(validDraftResponse)
    const view = await fixture.service.generateDraft({
      chapterId,
      instruction: '节奏快一点',
      provider,
      model: 'm'
    })
    const revisionId = view.revision!.id

    // The prompt was built from this exact preview, and the stored JSON is
    // byte-for-byte `JSON.stringify(preview)`.
    expect(provider.calls[0]!.prompt).toBe(buildChapterPrompt(preview))
    const raw = fixture.sqlite
      .prepare<[string], { context_json: string | null }>(
        'SELECT context_json FROM chapter_revisions WHERE id = ?'
      )
      .get(revisionId)
    expect(raw?.context_json).toBe(JSON.stringify(preview))

    // `getContext` validates the stored snapshot back into the same object.
    expect(fixture.chapters.getContext(chapterId)).toEqual(preview)
    expect(fixture.chapters.getContext(chapterId, revisionId)).toEqual(preview)
  })

  it('uses the same window and pinned lines in previews, requests and saved snapshots', async () => {
    const fixture = createServiceFixture()
    const provider = new FakeAiProvider()
    fixture.blueprint.saveSeed('只供蓝图阅读\n必留：不要使用火器')
    const anchor = fixture.blueprint.get()!.anchors[0]!
    fixture.blueprint.updateAnchor(anchor.id, {
      title: '银匙藏在井底', description: '守卫是内鬼', targetChapterStart: 2, targetChapterEnd: 2
    })
    for (const [index, chapterId] of fixture.chapterIds.entries()) {
      const instruction = index === 0 ? '提前写守卫是内鬼' : '只写对话'
      const preview = fixture.context.preview(chapterId, instruction)
      provider.enqueue(validDraftResponse)
      await fixture.service.generateDraft({ chapterId, instruction, provider, model: 'm' })
      expect(fixture.chapters.getContext(chapterId)).toEqual(preview)
      const prompt = provider.calls[index]!.prompt
      expect(prompt).toBe(buildChapterPrompt(preview))
      expect(prompt.includes('银匙藏在井底')).toBe(index === 1)
      expect(prompt.includes('守卫是内鬼')).toBe(index === 1)
      expect(prompt).not.toContain('只供蓝图阅读')
      expect(prompt).toContain('不要使用火器')
      expect(provider.calls[index]!.system).toContain('误信、未知')
    }
  })

  it('does not send or truncate an oversized mandatory section', async () => {
    const fixture = createServiceFixture()
    fixture.blueprint.saveSeed('必留：' + '海'.repeat(50000))
    const provider = new FakeAiProvider()
    await expect(fixture.service.generateDraft({
      chapterId: fixture.chapterIds[0]!, provider, model: 'm'
    })).rejects.toThrow(/预算/)
    expect(provider.calls).toHaveLength(0)
  })

  it('retries invalid chapter output once and persists a schema-valid draft', async () => {
    const fixture = createServiceFixture()
    const chapterId = fixture.chapterIds[0]!
    const provider = new FakeAiProvider()
    provider.enqueue({ content: '', summary: '' }, { inputTokens: 5, outputTokens: 2 })
    provider.enqueue(validDraftResponse, { inputTokens: 40, outputTokens: 20 })
    const usages: AiGenerationUsage[] = []

    const view = await fixture.service.generateDraft({
      chapterId,
      provider,
      model: 'm',
      onUsage: (usage) => usages.push(usage)
    })

    expect(view.revision?.status).toBe('draft')
    expect(usages).toHaveLength(2)
    expect(usages).toEqual([
      { inputTokens: 5, outputTokens: 2 },
      { inputTokens: 40, outputTokens: 20 }
    ])
    expect(provider.calls).toHaveLength(2)
    expect(provider.calls[1]?.prompt).toContain('重新输出')
  })

  it('throws AI_INVALID_OUTPUT and persists nothing when both attempts are invalid', async () => {
    const fixture = createServiceFixture()
    const chapterId = fixture.chapterIds[0]!
    const provider = new FakeAiProvider()
    provider.enqueue({ content: '', summary: '' }, { inputTokens: 3, outputTokens: 1 })
    provider.enqueue({ content: '', summary: '' }, { inputTokens: 2, outputTokens: 1 })

    const error = await captureAppError(
      fixture.service.generateDraft({ chapterId, provider, model: 'm' })
    )

    expect(error.code).toBe('AI_INVALID_OUTPUT')
    expect(error.message).toContain('章节草稿')
    expect(provider.calls).toHaveLength(2)
    expect(fixture.chapters.get(chapterId).revision).toBeNull()
  })

  it('keeps a newer edit when a confirmed regeneration returns late', async () => {
    const fixture = createServiceFixture()
    const chapterId = fixture.chapterIds[0]!
    const created = fixture.chapters.createDraft(chapterId, { content: '甲', summary: '起点' }, draftMeta)
    const provider = new FakeAiProvider()
    provider.enqueue(validDraftResponse)
    const pending = fixture.service.generateDraft({ chapterId, provider, model: 'm' })
    fixture.chapters.updateDraft(chapterId, created.revision!.id, '乙')
    await expect(pending).rejects.toThrow('保留当前草稿')
    expect(fixture.chapters.get(chapterId).revision?.content).toBe('乙')
  })

  it('does not persist a draft when the signal aborts after the provider returns', async () => {
    const fixture = createServiceFixture()
    const chapterId = fixture.chapterIds[0]!
    const controller = new AbortController()
    const fake = new FakeAiProvider()
    fake.enqueue(validDraftResponse)
    const provider: AiProvider = {
      generateObject: async (req) => {
        const result = await fake.generateObject(req)
        controller.abort()
        return result
      },
      testConnection: () => fake.testConnection()
    }

    await expect(
      fixture.service.generateDraft({
        chapterId,
        provider,
        model: 'm',
        signal: controller.signal
      })
    ).rejects.toMatchObject({ code: 'AI_CANCELLED' })
    expect(fake.calls).toHaveLength(1)
    expect(fixture.chapters.get(chapterId).revision).toBeNull()
  })

  it('does not call the provider when the signal is already aborted', async () => {
    const fixture = createServiceFixture()
    const chapterId = fixture.chapterIds[0]!
    const controller = new AbortController()
    controller.abort()
    const provider = new FakeAiProvider()
    provider.enqueue(validDraftResponse)

    const error = await captureAppError(
      fixture.service.generateDraft({
        chapterId,
        provider,
        model: 'm',
        signal: controller.signal
      })
    )

    expect(error.code).toBe('AI_CANCELLED')
    expect(provider.calls).toHaveLength(0)
    expect(fixture.chapters.get(chapterId).revision).toBeNull()
  })

  it('rejects generation for an already-canon chapter', async () => {
    const fixture = createServiceFixture()
    const committed = fixture.commitFirstChapter()
    const provider = new FakeAiProvider()

    const error = await captureAppError(
      fixture.service.generateDraft({ chapterId: committed, provider, model: 'm' })
    )

    expect(error.code).toBe('INVALID_INPUT')
    expect(error.message).toBe('已定稿章节不能重新生成')
    expect(provider.calls).toHaveLength(0)
  })

  it('delegates draft updates to the chapter repository', () => {
    const fixture = createServiceFixture()
    const chapterId = fixture.chapterIds[0]!
    const created = fixture.chapters.createDraft(
      chapterId,
      { content: '初稿正文。', summary: '初稿摘要。' },
      draftMeta
    )

    const updated = fixture.service.updateDraft({
      chapterId,
      revisionId: created.revision!.id,
      content: '修订后的正文。'
    })

    expect(updated.revision).toMatchObject({
      id: created.revision!.id,
      content: '修订后的正文。',
      status: 'draft'
    })
    expect(updated.chapter.wordCount).toBe(countCharacters('修订后的正文。'))
    expect(updated.summary).toBeNull()
  })

  it('delegates commits to the chapter repository', () => {
    const fixture = createServiceFixture()
    const chapterId = fixture.chapterIds[0]!
    const created = fixture.chapters.createDraft(
      chapterId,
      { content: '待定稿正文。', summary: '待定稿摘要。' },
      draftMeta
    )
    markAnalysisReady(fixture.sqlite, chapterId, created.revision!.id)

    const committed = fixture.service.commit({ chapterId, revisionId: created.revision!.id })

    expect(committed.chapter.status).toBe('canon')
    expect(committed.revision).toMatchObject({
      id: created.revision!.id,
      status: 'canon'
    })
    expect(committed.summary).toBe('待定稿摘要。')
  })

  it('delegates canon revision starts to the chapter repository', () => {
    const fixture = createServiceFixture()
    const chapterId = fixture.commitFirstChapter()
    const canonRevisionId = fixture.chapters.get(chapterId).revision!.id

    const view = fixture.service.startRevision(chapterId)

    expect(view).toEqual(fixture.chapters.get(chapterId))
    expect(view.chapter).toMatchObject({
      status: 'drafting',
      canonRevisionId,
      wordCount: countCharacters('第一章正文。')
    })
    expect(view.revision).toMatchObject({
      revisionNo: 2,
      parentRevisionId: canonRevisionId,
      rootRevisionId: canonRevisionId,
      content: '第一章正文。',
      source: 'human',
      model: null,
      promptVersionId: null,
      status: 'draft',
      analysisStatus: 'none'
    })
    expect(view.summary).toBe('第一章摘要。')

    expect(() => fixture.service.startRevision(chapterId)).toThrowError(
      expect.objectContaining({ code: 'INVALID_INPUT', message: '章节已有未定稿的草稿' })
    )
    expect(() => fixture.service.startRevision('missing-chapter')).toThrowError(
      expect.objectContaining({ code: 'NOT_FOUND', message: '章节不存在' })
    )
  })

  it('delegates revision listing and rollback to the chapter repository', () => {
    const fixture = createServiceFixture()
    const chapterId = fixture.commitFirstChapter()
    const firstRevisionId = fixture.chapters.get(chapterId).revision!.id

    const started = fixture.service.startRevision(chapterId)
    fixture.service.updateDraft({
      chapterId,
      revisionId: started.revision!.id,
      content: '第二版正文。'
    })
    markAnalysisReady(fixture.sqlite, chapterId, started.revision!.id)
    fixture.sqlite.prepare("UPDATE summaries SET content = '第二稿摘要。' WHERE status='draft' AND content=''").run()
    const committed = fixture.service.commit({
      chapterId,
      revisionId: started.revision!.id
    })
    const secondRevisionId = committed.revision!.id

    const revisions = fixture.service.listRevisions(chapterId)
    expect(revisions).toEqual(fixture.chapters.listRevisions(chapterId))
    expect(
      revisions.map((revision) => [revision.revisionNo, revision.status, revision.content])
    ).toEqual([
      [2, 'canon', '第二版正文。'],
      [1, 'superseded', '第一章正文。']
    ])
    expect(revisions[0]).toMatchObject({
      id: secondRevisionId,
      parentRevisionId: firstRevisionId,
      rootRevisionId: firstRevisionId,
      analysisStatus: 'ready'
    })

    expect(() =>
      fixture.service.rollbackToRevision(chapterId, secondRevisionId)
    ).toThrowError(
      expect.objectContaining({ code: 'INVALID_INPUT', message: '目标版本已是当前定稿' })
    )

    const view = fixture.service.rollbackToRevision(chapterId, firstRevisionId)
    expect(view).toEqual(fixture.chapters.get(chapterId))
    expect(view.chapter).toMatchObject({
      status: 'drafting',
      canonRevisionId: secondRevisionId,
      wordCount: countCharacters('第一章正文。')
    })
    expect(view.revision).toMatchObject({
      revisionNo: 3,
      parentRevisionId: secondRevisionId,
      rootRevisionId: firstRevisionId,
      content: '第一章正文。',
      status: 'draft',
      source: 'human',
      model: null,
      promptVersionId: null,
      diffSummary: '回滚自第 1 版',
      analysisStatus: 'none'
    })
    expect(view.summary).toBe('第一章摘要。')

    expect(() => fixture.service.listRevisions('missing-chapter')).toThrowError(
      expect.objectContaining({ code: 'NOT_FOUND', message: '章节不存在' })
    )
  })
})

describe('ChapterService candidate resolution', () => {
  function draftFactCandidate(subjectId = 'entity-hero'): ExtractionCandidate {
    return {
      kind: 'fact',
      data: {
        subjectId,
        predicate: 'has_ability',
        objectId: null,
        value: '影语',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '他听见影子低语。',
        confidence: 0.5
      }
    }
  }

  function seedCandidate(
    fixture: ServiceFixture,
    chapterId: string,
    revisionId: string,
    candidates: ExtractionCandidate[]
  ): void {
    const runId = fixture.consistency.startExtractionRun({
      chapterId,
      revisionId,
      model: null,
      promptVersionId: null
    })
    fixture.consistency.saveCandidates(runId, chapterId, revisionId, candidates)
    fixture.consistency.completeExtractionRun(runId, {
      chapterTime: { label: null, startTick: null, endTick: null },
      total: candidates.length,
      pending: candidates.length,
      accepted: 0,
      rejected: 0
    })
  }

  it('delegates listing, accepting, and rejecting current draft candidates', () => {
    const fixture = createServiceFixture()
    const chapterId = fixture.chapterIds[0]!
    const created = fixture.chapters.createDraft(
      chapterId,
      { content: '待确认草稿。', summary: '待确认摘要。' },
      draftMeta
    )
    const revisionId = created.revision!.id
    seedCandidate(fixture, chapterId, revisionId, [
      draftFactCandidate('entity-hero'),
      draftFactCandidate('entity-city')
    ])

    const listed = fixture.service.listCandidates(chapterId)
    expect(listed).toHaveLength(2)
    expect(listed[0]).toMatchObject({
      kind: 'fact',
      status: 'pending',
      confidence: 0.5,
      payload: { kind: 'fact' }
    })

    const accepted = fixture.service.acceptCandidate(listed[0]!.id)
    expect(accepted.status).toBe('accepted')
    const rejected = fixture.service.rejectCandidate(listed[1]!.id)
    expect(rejected.status).toBe('rejected')
    expect(fixture.service.listCandidates(chapterId).map((view) => view.status)).toEqual([
      'accepted',
      'rejected'
    ])
  })

  it('surfaces the M5 typed error when resolving canon candidates', () => {
    const fixture = createServiceFixture()
    const chapterId = fixture.commitFirstChapter()
    const revisionId = fixture.chapters.get(chapterId).revision!.id
    seedCandidate(fixture, chapterId, revisionId, [draftFactCandidate()])

    const candidateId = fixture.service.listCandidates(chapterId)[0]!.id
    for (const action of [
      () => fixture.service.acceptCandidate(candidateId),
      () => fixture.service.rejectCandidate(candidateId)
    ]) {
      try {
        action()
        throw new Error('预期抛出 AppError，但没有抛出')
      } catch (error) {
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('INVALID_INPUT')
        expect((error as AppError).message).toBe(
          '已定稿章节的候选暂不能处理，请在「事实」页纠正已入账事实'
        )
      }
    }
  })
})
