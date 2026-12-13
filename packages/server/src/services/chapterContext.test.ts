import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type BlueprintDraft
} from '@novel-studio/core'
import { afterEach, describe, expect, it } from 'vitest'
import { estimateTokens } from '../ai/tokens'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ChapterContextService } from './chapterContext'

const draftMeta = {
  model: 'test-model',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

const longSummary = '第一章的详细摘要，记录雨夜相遇与影子开口的经过。'.repeat(12)
const longEntity = '少年在雨夜守城，能听见影子低语。'.repeat(12)
const longBible = '影子在雨夜可以短暂实体化，钟声停止时力量最强。'.repeat(12)

interface ContextFixtureOptions {
  budgetTokens?: number
  canonSummary?: string
  previousEnding?: string
  draftSummary?: string
  longSummaries?: boolean
  longEntities?: boolean
  longBible?: boolean
  emptySupplemental?: boolean
  blueprintStatus?: 'approved' | 'proposed' | 'missing'
  /** Extra chapter plan items appended after the default three. */
  extraChapters?: number
}

interface ContextFixture {
  dir: string
  sqlite: SqliteDatabase
  blueprint: BlueprintRepository
  chapters: ChapterRepository
  context: ChapterContextService
  /** Materialized chapter ids in narrative order. */
  chapterIds: string[]
}

const activeFixtures: ContextFixture[] = []

afterEach(() => {
  for (const fixture of activeFixtures.splice(0)) {
    fixture.sqlite.close()
    rmSync(fixture.dir, { recursive: true, force: true })
  }
})

function makeDraft(options: ContextFixtureOptions): BlueprintDraft {
  const supplemental = options.emptySupplemental !== true
  const planChapters: BlueprintDraft['plan'][number]['children'] = [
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
  for (let index = 0; index < (options.extraChapters ?? 0); index += 1) {
    const chapterNumber = 4 + index
    planChapters.push({
      key: `v1c${chapterNumber}`,
      level: 'chapter',
      title: `第${chapterNumber}章 补章`,
      summary: `补充章节 ${chapterNumber}。`,
      beats: [],
      children: []
    })
  }

  return {
    premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
    storyContract: {
      genre: '奇幻',
      tone: '温暖而神秘',
      themes: ['成长', '身份认同'],
      audience: '青少年奇幻读者',
      endingDirection: '少年接受光影共存。'
    },
    entities: supplemental
      ? [
          {
            key: 'boy',
            type: 'character',
            name: '少年',
            aliases: ['守夜人'],
            summary: options.longEntities === true ? longEntity : '在雨夜守城的失忆少年。'
          },
          {
            key: 'shadow',
            type: 'character',
            name: '影子',
            aliases: [],
            summary: '记得被抹去王国的影子。'
          }
        ]
      : [],
    bibleEntries: supplemental
      ? [
          {
            entityKey: 'boy',
            kind: 'trait',
            title: '影子同盟',
            content: options.longBible === true ? longBible : '少年能与自己的影子对话。'
          },
          {
            entityKey: null,
            kind: 'rule',
            title: '雨夜规则',
            content: options.longBible === true ? longBible : '雨夜中影子可以短暂实体化。'
          }
        ]
      : [],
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
        children: planChapters
      }
    ]
  }
}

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
 * Real file-backed project database driven through the real blueprint/chapter
 * repositories. The approved blueprint always carries one must anchor (needed
 * for approval) plus one should anchor, and a three-chapter plan so tests can
 * stage multiple canon summaries.
 */
function createContextFixture(options: ContextFixtureOptions = {}): ContextFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-context-'))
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
    let chapterIds: string[] = []

    if (options.blueprintStatus !== 'missing') {
      const view = blueprint.saveDraft(makeDraft(options))
      if (options.blueprintStatus !== 'proposed') {
        for (const anchor of view.anchors) {
          if (anchor.hardness === 'must') {
            blueprint.approveAnchor(anchor.id)
          }
        }
        blueprint.approve()
        chapters.materializeFromPlan()
        chapterIds = chapters.list().map((chapter) => chapter.id)
      }
    }

    // A committed first chapter gives later previews an active summary and a
    // canon ending, exactly like the sequential M2 flow.
    if (chapterIds.length > 0 && options.emptySupplemental !== true) {
      const summary =
        options.canonSummary ?? (options.longSummaries === true ? longSummary : '第一章摘要。')
      const content = `雨落在城墙上。${options.previousEnding ?? '守夜人继续巡逻。'}`
      const draft = chapters.createDraft(chapterIds[0]!, { content, summary }, draftMeta)
      markAnalysisReady(sqlite, chapterIds[0]!, draft.revision!.id)
      chapters.commit(chapterIds[0]!, draft.revision!.id)
    }

    if (chapterIds.length > 1 && options.draftSummary !== undefined) {
      chapters.createDraft(
        chapterIds[1]!,
        { content: '不要注入的草稿正文。', summary: options.draftSummary },
        draftMeta
      )
    }

    const fixture: ContextFixture = {
      dir,
      sqlite,
      blueprint,
      chapters,
      context: new ChapterContextService({
        blueprint,
        chapters,
        budgetTokens: options.budgetTokens
      }),
      chapterIds
    }
    activeFixtures.push(fixture)
    return fixture
  } catch (error) {
    sqlite.close()
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
}

function captureAppError(action: () => unknown): AppError {
  try {
    action()
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)
    return error as AppError
  }
  throw new Error('预期抛出 AppError，但没有抛出')
}

function countChapters(sqlite: SqliteDatabase): number {
  return (
    sqlite.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM chapters').get()?.count ?? 0
  )
}

describe('estimateTokens', () => {
  it('counts one token per two characters, rounding up', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('雨')).toBe(1)
    expect(estimateTokens('雨夜')).toBe(1)
    expect(estimateTokens('雨夜城')).toBe(2)
  })
})

describe('ChapterContextService.preview', () => {
  it('includes the approved plan, Bible, entities, anchors, canon summaries, and previous ending', () => {
    const fixture = createContextFixture({
      canonSummary: '第一章摘要。',
      previousEnding: '钟声在雨里停了。'
    })
    const chapterOne = fixture.chapterIds[0]!
    const preview = fixture.context.preview(fixture.chapterIds[1]!)

    expect(preview.sections.map((section) => section.id)).toEqual(
      expect.arrayContaining([
        'story',
        'chapter-plan',
        'bible',
        'entities',
        'anchors',
        `summary:${chapterOne}`,
        'previous-ending'
      ])
    )
    expect(preview.sections.find((section) => section.id === 'chapter-plan')?.content).toContain(
      '影子开口'
    )
    expect(preview.sections.find((section) => section.id === `summary:${chapterOne}`)?.content).toContain(
      '第一章摘要。'
    )
    expect(preview.sections.find((section) => section.id === 'previous-ending')?.content).toContain(
      '钟声在雨里停了。'
    )
  })

  it('never leaks draft summaries or draft revisions into context', () => {
    const fixture = createContextFixture({ draftSummary: '不要注入的草稿摘要。' })
    const preview = fixture.context.preview(fixture.chapterIds[1]!)
    const serialized = JSON.stringify(preview)

    expect(serialized).not.toContain('不要注入的草稿摘要。')
    expect(serialized).not.toContain('不要注入的草稿正文。')
    expect(preview.sections.some((section) => section.id === `summary:${fixture.chapterIds[1]}`)).toBe(
      false
    )
  })

  it('drops oldest summaries first, then entities/Bible, and never drops anchors or plan', () => {
    const fixture = createContextFixture({
      budgetTokens: 40,
      longSummaries: true,
      longEntities: true,
      longBible: true
    })
    const preview = fixture.context.preview(fixture.chapterIds[1]!)
    const included = new Set(
      preview.sections.filter((section) => section.included).map((section) => section.id)
    )

    expect(included).toContain('chapter-plan')
    expect(included).toContain('anchors')
    expect(preview.droppedFor[0]).toMatch(/^近章摘要/)
    expect(preview.droppedFor).toContain('实体')
    expect(preview.droppedFor).toContain('Bible 设定')
    expect(preview.droppedFor).toContain('上一章结尾')
    expect(preview.droppedFor.indexOf('实体')).toBeLessThan(
      preview.droppedFor.indexOf('Bible 设定')
    )
    expect(preview.droppedFor.indexOf('Bible 设定')).toBeLessThan(
      preview.droppedFor.indexOf('上一章结尾')
    )
    expect(preview.droppedFor).toContain('预算仍超出')
    // Core sections are never marked as dropped for budget reasons.
    const neverDrop = new Set(['story', 'chapter-plan', 'anchors'])
    expect(preview.sections.every((section) => section.included || !neverDrop.has(section.id))).toBe(
      true
    )
  })

  it('works with no Bible, entities, or summaries', () => {
    const fixture = createContextFixture({ emptySupplemental: true })
    const preview = fixture.context.preview(fixture.chapterIds[0]!)

    expect(
      preview.sections.some((section) => section.id === 'chapter-plan' && section.included)
    ).toBe(true)
    expect(preview.totalEstimatedTokens).toBeGreaterThan(0)
  })

  it('keeps the documented section order, labels, and default budget', () => {
    const fixture = createContextFixture({
      canonSummary: '第一章摘要。',
      previousEnding: '钟声在雨里停了。'
    })
    const preview = fixture.context.preview(fixture.chapterIds[1]!, '节奏快一点')

    expect(preview.sections.map((section) => section.id)).toEqual([
      'story',
      'chapter-plan',
      'bible',
      'entities',
      'anchors',
      `summary:${fixture.chapterIds[0]}`,
      'previous-ending',
      'instruction'
    ])
    expect(preview.sections.map((section) => section.label)).toEqual([
      '故事核心',
      '本章计划',
      'Bible 设定',
      '实体',
      '锚点',
      '近章摘要：第一章 雨夜',
      '上一章结尾',
      '作者指令'
    ])
    expect(preview.budgetTokens).toBe(12000)
    expect(preview.droppedFor).toEqual([])
    for (const section of preview.sections) {
      expect(section.estimatedTokens).toBe(estimateTokens(section.content))
      expect(section.included).toBe(true)
    }
    expect(preview.totalEstimatedTokens).toBe(
      preview.sections.reduce((sum, section) => sum + section.estimatedTokens, 0)
    )
  })

  it('orders must anchors before should anchors', () => {
    const fixture = createContextFixture()
    const preview = fixture.context.preview(fixture.chapterIds[1]!)
    const content = preview.sections.find((section) => section.id === 'anchors')?.content ?? ''

    expect(content).toContain('雨夜初遇')
    expect(content).toContain('钟声停止')
    expect(content.indexOf('雨夜初遇')).toBeLessThan(content.indexOf('钟声停止'))
  })

  it('appends a non-empty instruction last and never drops it', () => {
    const fixture = createContextFixture({ budgetTokens: 1 })
    const preview = fixture.context.preview(fixture.chapterIds[1]!, '节奏快一点')
    const instruction = preview.sections[preview.sections.length - 1]

    expect(instruction).toMatchObject({
      id: 'instruction',
      label: '作者指令',
      content: '节奏快一点',
      included: true
    })
    expect(preview.droppedFor).toContain('预算仍超出')

    const withoutInstruction = fixture.context.preview(fixture.chapterIds[1]!, '   ')
    expect(withoutInstruction.sections.some((section) => section.id === 'instruction')).toBe(false)
  })

  it('stops dropping as soon as the included total fits the budget', () => {
    const fixture = createContextFixture({
      longSummaries: true,
      longEntities: true,
      longBible: true,
      previousEnding: '钟声在雨里停了。'
    })
    const chapterId = fixture.chapterIds[1]!
    const full = fixture.context.preview(chapterId)
    const summary = full.sections.find(
      (section) => section.id === `summary:${fixture.chapterIds[0]}`
    )!
    const budgetTokens = full.totalEstimatedTokens - summary.estimatedTokens

    const tightened = new ChapterContextService({
      blueprint: fixture.blueprint,
      chapters: fixture.chapters,
      budgetTokens
    })
    const preview = tightened.preview(chapterId)

    expect(preview.droppedFor).toEqual([summary.label])
    expect(preview.sections.find((section) => section.id === summary.id)?.included).toBe(false)
    expect(preview.totalEstimatedTokens).toBe(budgetTokens)
  })

  it('drops the oldest summary before newer summaries', () => {
    const fixture = createContextFixture({ budgetTokens: 40, longSummaries: true })
    const secondChapterId = fixture.chapterIds[1]!
    const secondDraft = fixture.chapters.createDraft(
      secondChapterId,
      { content: '第二章正文。', summary: '第二章的详细摘要。'.repeat(10) },
      draftMeta
    )
    markAnalysisReady(fixture.sqlite, secondChapterId, secondDraft.revision!.id)
    fixture.chapters.commit(secondChapterId, secondDraft.revision!.id)

    const preview = fixture.context.preview(fixture.chapterIds[2]!)

    expect(preview.droppedFor[0]).toMatch(/^近章摘要：第一章/)
    expect(preview.droppedFor[1]).toMatch(/^近章摘要：第二章/)
  })

  it('never includes the target chapter or later canon summaries', () => {
    const fixture = createContextFixture()
    const secondChapterId = fixture.chapterIds[1]!
    const secondDraft = fixture.chapters.createDraft(
      secondChapterId,
      { content: '第二章正文。', summary: '第二章摘要。' },
      draftMeta
    )
    markAnalysisReady(fixture.sqlite, secondChapterId, secondDraft.revision!.id)
    fixture.chapters.commit(secondChapterId, secondDraft.revision!.id)

    const preview = fixture.context.preview(fixture.chapterIds[0]!)

    expect(preview.sections.some((section) => section.id.startsWith('summary:'))).toBe(false)
  })

  it('bounds the summary window before filtering so later canon cannot starve earlier chapters', () => {
    const fixture = createContextFixture({ extraChapters: 2 })
    const [first, second, third, fourth, fifth] = fixture.chapterIds

    // Commit three chapters after the target: a global "latest 3" window would
    // return only these and drop the earlier first chapter.
    for (const chapterId of [third!, fourth!, fifth!]) {
      const draft = fixture.chapters.createDraft(
        chapterId,
        { content: `${chapterId} 正文。`, summary: `${chapterId} 摘要。` },
        draftMeta
      )
      markAnalysisReady(fixture.sqlite, chapterId, draft.revision!.id)
      fixture.chapters.commit(chapterId, draft.revision!.id)
    }

    const preview = fixture.context.preview(second!)
    const summarySections = preview.sections.filter((section) =>
      section.id.startsWith('summary:')
    )
    expect(summarySections.map((section) => section.id)).toEqual([`summary:${first}`])
  })

  it('is read-only and never materializes chapters', () => {
    const fixture = createContextFixture()
    const thirdChapterId = fixture.chapterIds[2]!
    fixture.sqlite.prepare('DELETE FROM chapters WHERE id = ?').run(thirdChapterId)
    const before = countChapters(fixture.sqlite)

    fixture.context.preview(fixture.chapterIds[1]!)

    expect(countChapters(fixture.sqlite)).toBe(before)
    expect(fixture.chapters.list().map((chapter) => chapter.id)).not.toContain(thirdChapterId)
  })

  it('rejects an unknown chapter with NOT_FOUND', () => {
    const fixture = createContextFixture()

    expect(captureAppError(() => fixture.context.preview('missing-chapter')).code).toBe('NOT_FOUND')
  })

  it('rejects a missing or unapproved blueprint with BLUEPRINT_NOT_READY', () => {
    const missing = createContextFixture({ blueprintStatus: 'missing' })
    expect(captureAppError(() => missing.context.preview('chapter-1')).code).toBe(
      'BLUEPRINT_NOT_READY'
    )

    const proposed = createContextFixture({ blueprintStatus: 'proposed' })
    expect(captureAppError(() => proposed.context.preview('chapter-1')).code).toBe(
      'BLUEPRINT_NOT_READY'
    )
  })

  it('rejects a chapter whose plan item is no longer approved', () => {
    const fixture = createContextFixture()
    fixture.sqlite
      .prepare("UPDATE plan_items SET status = 'proposed' WHERE id = ?")
      .run(fixture.chapterIds[1]!)

    expect(
      captureAppError(() => fixture.context.preview(fixture.chapterIds[1]!)).code
    ).toBe('BLUEPRINT_NOT_READY')
  })
})
