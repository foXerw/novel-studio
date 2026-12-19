import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  FACT_PREDICATES,
  FORESHADOW_ACTIONS,
  KNOWLEDGE_STATUSES,
  NARRATIVE_MODES,
  TRUTH_STATUSES,
  newId,
  nowIso,
  type BlueprintDraft,
  type ChapterExtraction,
  type ChapterView,
  type EntityRow,
  type StoryContract
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import {
  EXTRACTION_PROMPT_VERSION_ID,
  EXTRACTION_SYSTEM,
  buildExtractionPrompt
} from '../ai/prompts'
import { FakeAiProvider } from '../ai/providers/fake'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ExtractionService } from './extractionService'

const CHAPTER_CONTENT =
  '雨夜，林昼在钟楼下听见影说话。他握紧青铜钥匙，影告诉他，无光之城藏在雨幕之后。'

const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000'

const storyContract: StoryContract = {
  genre: '奇幻',
  tone: '温暖而神秘',
  themes: ['成长', '身份认同'],
  audience: '青少年与成年奇幻读者',
  endingDirection: '少年接受光影共存。'
}

function makeDraft(): BlueprintDraft {
  return {
    premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
    storyContract: { ...storyContract, themes: [...storyContract.themes] },
    entities: [
      {
        key: 'hero',
        type: 'character',
        name: '林昼',
        aliases: ['阿昼', '影子少年'],
        summary: '能听见影子说话的失忆少年'
      },
      {
        key: 'shadow',
        type: 'character',
        name: '影',
        aliases: ['影子'],
        summary: '林昼的影子，拥有王国记忆'
      },
      {
        key: 'city',
        type: 'location',
        name: '无光之城',
        aliases: ['影都'],
        summary: '被抹去的王国残影'
      },
      {
        key: 'key',
        type: 'item',
        name: '青铜钥匙',
        aliases: ['钥匙'],
        summary: '开启无光之城的钥匙'
      }
    ],
    bibleEntries: [],
    anchors: [
      {
        title: '雨夜初遇',
        description: '林昼第一次听见影说话',
        type: 'event',
        hardness: 'must',
        targetChapterStart: 1,
        targetChapterEnd: 2
      },
      {
        title: '王国真相',
        description: '影揭示王国覆灭的经过',
        type: 'state',
        hardness: 'should',
        targetChapterStart: 6
      }
    ],
    plan: []
  }
}

function makeChapter(): ChapterView {
  return {
    chapter: {
      id: 'chapter-2',
      volumeId: null,
      volumeTitle: null,
      arcId: null,
      order: 2,
      title: '第二章 雨幕',
      status: 'drafting',
      canonRevisionId: null,
      consistencyStatus: 'ok',
      staleSince: null,
      verifiedLedgerVersion: null,
      povEntityId: null,
      narratorType: 'limited',
      storyTimeStartTick: null,
      storyTimeEndTick: null,
      storyTimeLabel: null,
      targetWordCount: null,
      wordCount: 120,
      summaryId: null,
      createdAt: '2026-12-13T00:00:00.000Z',
      updatedAt: '2026-12-13T00:00:00.000Z'
    },
    plan: {
      id: 'chapter-2',
      title: '第二章 雨幕',
      summary: '林昼在雨夜听见影说话。',
      beats: []
    },
    revision: null,
    summary: null
  }
}

interface ExtractionFixture {
  dir: string
  sqlite: SqliteDatabase
  repo: BlueprintRepository
  service: ExtractionService
  chapter: ChapterView
  entities: EntityRow[]
  entityIds: { hero: string; shadow: string; city: string; key: string }
}

function createFixture(): ExtractionFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-extraction-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)

  const projectId = newId()
  const now = nowIso()
  sqlite
    .prepare<[string, string, string, string]>(
      'INSERT INTO project (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)'
    )
    .run(projectId, '测试项目', now, now)

  const repo = new BlueprintRepository(sqlite)
  const saved = repo.saveDraft(makeDraft())
  const mustAnchor = saved.anchors.find((anchor) => anchor.title === '雨夜初遇')
  if (mustAnchor === undefined) {
    throw new Error('测试蓝图缺少 must 锚点')
  }
  repo.approveAnchor(mustAnchor.id)

  const view = repo.get()
  if (view === null) {
    throw new Error('测试蓝图未保存')
  }
  const entityId = (name: string): string => {
    const entity = view.entities.find((candidate) => candidate.name === name)
    if (entity === undefined) {
      throw new Error(`测试蓝图缺少实体：${name}`)
    }
    return entity.id
  }

  return {
    dir,
    sqlite,
    repo,
    service: new ExtractionService({ blueprints: repo }),
    chapter: makeChapter(),
    entities: view.entities,
    entityIds: {
      hero: entityId('林昼'),
      shadow: entityId('影'),
      city: entityId('无光之城'),
      key: entityId('青铜钥匙')
    }
  }
}

function dispose(fixture: ExtractionFixture): void {
  fixture.sqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function countRows(sqlite: SqliteDatabase, table: string): number {
  const row = sqlite.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`).get()
  return row?.count ?? 0
}

async function captureAppError(action: Promise<unknown>): Promise<AppError> {
  try {
    await action
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)
    return error as AppError
  }
  throw new Error('预期抛出 AppError，但没有抛出')
}

function makeExtraction(ids: ExtractionFixture['entityIds']): ChapterExtraction {
  return {
    facts: [
      {
        subjectId: ids.hero,
        predicate: 'has_ability',
        objectId: null,
        value: '听见影子说话',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '林昼在钟楼下听见影说话',
        confidence: 0.92
      },
      {
        subjectId: ids.hero,
        predicate: 'owns',
        objectId: ids.key,
        value: null,
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '他握紧青铜钥匙',
        confidence: 0.88
      }
    ],
    events: [
      {
        title: '雨夜低语',
        description: '林昼在钟楼下听见影说话。',
        participantIds: [ids.hero, ids.shadow],
        locationId: ids.city,
        storyTick: 10,
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '雨夜，林昼在钟楼下听见影说话',
        confidence: 0.9
      }
    ],
    knowledge: [
      {
        characterId: ids.hero,
        targetType: 'entity',
        targetId: ids.city,
        propositionText: null,
        learnedAtTick: 10,
        status: 'knows',
        quote: '影告诉他，无光之城藏在雨幕之后',
        confidence: 0.85
      }
    ],
    foreshadows: [
      {
        action: 'plant',
        title: '青铜钥匙的秘密',
        description: '钥匙将在后续开启无光之城。',
        relatedEntityIds: [ids.hero, ids.key],
        dueByChapterOrder: 5,
        quote: '他握紧青铜钥匙',
        confidence: 0.8
      }
    ],
    chapterTime: { label: '雨夜', startTick: 10, endTick: 10 }
  }
}

describe('buildExtractionPrompt', () => {
  it('includes the chapter content, entity ids/names/aliases, anchors, and required enums', () => {
    const fixture = createFixture()
    try {
      const prompt = buildExtractionPrompt({
        chapterTitle: '第二章 雨幕',
        content: CHAPTER_CONTENT,
        entities: fixture.entities,
        anchors: [
          {
            title: '雨夜初遇',
            description: '林昼第一次听见影说话',
            targetChapterStart: 1,
            targetChapterEnd: 2
          },
          {
            title: '王国真相',
            description: '影揭示王国覆灭的经过',
            targetChapterStart: 6,
            targetChapterEnd: null
          }
        ],
        chapterOrder: 2
      })

      expect(prompt).toContain(CHAPTER_CONTENT)
      expect(prompt).toContain('第 2 章：第二章 雨幕')
      for (const entity of fixture.entities) {
        expect(prompt).toContain(entity.id)
        expect(prompt).toContain(entity.name)
        for (const alias of entity.aliases) {
          expect(prompt).toContain(alias)
        }
      }
      expect(prompt).toContain('雨夜初遇')
      expect(prompt).toContain('林昼第一次听见影说话')
      expect(prompt).toContain('第 1 章至第 2 章')
      expect(prompt).toContain('王国真相')
      expect(prompt).toContain('第 6 章')
      for (const predicate of FACT_PREDICATES) {
        expect(prompt).toContain(predicate)
      }
      for (const mode of NARRATIVE_MODES) {
        expect(prompt).toContain(mode)
      }
      for (const status of TRUTH_STATUSES) {
        expect(prompt).toContain(status)
      }
      expect(prompt).toContain('不得创建新实体')
      expect(prompt).toContain('逐字')
      expect(prompt).toContain('chapterTime')
      expect(prompt).toContain('只输出 JSON')
    } finally {
      dispose(fixture)
    }
  })

  it('includes the prior canon story time and the global monotonic tick rule', () => {
    const fixture = createFixture()
    try {
      const withPrior = buildExtractionPrompt({
        chapterTitle: '第二章 雨幕',
        content: CHAPTER_CONTENT,
        entities: fixture.entities,
        anchors: [],
        chapterOrder: 2,
        priorStoryTime: { label: '第一夜', endTick: 12 }
      })
      expect(withPrior).toContain('上一已定稿章节')
      expect(withPrior).toContain('第一夜')
      expect(withPrior).toContain('结束刻 12')
      expect(withPrior).toContain('单调递增')
      expect(withPrior).toContain('大于或等于')

      const withoutPrior = buildExtractionPrompt({
        chapterTitle: '第一章 雨夜',
        content: CHAPTER_CONTENT,
        entities: fixture.entities,
        anchors: [],
        chapterOrder: 1
      })
      expect(withoutPrior).toContain('没有更早的已定稿章节')
    } finally {
      dispose(fixture)
    }
  })

  it('omits the target-chapter clause for anchors without a range', () => {
    const prompt = buildExtractionPrompt({
      chapterTitle: '第二章 雨幕',
      content: CHAPTER_CONTENT,
      entities: [],
      anchors: [{ title: '王国真相', description: '影揭示王国覆灭的经过' }],
      chapterOrder: 2
    })
    expect(prompt).toContain('王国真相')
    expect(prompt).not.toContain('未指定')
    expect(prompt).not.toContain('目标章节')
  })

  it('pins the extraction prompt version id', () => {
    expect(EXTRACTION_PROMPT_VERSION_ID).toBe('chapter.extract.v4')
  })
})

describe('EXTRACTION_SYSTEM', () => {
  it('requires JSON only, the exact enums, verbatim quotes, no new entities, and story time', () => {
    for (const predicate of FACT_PREDICATES) {
      expect(EXTRACTION_SYSTEM).toContain(predicate)
    }
    for (const mode of NARRATIVE_MODES) {
      expect(EXTRACTION_SYSTEM).toContain(mode)
    }
    for (const status of TRUTH_STATUSES) {
      expect(EXTRACTION_SYSTEM).toContain(status)
    }
    for (const status of KNOWLEDGE_STATUSES) {
      expect(EXTRACTION_SYSTEM).toContain(status)
    }
    for (const action of FORESHADOW_ACTIONS) {
      expect(EXTRACTION_SYSTEM).toContain(action)
    }
    expect(EXTRACTION_SYSTEM).toContain('只输出 JSON')
    expect(EXTRACTION_SYSTEM).toContain('逐字')
    expect(EXTRACTION_SYSTEM).toContain('不得创建新实体')
    expect(EXTRACTION_SYSTEM).toContain('chapterTime')
    expect(EXTRACTION_SYSTEM).toContain('claim')
    expect(EXTRACTION_SYSTEM).toContain('belief')
    expect(EXTRACTION_SYSTEM).toContain('不要推断后续章节')
  })
})

describe('ExtractionService.extract', () => {
  it('binds only valid source line numbers and never fuzzy matches a quotation', async () => {
    const fixture = createFixture()
    try {
      const batch = makeExtraction(fixture.entityIds)
      batch.facts[0]!.quote = 'L2'
      batch.facts[1]!.quote = 'L88'
      batch.facts.push({ ...batch.facts[1]!, quote: 'L1' })
      const provider = new FakeAiProvider()
      provider.enqueue(batch)
      const content = '第一句。\n\n林昼握紧青铜钥匙。\nL88 不应被当作引文。'
      const result = await fixture.service.extract({
        chapter: fixture.chapter, content, provider, model: 'test-model'
      })
      expect(provider.calls[0]?.prompt).toContain('[L2] 林昼握紧青铜钥匙。')
      expect(result.extraction.facts.map((row) => row.quote)).toEqual(['林昼握紧青铜钥匙。'])
      expect(result.indexed).toContain(result.candidates[0])
      expect(result.quality.unrelatedItem).toBe(1)
    } finally {
      dispose(fixture)
    }
  })

  it('maps local references across every candidate kind and reports discarded items', async () => {
    const fixture = createFixture()
    try {
      const ids = fixture.entityIds
      const refs = fixture.entities.map((entity, index) => [entity.id, 'E' + (index + 1)] as const)
      const ref = (id: string) => new Map(refs).get(id)!
      const batch = makeExtraction({ hero: ref(ids.hero), city: ref(ids.city), key: ref(ids.key), shadow: ref(ids.shadow) })
      batch.facts.push({ ...batch.facts[1]!, subjectId: 'E999' })
      batch.facts.push({ ...batch.facts[1]!, quote: '不在正文中' })
      batch.facts.push({ ...batch.facts[1]!, subjectId: ref(ids.city) })
      const provider = new FakeAiProvider()
      provider.enqueue(batch)
      const result = await fixture.service.extract({
        chapter: fixture.chapter, content: CHAPTER_CONTENT, provider, model: 'test-model'
      })
      expect(result.extraction).toEqual(makeExtraction(ids))
      expect(result.quality).toEqual({ extracted: 8, badQuote: 1, badReference: 1, badRole: 1 })
      expect(provider.calls[0]?.prompt).not.toContain(ids.hero)
    } finally {
      dispose(fixture)
    }
  })

  it('maps a valid extraction to four candidate kinds with usage, approved anchors, and no writes', async () => {
    const fixture = createFixture()
    try {
      const extraction = makeExtraction(fixture.entityIds)
      const provider = new FakeAiProvider()
      provider.enqueue(extraction, { inputTokens: 100, outputTokens: 40 })
      const usages: AiGenerationUsage[] = []

      const result = await fixture.service.extract({
        chapter: fixture.chapter,
        content: CHAPTER_CONTENT,
        provider,
        model: 'test-model',
        onUsage: (usage) => usages.push(usage)
      })

      expect(result.extraction).toEqual(extraction)
      expect(result.stats).toEqual({ total: 5, dropped: 0 })
      expect(result.candidates.map((candidate) => candidate.kind)).toEqual([
        'fact',
        'fact',
        'event',
        'knowledge',
        'foreshadow'
      ])
      expect(result.candidates).toContainEqual({ kind: 'fact', data: extraction.facts[0] })
      expect(result.candidates).toContainEqual({ kind: 'event', data: extraction.events[0] })
      expect(result.candidates).toContainEqual({ kind: 'knowledge', data: extraction.knowledge[0] })
      expect(result.candidates).toContainEqual({
        kind: 'foreshadow',
        data: extraction.foreshadows[0]
      })
      expect(usages).toEqual([{ inputTokens: 100, outputTokens: 40 }])

      expect(provider.calls).toHaveLength(1)
      expect(provider.calls[0]).toMatchObject({
        model: 'test-model',
        maxTokens: 6000,
        system: EXTRACTION_SYSTEM
      })
      const prompt = provider.calls[0]?.prompt ?? ''
      expect(prompt).toContain(CHAPTER_CONTENT)
      expect(prompt).not.toContain(fixture.entityIds.hero)
      expect(prompt).toContain('id：E1')
      expect(prompt).toContain('雨夜初遇')
      expect(prompt).not.toContain('王国真相')

      for (const table of [
        'facts',
        'events',
        'knowledge',
        'foreshadows',
        'fact_candidates',
        'extraction_runs'
      ]) {
        expect(countRows(fixture.sqlite, table)).toBe(0)
      }
    } finally {
      dispose(fixture)
    }
  })

  it('drops an item whose quote does not appear verbatim in the chapter content', async () => {
    const fixture = createFixture()
    try {
      const extraction = makeExtraction(fixture.entityIds)
      extraction.facts[0]!.quote = '林昼在雪山上呼喊'
      const provider = new FakeAiProvider()
      provider.enqueue(extraction)

      const result = await fixture.service.extract({
        chapter: fixture.chapter,
        content: CHAPTER_CONTENT,
        provider,
        model: 'test-model'
      })

      expect(result.stats).toEqual({ total: 5, dropped: 1 })
      expect(result.extraction.facts).toEqual([extraction.facts[1]])
      expect(result.candidates.filter((candidate) => candidate.kind === 'fact')).toHaveLength(1)
    } finally {
      dispose(fixture)
    }
  })

  it('drops facts with an unknown subject or object entity id', async () => {
    const fixture = createFixture()
    try {
      const extraction = makeExtraction(fixture.entityIds)
      extraction.facts[0]!.subjectId = UNKNOWN_ID
      extraction.facts[1]!.objectId = UNKNOWN_ID
      const provider = new FakeAiProvider()
      provider.enqueue(extraction)

      const result = await fixture.service.extract({
        chapter: fixture.chapter,
        content: CHAPTER_CONTENT,
        provider,
        model: 'test-model'
      })

      expect(result.stats).toEqual({ total: 5, dropped: 2 })
      expect(result.extraction.facts).toEqual([])
      expect(result.candidates.filter((candidate) => candidate.kind === 'fact')).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('drops events with an unknown participant or location entity id', async () => {
    const fixture = createFixture()
    try {
      const extraction = makeExtraction(fixture.entityIds)
      const event = extraction.events[0]!
      event.participantIds = [fixture.entityIds.hero, UNKNOWN_ID]
      extraction.events.push({
        ...event,
        title: '未知地点事件',
        participantIds: [fixture.entityIds.hero],
        locationId: UNKNOWN_ID
      })
      const provider = new FakeAiProvider()
      provider.enqueue(extraction)

      const result = await fixture.service.extract({
        chapter: fixture.chapter,
        content: CHAPTER_CONTENT,
        provider,
        model: 'test-model'
      })

      expect(result.stats).toEqual({ total: 6, dropped: 2 })
      expect(result.extraction.events).toEqual([])
      expect(result.candidates.filter((candidate) => candidate.kind === 'event')).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('drops knowledge with an unknown character or unknown target entity id', async () => {
    const fixture = createFixture()
    try {
      const extraction = makeExtraction(fixture.entityIds)
      extraction.knowledge[0]!.characterId = UNKNOWN_ID
      extraction.knowledge.push({
        ...extraction.knowledge[0]!,
        characterId: fixture.entityIds.hero,
        targetId: UNKNOWN_ID,
        status: 'suspects'
      })
      const provider = new FakeAiProvider()
      provider.enqueue(extraction)

      const result = await fixture.service.extract({
        chapter: fixture.chapter,
        content: CHAPTER_CONTENT,
        provider,
        model: 'test-model'
      })

      expect(result.stats).toEqual({ total: 6, dropped: 2 })
      expect(result.extraction.knowledge).toEqual([])
      expect(result.candidates.filter((candidate) => candidate.kind === 'knowledge')).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('keeps secret knowledge described by proposition text', async () => {
    const fixture = createFixture()
    try {
      const extraction = makeExtraction(fixture.entityIds)
      extraction.knowledge[0] = {
        ...extraction.knowledge[0]!,
        targetType: 'secret',
        targetId: null,
        propositionText: '无光之城藏在雨幕之后'
      }
      const provider = new FakeAiProvider()
      provider.enqueue(extraction)

      const result = await fixture.service.extract({
        chapter: fixture.chapter,
        content: CHAPTER_CONTENT,
        provider,
        model: 'test-model'
      })

      expect(result.stats).toEqual({ total: 5, dropped: 0 })
      expect(result.extraction.knowledge[0]?.targetType).toBe('secret')
    } finally {
      dispose(fixture)
    }
  })

  it('drops secret/other knowledge that carries an entity id or no proposition text', async () => {
    const fixture = createFixture()
    try {
      const extraction = makeExtraction(fixture.entityIds)
      extraction.knowledge[0] = {
        ...extraction.knowledge[0]!,
        targetType: 'secret',
        targetId: fixture.entityIds.city,
        propositionText: '无光之城藏在雨幕之后'
      }
      extraction.knowledge.push({
        ...extraction.knowledge[0]!,
        targetType: 'other',
        targetId: null,
        propositionText: '   '
      })
      const provider = new FakeAiProvider()
      provider.enqueue(extraction)

      const result = await fixture.service.extract({
        chapter: fixture.chapter,
        content: CHAPTER_CONTENT,
        provider,
        model: 'test-model'
      })

      expect(result.stats).toEqual({ total: 6, dropped: 2 })
      expect(result.extraction.knowledge).toEqual([])
      expect(result.candidates.filter((candidate) => candidate.kind === 'knowledge')).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('drops foreshadows with an unknown related entity id', async () => {
    const fixture = createFixture()
    try {
      const extraction = makeExtraction(fixture.entityIds)
      extraction.foreshadows[0]!.relatedEntityIds = [fixture.entityIds.hero, UNKNOWN_ID]
      const provider = new FakeAiProvider()
      provider.enqueue(extraction)

      const result = await fixture.service.extract({
        chapter: fixture.chapter,
        content: CHAPTER_CONTENT,
        provider,
        model: 'test-model'
      })

      expect(result.stats).toEqual({ total: 5, dropped: 1 })
      expect(result.extraction.foreshadows).toEqual([])
      expect(result.candidates.filter((candidate) => candidate.kind === 'foreshadow')).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('retries schema-invalid output once and reports usage for both calls', async () => {
    const fixture = createFixture()
    try {
      const provider = new FakeAiProvider()
      provider.enqueue({ facts: '不是数组' }, { inputTokens: 5, outputTokens: 2 })
      provider.enqueue(makeExtraction(fixture.entityIds), { inputTokens: 30, outputTokens: 12 })
      const usages: AiGenerationUsage[] = []

      const result = await fixture.service.extract({
        chapter: fixture.chapter,
        content: CHAPTER_CONTENT,
        provider,
        model: 'test-model',
        onUsage: (usage) => usages.push(usage)
      })

      expect(provider.calls).toHaveLength(2)
      expect(provider.calls[1]?.prompt).toContain('上一次输出未通过结构校验')
      expect(provider.calls[1]?.prompt).toContain('重新输出')
      expect(usages).toEqual([
        { inputTokens: 5, outputTokens: 2 },
        { inputTokens: 30, outputTokens: 12 }
      ])
      expect(result.stats).toEqual({ total: 5, dropped: 0 })
      expect(result.candidates).toHaveLength(5)
    } finally {
      dispose(fixture)
    }
  })

  it('throws AI_INVALID_OUTPUT after two schema-invalid attempts', async () => {
    const fixture = createFixture()
    try {
      const provider = new FakeAiProvider()
      provider.enqueue({ facts: '不是数组' }, { inputTokens: 5, outputTokens: 2 })
      provider.enqueue({ facts: '仍然不是数组' }, { inputTokens: 4, outputTokens: 1 })
      const usages: AiGenerationUsage[] = []

      const error = await captureAppError(
        fixture.service.extract({
          chapter: fixture.chapter,
          content: CHAPTER_CONTENT,
          provider,
          model: 'test-model',
          onUsage: (usage) => usages.push(usage)
        })
      )

      expect(error.code).toBe('AI_INVALID_OUTPUT')
      expect(error.message).toContain('章节抽取')
      expect(provider.calls).toHaveLength(2)
      expect(usages).toHaveLength(2)
    } finally {
      dispose(fixture)
    }
  })

  it('repairs an inverted chapter time instead of accepting it', async () => {
    const fixture = createFixture()
    try {
      const inverted = makeExtraction(fixture.entityIds)
      inverted.chapterTime = { label: '雨夜', startTick: 20, endTick: 10 }
      const provider = new FakeAiProvider()
      provider.enqueue(inverted)
      provider.enqueue(makeExtraction(fixture.entityIds))

      const result = await fixture.service.extract({
        chapter: fixture.chapter,
        content: CHAPTER_CONTENT,
        provider,
        model: 'test-model'
      })

      expect(provider.calls).toHaveLength(2)
      expect(provider.calls[1]?.prompt).toContain('startTick 不能晚于 endTick')
      expect(result.extraction.chapterTime).toEqual({ label: '雨夜', startTick: 10, endTick: 10 })
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a chapter-2 extraction below the prior canon end after one repair', async () => {
    const fixture = createFixture()
    try {
      const belowBaseline = makeExtraction(fixture.entityIds)
      belowBaseline.chapterTime = { label: '次日', startTick: 11, endTick: 12 }
      const provider = new FakeAiProvider()
      provider.enqueue(belowBaseline)
      provider.enqueue(belowBaseline)

      const error = await captureAppError(
        fixture.service.extract({
          chapter: fixture.chapter,
          content: CHAPTER_CONTENT,
          provider,
          model: 'test-model',
          priorStoryTime: { label: '第一夜', endTick: 12 }
        })
      )

      expect(error.code).toBe('AI_INVALID_OUTPUT')
      expect(error.message).toContain('结束刻 12')
      expect(provider.calls).toHaveLength(2)
      expect(provider.calls[0]?.prompt).toContain('第一夜')
      expect(provider.calls[1]?.prompt).toContain('上一次输出未通过结构校验')
    } finally {
      dispose(fixture)
    }
  })

  it('does not call the provider when the signal is already aborted', async () => {
    const fixture = createFixture()
    try {
      const controller = new AbortController()
      controller.abort()
      const provider = new FakeAiProvider()
      provider.enqueue(makeExtraction(fixture.entityIds))

      const error = await captureAppError(
        fixture.service.extract({
          chapter: fixture.chapter,
          content: CHAPTER_CONTENT,
          provider,
          model: 'test-model',
          signal: controller.signal
        })
      )

      expect(error.code).toBe('AI_CANCELLED')
      expect(provider.calls).toHaveLength(0)
    } finally {
      dispose(fixture)
    }
  })

  it('throws AI_CANCELLED when the signal aborts after the provider returns', async () => {
    const fixture = createFixture()
    try {
      const controller = new AbortController()
      const fake = new FakeAiProvider()
      fake.enqueue(makeExtraction(fixture.entityIds))
      const provider: AiProvider = {
        generateObject: async (req) => {
          const result = await fake.generateObject(req)
          controller.abort()
          return result
        },
        testConnection: () => fake.testConnection()
      }

      const error = await captureAppError(
        fixture.service.extract({
          chapter: fixture.chapter,
          content: CHAPTER_CONTENT,
          provider,
          model: 'test-model',
          signal: controller.signal
        })
      )

      expect(error.code).toBe('AI_CANCELLED')
      expect(fake.calls).toHaveLength(1)
    } finally {
      dispose(fixture)
    }
  })
})
