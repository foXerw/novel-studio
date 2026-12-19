import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type BlueprintDraft,
  type ChapterExtraction,
  type FactOverrideAction,
  type FactOverridePayload
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { EXTRACTION_PROMPT_VERSION_ID } from '../ai/prompts'
import { FakeAiProvider } from '../ai/providers/fake'
import type { AiGenerationRequest, AiGenerationResult, AiProvider } from '../ai/types'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { FactOverrideRepository } from '../repositories/factOverrideRepository'
import { ChapterAnalysisService } from './chapterAnalysisService'
import { ExtractionService } from './extractionService'
import { factSemanticKey } from './impactAnalysis'

const CHAPTER_CONTENT = '雨夜，林昼在钟楼下听见影说话。他握紧青铜钥匙。'

const draftMeta = {
  model: 'test-model',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

const storyContract = {
  genre: '奇幻',
  tone: '温暖而神秘',
  themes: ['成长', '身份认同'],
  audience: '青少年奇幻读者',
  endingDirection: '少年接受光影共存。'
} as const

function makeDraft(): BlueprintDraft {
  return {
    premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
    storyContract: { ...storyContract, themes: [...storyContract.themes] },
    entities: [
      {
        key: 'hero',
        type: 'character',
        name: '林昼',
        aliases: ['影子少年'],
        summary: '能听见影子说话的失忆少年'
      },
      {
        key: 'shadow',
        type: 'character',
        name: '影',
        aliases: [],
        summary: '林昼的影子，拥有王国记忆'
      },
      {
        key: 'city',
        type: 'location',
        name: '无光之城',
        aliases: [],
        summary: '被抹去的王国残影'
      },
      {
        key: 'key',
        type: 'item',
        name: '青铜钥匙',
        aliases: [],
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
            beats: [],
            children: []
          },
          {
            key: 'v1c2',
            level: 'chapter',
            title: '第二章 无光之城',
            summary: '少年跟随影子进入被抹去的城市。',
            beats: [],
            children: []
          }
        ]
      }
    ]
  }
}

interface EntityIds {
  hero: string
  shadow: string
  city: string
  key: string
}

function makeExtraction(ids: EntityIds): ChapterExtraction {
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
        quote: '他握紧青铜钥匙',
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

function withUnplantedPayoff(extraction: ChapterExtraction): ChapterExtraction {
  return {
    ...extraction,
    foreshadows: [
      ...extraction.foreshadows,
      {
        action: 'payoff',
        title: '断裂的剑',
        description: '断裂的剑被拔出。',
        relatedEntityIds: [],
        dueByChapterOrder: null,
        quote: '他握紧青铜钥匙',
        confidence: 0.9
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

interface AnalysisFixture {
  dir: string
  sqlite: SqliteDatabase
  projectId: string
  chapterId: string
  revisionId: string
  ids: EntityIds
  chapters: ChapterRepository
  consistency: ConsistencyRepository
  factOverrides: FactOverrideRepository
  analysis: ChapterAnalysisService
}

/** Approved blueprint plus one AI draft on the second chapter (order 2). */
function createFixture(): AnalysisFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-chapter-analysis-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)

  const projectId = newId()
  const now = nowIso()
  sqlite
    .prepare<[string, string, string, string]>(
      `INSERT INTO project (id, title, story_contract_json, created_at, updated_at)
       VALUES (?, ?, '{}', ?, ?)`
    )
    .run(projectId, '测试项目', now, now)

  const blueprints = new BlueprintRepository(sqlite)
  const saved = blueprints.saveDraft(makeDraft())
  for (const anchor of saved.anchors) {
    if (anchor.hardness === 'must') {
      blueprints.approveAnchor(anchor.id)
    }
  }
  const approved = blueprints.approve()
  const entityId = (name: string): string => {
    const entity = approved.entities.find((candidate) => candidate.name === name)
    if (entity === undefined) {
      throw new Error(`测试蓝图缺少实体：${name}`)
    }
    return entity.id
  }
  const ids: EntityIds = {
    hero: entityId('林昼'),
    shadow: entityId('影'),
    city: entityId('无光之城'),
    key: entityId('青铜钥匙')
  }

  const chapters = new ChapterRepository(sqlite)
  chapters.materializeFromPlan()
  const chapterId = chapters.list()[1]!.id
  const created = chapters.createDraft(
    chapterId,
    { content: CHAPTER_CONTENT, summary: '林昼在雨夜听见影说话。' },
    draftMeta
  )
  const consistency = new ConsistencyRepository(sqlite)
  const factOverrides = new FactOverrideRepository(sqlite)
  const analysis = new ChapterAnalysisService({
    chapters,
    consistency,
    extraction: new ExtractionService({ blueprints }),
    blueprints,
    factOverrides
  })

  return {
    dir,
    sqlite,
    projectId,
    chapterId,
    revisionId: created.revision!.id,
    ids,
    chapters,
    consistency,
    factOverrides,
    analysis
  }
}

function dispose(fixture: AnalysisFixture): void {
  fixture.sqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function countRows(fixture: AnalysisFixture, table: string): number {
  const row = fixture.sqlite
    .prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`)
    .get()
  return row?.count ?? 0
}

/** Committed chapter-1 fact: hero is already dead before chapter 2. */
function insertDeadFact(fixture: AnalysisFixture): void {
  const now = nowIso()
  fixture.sqlite
    .prepare<[string, string, string, string, string]>(
      `INSERT INTO facts
         (id, subject_id, predicate, value_json, revealed_in_order, time_precision,
          source_quote, narrative_mode, truth_status, status, confidence, created_at, updated_at)
       VALUES (?, ?, 'alive', ?, 1, 'exact', '林昼已经死了。', 'reality', 'true', 'active', 0.9, ?, ?)`
    )
    .run(newId(), fixture.ids.hero, JSON.stringify('false'), now, now)
}

function insertionOrderedRunIds(fixture: AnalysisFixture): string[] {
  return fixture.sqlite
    .prepare<[], { id: string }>('SELECT id FROM extraction_runs ORDER BY rowid')
    .all()
    .map((row) => row.id)
}

interface OverrideSeed {
  chapterId?: string
  action: FactOverrideAction
  matchKey: string
  payload: FactOverridePayload | null
  reason: string
}

function insertFactOverride(fixture: AnalysisFixture, seed: OverrideSeed): void {
  const now = nowIso()
  fixture.sqlite
    .prepare<[string, string, string, string, string | null, string, string, string]>(
      `INSERT INTO fact_overrides
         (id, chapter_id, revision_id, target_fact_id, match_key, action, payload_json,
          scope, reason, status, created_by, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, ?, ?, ?, 'chapter', ?, 'active', 'user', ?, ?)`
    )
    .run(
      newId(),
      seed.chapterId ?? fixture.chapterId,
      seed.matchKey,
      seed.action,
      seed.payload === null ? null : (JSON.stringify(seed.payload) ?? null),
      seed.reason,
      now,
      now
    )
}

/**
 * Runs an edit hook (a concurrent autosave) while the "provider" is in flight,
 * then returns a valid extraction built from the pre-edit content.
 */
class EditingProvider implements AiProvider {
  constructor(
    private readonly payload: ChapterExtraction,
    private readonly onGenerate: () => void
  ) {}

  async generateObject<T>(req: AiGenerationRequest<T>): Promise<AiGenerationResult<T>> {
    void req
    this.onGenerate()
    return {
      object: this.payload as T,
      usage: { inputTokens: 10, outputTokens: 5 }
    }
  }

  async testConnection(): Promise<void> {
    // Unused in these tests.
  }
}

describe('ChapterAnalysisService.analyze', () => {
  it('requires a new summary after edits and recovers from a failed extraction on retry', async () => {
    const fixture = createFixture()
    try {
      const { chapters, chapterId, revisionId, analysis, ids } = fixture
      expect(chapters.updateDraft(chapterId, revisionId, CHAPTER_CONTENT).summary)
        .toBe('林昼在雨夜听见影说话。')
      const content = CHAPTER_CONTENT + '他把钥匙收入内袋。'
      expect(chapters.updateDraft(chapterId, revisionId, content).summary).toBeNull()
      const provider = new FakeAiProvider()
      const input = { chapterId, revisionId, provider, model: 'test-model' }
      provider.enqueue(makeExtraction(ids))
      provider.enqueue(makeExtraction(ids))
      await expect(analysis.analyze(input)).rejects.toMatchObject({ code: 'AI_INVALID_OUTPUT' })
      expect(chapters.get(chapterId).summary).toBeNull()
      expect(() => chapters.commit(chapterId, revisionId)).toThrow()
      const summary = '林昼收好了钥匙。'
      provider.enqueue({ ...makeExtraction(ids), summary })
      await analysis.analyze(input)
      expect(provider.calls[2]!.system).toContain('"summary"')
      expect(chapters.commit(chapterId, revisionId).summary).toBe(summary)
    } finally {
      dispose(fixture)
    }
  })

  it('extracts, persists candidates and L0, completes the run, and marks the revision ready', async () => {
    const fixture = createFixture()
    try {
      const provider = new FakeAiProvider()
      provider.enqueue(makeExtraction(fixture.ids), { inputTokens: 100, outputTokens: 40 })

      const result = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'test-model'
      })

      expect(result).toEqual({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        status: 'ready',
        quality: { extracted: 4, badQuote: 0, badReference: 0, badRole: 0 },
        extractionRunId: expect.any(String),
        candidates: { total: 4, pending: 4, accepted: 0, rejected: 0 },
        issues: [],
        chapterTime: { label: '雨夜', startTick: 10, endTick: 10 }
      })

      const run = fixture.sqlite
        .prepare<
          [string],
          { status: string; model: string; prompt_version_id: string; stats_json: string }
        >(
          'SELECT status, model, prompt_version_id, stats_json FROM extraction_runs WHERE id = ?'
        )
        .get(result.extractionRunId!)
      expect(run).toMatchObject({
        status: 'done',
        model: 'test-model',
        prompt_version_id: EXTRACTION_PROMPT_VERSION_ID
      })
      expect(JSON.parse(run!.stats_json)).toEqual({
        quality: { extracted: 4, badQuote: 0, badReference: 0, badRole: 0 },
        chapterTime: { label: '雨夜', startTick: 10, endTick: 10 },
        total: 4,
        pending: 4,
        accepted: 0,
        rejected: 0
      })

      const revision = fixture.sqlite
        .prepare<[string], { analysis_status: string; analysis_error: string | null }>(
          'SELECT analysis_status, analysis_error FROM chapter_revisions WHERE id = ?'
        )
        .get(fixture.revisionId)
      expect(revision).toEqual({ analysis_status: 'ready', analysis_error: null })

      const candidates = fixture.sqlite
        .prepare<[], { status: string; confidence: number; source_quote: string }>(
          'SELECT status, confidence, source_quote FROM fact_candidates ORDER BY rowid'
        )
        .all()
      expect(candidates).toHaveLength(4)
      expect(candidates.every((row) => row.status === 'pending')).toBe(true)
      expect(candidates.map((row) => row.confidence)).toEqual([0.92, 0.9, 0.85, 0.8])

      // Analysis never writes the Canon ledger.
      for (const table of ['facts', 'events', 'knowledge', 'foreshadows', 'foreshadow_links']) {
        expect(countRows(fixture, table)).toBe(0)
      }

      expect(fixture.analysis.getAnalysis(fixture.chapterId)).toEqual(result)
      const request = provider.calls[0]
      expect(request?.prompt).toContain(CHAPTER_CONTENT)
      expect(request?.model).toBe('test-model')
    } finally {
      dispose(fixture)
    }
  })

  it('anchors chapter-2 extraction to the committed chapter-1 story time', async () => {
    const fixture = createFixture()
    try {
      const [chapterOne, chapterTwo] = fixture.chapters.list()
      expect(chapterTwo?.id).toBe(fixture.chapterId)
      const firstDraft = fixture.chapters.createDraft(
        chapterOne!.id,
        { content: CHAPTER_CONTENT, summary: '林昼在雨夜听见影说话。' },
        draftMeta
      )

      const firstExtraction = makeExtraction(fixture.ids)
      firstExtraction.chapterTime = { label: '雨夜', startTick: 10, endTick: 12 }
      const firstProvider = new FakeAiProvider()
      firstProvider.enqueue(firstExtraction)
      await fixture.analysis.analyze({
        chapterId: chapterOne!.id,
        revisionId: firstDraft.revision!.id,
        provider: firstProvider,
        model: 'test-model'
      })
      fixture.chapters.commit(chapterOne!.id, firstDraft.revision!.id)

      const secondExtraction = makeExtraction(fixture.ids)
      secondExtraction.chapterTime = { label: '次日', startTick: 13, endTick: 14 }
      secondExtraction.events[0]!.storyTick = 13
      const secondProvider = new FakeAiProvider()
      secondProvider.enqueue(secondExtraction)
      const result = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: secondProvider,
        model: 'test-model'
      })

      expect(result.status).toBe('ready')
      expect(result.issues).toEqual([])
      expect(result.chapterTime).toEqual({ label: '次日', startTick: 13, endTick: 14 })
      const prompt = secondProvider.calls[0]?.prompt ?? ''
      expect(prompt).toContain('上一已定稿章节')
      expect(prompt).toContain('雨夜')
      expect(prompt).toContain('结束刻 12')
    } finally {
      dispose(fixture)
    }
  })

  it('runs L0 against the prior state slice and persists its issues', async () => {
    const fixture = createFixture()
    try {
      insertDeadFact(fixture)
      const provider = new FakeAiProvider()
      provider.enqueue(makeExtraction(fixture.ids), { inputTokens: 10, outputTokens: 5 })

      const result = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'test-model'
      })

      expect(result.status).toBe('ready')
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'blocker',
          category: 'consistency',
          title: '已死亡角色参与事件',
          targetType: 'event',
          dedupKey: `l0:dead:${fixture.ids.hero}`
        })
      )
      expect(
        fixture.consistency.listOpenBlockers(fixture.chapterId, fixture.revisionId)
      ).toEqual(result.issues)
      // The prior fact is a committed ledger row; analysis must not add another.
      expect(countRows(fixture, 'facts')).toBe(1)
    } finally {
      dispose(fixture)
    }
  })

  it('fails the extraction run and marks the revision error when extraction throws', async () => {
    const fixture = createFixture()
    try {
      const provider = new FakeAiProvider()

      const error = await fixture.analysis
        .analyze({
          chapterId: fixture.chapterId,
          revisionId: fixture.revisionId,
          provider,
          model: 'test-model'
        })
        .catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('INTERNAL')

      const revision = fixture.sqlite
        .prepare<[string], { analysis_status: string; analysis_error: string | null }>(
          'SELECT analysis_status, analysis_error FROM chapter_revisions WHERE id = ?'
        )
        .get(fixture.revisionId)
      expect(revision?.analysis_status).toBe('error')
      expect(revision?.analysis_error).toContain('FakeAiProvider')

      const runs = fixture.sqlite
        .prepare<[], { status: string; error: string | null }>(
          'SELECT status, error FROM extraction_runs ORDER BY rowid'
        )
        .all()
      expect(runs).toHaveLength(1)
      expect(runs[0]?.status).toBe('error')
      expect(runs[0]?.error).toContain('FakeAiProvider')

      expect(countRows(fixture, 'fact_candidates')).toBe(0)
      for (const table of ['facts', 'events', 'knowledge', 'foreshadows']) {
        expect(countRows(fixture, table)).toBe(0)
      }
    } finally {
      dispose(fixture)
    }
  })

  it('supersedes prior pending candidates and open L0 issues on re-analysis', async () => {
    const fixture = createFixture()
    try {
      const firstProvider = new FakeAiProvider()
      firstProvider.enqueue(withUnplantedPayoff(makeExtraction(fixture.ids)))
      const first = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: firstProvider,
        model: 'test-model'
      })
      expect(first.issues).toHaveLength(1)
      expect(first.candidates.pending).toBe(5)

      const secondProvider = new FakeAiProvider()
      secondProvider.enqueue(makeExtraction(fixture.ids))
      const second = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: secondProvider,
        model: 'test-model'
      })

      expect(second.status).toBe('ready')
      expect(second.issues).toEqual([])
      // R17: counts describe the latest completed run only; the superseded
      // batch (rejected below) is history, not part of the working set.
      expect(second.candidates).toEqual({ total: 4, pending: 4, accepted: 0, rejected: 0 })
      expect(second.extractionRunId).not.toBe(first.extractionRunId)
      expect(insertionOrderedRunIds(fixture)).toEqual([
        first.extractionRunId,
        second.extractionRunId
      ])

      const candidateRows = fixture.sqlite
        .prepare<[], { status: string; resolved_at: string | null }>(
          'SELECT status, resolved_at FROM fact_candidates ORDER BY rowid'
        )
        .all()
      expect(candidateRows.slice(0, 5).map((row) => row.status)).toEqual(
        Array.from({ length: 5 }, () => 'rejected')
      )
      expect(candidateRows.slice(5).every((row) => row.status === 'pending')).toBe(true)
      expect(candidateRows.slice(5).every((row) => row.resolved_at === null)).toBe(true)

      const issueRows = fixture.sqlite
        .prepare<[], { status: string }>('SELECT status FROM review_issues ORDER BY rowid')
        .all()
      expect(issueRows).toEqual([{ status: 'dismissed' }])
    } finally {
      dispose(fixture)
    }
  })

  it('rejects an unknown revision before starting an extraction run', async () => {
    const fixture = createFixture()
    try {
      const provider = new FakeAiProvider()
      const error = await fixture.analysis
        .analyze({
          chapterId: fixture.chapterId,
          revisionId: 'missing-revision',
          provider,
          model: 'test-model'
        })
        .catch((caught: unknown) => caught)

      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('NOT_FOUND')
      expect(countRows(fixture, 'extraction_runs')).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('leaves a concurrently edited revision stale instead of applying late analysis', async () => {
    const fixture = createFixture()
    try {
      const provider = new EditingProvider(makeExtraction(fixture.ids), () => {
        fixture.chapters.updateDraft(
          fixture.chapterId,
          fixture.revisionId,
          '分析期间改动的正文。'
        )
      })

      const error = await fixture.analysis
        .analyze({
          chapterId: fixture.chapterId,
          revisionId: fixture.revisionId,
          provider,
          model: 'test-model'
        })
        .catch((caught: unknown) => caught)

      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('INVALID_INPUT')
      expect((error as AppError).message).toBe('正文已变化，请重新分析')

      // The autosave's `stale` (and cleared error) survives the late failure.
      const revision = fixture.sqlite
        .prepare<[string], { analysis_status: string; analysis_error: string | null }>(
          'SELECT analysis_status, analysis_error FROM chapter_revisions WHERE id = ?'
        )
        .get(fixture.revisionId)
      expect(revision).toEqual({ analysis_status: 'stale', analysis_error: null })

      // Nothing from the late attempt was persisted.
      expect(countRows(fixture, 'fact_candidates')).toBe(0)
      expect(countRows(fixture, 'review_runs')).toBe(0)
      expect(countRows(fixture, 'review_issues')).toBe(0)
      for (const table of ['facts', 'events', 'knowledge', 'foreshadows']) {
        expect(countRows(fixture, table)).toBe(0)
      }

      const run = fixture.sqlite
        .prepare<[], { status: string }>('SELECT status FROM extraction_runs ORDER BY rowid')
        .get()
      expect(run?.status).toBe('error')

      const analysis = fixture.analysis.getAnalysis(fixture.chapterId)
      expect(analysis).toMatchObject({
        status: 'stale',
        candidates: { total: 0, pending: 0, accepted: 0, rejected: 0 },
        issues: []
      })
    } finally {
      dispose(fixture)
    }
  })

  it('refuses to analyze a chapter committed while the analysis was queued', async () => {
    const fixture = createFixture()
    try {
      markAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId)
      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      const provider = new FakeAiProvider()

      const error = await fixture.analysis
        .analyze({
          chapterId: fixture.chapterId,
          revisionId: fixture.revisionId,
          provider,
          model: 'test-model'
        })
        .catch((caught: unknown) => caught)

      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('INVALID_INPUT')
      expect((error as AppError).message).toBe('已定稿章节不能重新分析')
      // Only the fixture's completed run exists; the rejected analyze started none.
      expect(countRows(fixture, 'extraction_runs')).toBe(1)

      // The canon revision's analysis status is not mutated by the rejected run.
      const revision = fixture.sqlite
        .prepare<[string], { analysis_status: string }>(
          'SELECT analysis_status FROM chapter_revisions WHERE id = ?'
        )
        .get(fixture.revisionId)
      expect(revision?.analysis_status).toBe('ready')
    } finally {
      dispose(fixture)
    }
  })

  it('analyzes a revision against the state strictly before its chapter', async () => {
    const fixture = createFixture()
    try {
      const firstExtraction = makeExtraction(fixture.ids)
      firstExtraction.facts = [
        {
          subjectId: fixture.ids.hero,
          predicate: 'has_ability',
          objectId: null,
          value: '灵视',
          validFromTick: 10,
          validToTick: 20,
          timePrecision: 'exact',
          narrativeMode: 'reality',
          truthStatus: 'true',
          quote: '林昼在钟楼下听见影说话',
          confidence: 0.92
        }
      ]
      firstExtraction.foreshadows = [
        {
          action: 'plant',
          title: '断裂的剑',
          description: '断剑伏笔。',
          relatedEntityIds: [],
          dueByChapterOrder: null,
          quote: '他握紧青铜钥匙',
          confidence: 0.9
        }
      ]
      const firstProvider = new FakeAiProvider()
      firstProvider.enqueue(firstExtraction)
      await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: firstProvider,
        model: 'test-model'
      })
      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      const started = fixture.chapters.startRevision(fixture.chapterId)
      const revisionId = started.revision!.id
      const revisionExtraction: ChapterExtraction = {
        facts: [
          {
            subjectId: fixture.ids.hero,
            predicate: 'uses_ability',
            objectId: null,
            value: '灵视',
            validFromTick: 12,
            validToTick: 13,
            timePrecision: 'exact',
            narrativeMode: 'reality',
            truthStatus: 'true',
            quote: '林昼在钟楼下听见影说话',
            confidence: 0.92
          }
        ],
        events: [],
        knowledge: [],
        foreshadows: [
          {
            action: 'payoff',
            title: '断裂的剑',
            description: '断剑回收。',
            relatedEntityIds: [],
            dueByChapterOrder: null,
            quote: '他握紧青铜钥匙',
            confidence: 0.9
          }
        ],
        chapterTime: { label: '雨夜', startTick: 12, endTick: 13 }
      }
      const revisionProvider = new FakeAiProvider()
      revisionProvider.enqueue(revisionExtraction)
      const result = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId,
        provider: revisionProvider,
        model: 'test-model'
      })

      expect(result.status).toBe('ready')
      expect(result.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            severity: 'blocker',
            title: '使用了未掌握的能力',
            dedupKey: `l0:ability:${fixture.ids.hero}`
          }),
          expect.objectContaining({
            severity: 'blocker',
            title: '伏笔回收缺少埋设',
            dedupKey: 'l0:foreshadow:断裂的剑'
          })
        ])
      )
    } finally {
      dispose(fixture)
    }
  })

  it('suppresses matching fact candidates before L0 and persistence', async () => {
    const fixture = createFixture()
    try {
      const extraction = makeExtraction(fixture.ids)
      extraction.facts = [
        {
          subjectId: fixture.ids.hero,
          predicate: 'uses_ability',
          objectId: null,
          value: '灵视',
          validFromTick: 10,
          validToTick: 10,
          timePrecision: 'exact',
          narrativeMode: 'reality',
          truthStatus: 'true',
          quote: '林昼在钟楼下听见影说话',
          confidence: 0.92
        }
      ]
      extraction.chapterTime = { label: '雨夜', startTick: 10, endTick: 10 }
      insertFactOverride(fixture, {
        action: 'suppress',
        matchKey: factSemanticKey({
          subjectId: fixture.ids.hero,
          predicate: 'uses_ability',
          objectId: null,
          value: '灵视'
        }),
        payload: null,
        reason: '正文未使用能力'
      })
      const provider = new FakeAiProvider()
      provider.enqueue(extraction)

      const result = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'test-model'
      })

      expect(result.status).toBe('ready')
      // Without the override this high-confidence use would raise an L0 blocker.
      expect(result.issues).toEqual([])
      expect(result.candidates).toEqual({ total: 3, pending: 3, accepted: 0, rejected: 0 })
      expect(
        fixture.sqlite
          .prepare<[], { count: number }>(
            "SELECT COUNT(*) AS count FROM fact_candidates WHERE kind = 'fact'"
          )
          .get()?.count
      ).toBe(0)
      expect(countRows(fixture, 'fact_candidates')).toBe(3)
    } finally {
      dispose(fixture)
    }
  })

  it('replaces matching fact candidates before L0 and persists confidence 1', async () => {
    const fixture = createFixture()
    try {
      const extraction = makeExtraction(fixture.ids)
      extraction.facts = [
        {
          subjectId: fixture.ids.hero,
          predicate: 'uses_ability',
          objectId: null,
          value: '灵视',
          validFromTick: 10,
          validToTick: 10,
          timePrecision: 'exact',
          narrativeMode: 'reality',
          truthStatus: 'true',
          quote: '林昼在钟楼下听见影说话',
          confidence: 0.4
        }
      ]
      extraction.chapterTime = { label: '雨夜', startTick: 10, endTick: 10 }
      insertFactOverride(fixture, {
        action: 'replace',
        matchKey: factSemanticKey({
          subjectId: fixture.ids.hero,
          predicate: 'uses_ability',
          objectId: null,
          value: '灵视'
        }),
        payload: { value: '影之视力' },
        reason: '修正能力名称'
      })
      const provider = new FakeAiProvider()
      provider.enqueue(extraction)

      const result = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'test-model'
      })

      expect(result.status).toBe('ready')
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'blocker',
          title: '使用了未掌握的能力',
          dedupKey: `l0:ability:${fixture.ids.hero}`
        })
      )
      expect(result.candidates).toEqual({ total: 4, pending: 4, accepted: 0, rejected: 0 })
      const factRows = fixture.sqlite
        .prepare<
          [],
          { payload_json: string; confidence: number; source_quote: string | null }
        >(
          `SELECT payload_json, confidence, source_quote
             FROM fact_candidates WHERE kind = 'fact' ORDER BY rowid`
        )
        .all()
      expect(factRows).toHaveLength(1)
      expect(factRows[0]?.confidence).toBe(1)
      expect(factRows[0]?.source_quote).toBe('林昼在钟楼下听见影说话')
      expect(JSON.parse(factRows[0]!.payload_json)).toMatchObject({
        value: '影之视力',
        quote: '林昼在钟楼下听见影说话',
        confidence: 1
      })
    } finally {
      dispose(fixture)
    }
  })

  it('appends asserted facts before L0 and persists the author quote with confidence 1', async () => {
    const fixture = createFixture()
    try {
      const extraction = makeExtraction(fixture.ids)
      extraction.facts = []
      extraction.chapterTime = { label: '雨夜', startTick: 10, endTick: 10 }
      const payload: FactOverridePayload = {
        subjectId: fixture.ids.hero,
        predicate: 'uses_ability',
        objectId: null,
        value: '灵视',
        validFromTick: 10,
        validToTick: 10,
        timePrecision: 'exact',
        truthStatus: 'true',
        narrativeMode: 'reality'
      }
      insertFactOverride(fixture, {
        action: 'assert',
        matchKey: factSemanticKey({
          subjectId: fixture.ids.hero,
          predicate: 'uses_ability',
          objectId: null,
          value: '灵视'
        }),
        payload,
        reason: '补充使用能力'
      })
      const provider = new FakeAiProvider()
      provider.enqueue(extraction)

      const result = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'test-model'
      })

      expect(result.status).toBe('ready')
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          severity: 'blocker',
          title: '使用了未掌握的能力',
          dedupKey: `l0:ability:${fixture.ids.hero}`
        })
      )
      expect(result.candidates).toEqual({ total: 4, pending: 4, accepted: 0, rejected: 0 })
      const factRows = fixture.sqlite
        .prepare<
          [],
          { payload_json: string; confidence: number; source_quote: string | null }
        >(
          `SELECT payload_json, confidence, source_quote
             FROM fact_candidates WHERE kind = 'fact' ORDER BY rowid`
        )
        .all()
      expect(factRows).toHaveLength(1)
      expect(factRows[0]?.confidence).toBe(1)
      expect(factRows[0]?.source_quote).toBe('作者修正：补充使用能力')
      expect(JSON.parse(factRows[0]!.payload_json)).toMatchObject({
        subjectId: fixture.ids.hero,
        predicate: 'uses_ability',
        value: '灵视',
        validFromTick: 10,
        validToTick: 10,
        timePrecision: 'exact',
        quote: '作者修正：补充使用能力',
        confidence: 1
      })
    } finally {
      dispose(fixture)
    }
  })

  it('re-applies persisted suppress, replace, and assert overrides on re-analysis', async () => {
    const fixture = createFixture()
    try {
      const extraction = makeExtraction(fixture.ids)
      extraction.facts = [
        {
          subjectId: fixture.ids.hero,
          predicate: 'uses_ability',
          objectId: null,
          value: '灵视',
          validFromTick: 10,
          validToTick: 10,
          timePrecision: 'exact',
          narrativeMode: 'reality',
          truthStatus: 'true',
          quote: '林昼在钟楼下听见影说话',
          confidence: 0.92
        },
        {
          subjectId: fixture.ids.hero,
          predicate: 'has_ability',
          objectId: null,
          value: '旧能力',
          validFromTick: null,
          validToTick: null,
          timePrecision: 'unknown',
          narrativeMode: 'reality',
          truthStatus: 'true',
          quote: '他握紧青铜钥匙',
          confidence: 0.9
        }
      ]
      extraction.chapterTime = { label: '雨夜', startTick: 10, endTick: 10 }
      insertFactOverride(fixture, {
        action: 'suppress',
        matchKey: factSemanticKey({
          subjectId: fixture.ids.hero,
          predicate: 'uses_ability',
          objectId: null,
          value: '灵视'
        }),
        payload: null,
        reason: '删除使用能力'
      })
      insertFactOverride(fixture, {
        action: 'replace',
        matchKey: factSemanticKey({
          subjectId: fixture.ids.hero,
          predicate: 'has_ability',
          objectId: null,
          value: '旧能力'
        }),
        payload: { value: '新能力' },
        reason: '改能力名'
      })
      insertFactOverride(fixture, {
        action: 'assert',
        matchKey: factSemanticKey({
          subjectId: fixture.ids.hero,
          predicate: 'owns',
          objectId: fixture.ids.key,
          value: null
        }),
        payload: {
          subjectId: fixture.ids.hero,
          predicate: 'owns',
          objectId: fixture.ids.key,
          value: null,
          validFromTick: null,
          validToTick: null,
          timePrecision: 'unknown',
          truthStatus: 'true',
          narrativeMode: 'reality'
        },
        reason: '补持有'
      })
      const provider = new FakeAiProvider()
      provider.enqueue(extraction)
      // A later model can finally notice the same holding. Its pending claim
      // must neither replace the author's correction nor require a second vote.
      provider.enqueue({
        ...extraction,
        facts: [...extraction.facts, {
          ...extraction.facts[1]!, predicate: 'owns', objectId: fixture.ids.key,
          value: null, quote: 'L1', confidence: 0.7
        }]
      })

      const first = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'test-model'
      })
      const second = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'test-model'
      })

      for (const result of [first, second]) {
        expect(result.status).toBe('ready')
        expect(result.issues).toEqual([])
        expect(result.candidates).toEqual({
          total: 5,
          pending: 5,
          accepted: 0,
          rejected: 0
        })
      }
      const pendingFacts = fixture.sqlite
        .prepare<[], { payload_json: string; confidence: number; source_quote: string }>(
          `SELECT payload_json, confidence, source_quote
             FROM fact_candidates
            WHERE kind = 'fact' AND status = 'pending'
            ORDER BY rowid`
        )
        .all()
      expect(pendingFacts).toHaveLength(2)
      expect(JSON.parse(pendingFacts[0]!.payload_json)).toMatchObject({
        predicate: 'has_ability',
        value: '新能力',
        confidence: 1
      })
      expect(pendingFacts[0]?.source_quote).toBe('他握紧青铜钥匙')
      expect(JSON.parse(pendingFacts[1]!.payload_json)).toMatchObject({
        predicate: 'owns',
        objectId: fixture.ids.key,
        quote: '作者修正：补持有',
        confidence: 1
      })
      expect(pendingFacts[1]?.source_quote).toBe('作者修正：补持有')
      expect(insertionOrderedRunIds(fixture)).toHaveLength(2)
    } finally {
      dispose(fixture)
    }
  })

  it('applies an override created by an immediate correction to a later revision analysis', async () => {
    const fixture = createFixture()
    try {
      const provider = new FakeAiProvider()
      provider.enqueue(makeExtraction(fixture.ids))
      const analyzed = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'test-model'
      })
      expect(analyzed.status).toBe('ready')
      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      const activeFact = fixture.sqlite
        .prepare<
          [string],
          { id: string; value_json: string; predicate: string }
        >(
          `SELECT id, value_json, predicate FROM facts
            WHERE asserted_in_chapter_id = ? AND status = 'active'`
        )
        .get(fixture.chapterId)!
      expect(activeFact.predicate).toBe('has_ability')

      fixture.factOverrides.applyCorrection({
        chapterId: fixture.chapterId,
        action: 'suppress',
        factId: activeFact.id,
        reason: '正文没有写该能力'
      })

      const started = fixture.chapters.startRevision(fixture.chapterId)
      const revisionId = started.revision!.id
      expect(revisionId).not.toBe(fixture.revisionId)
      const revisionProvider = new FakeAiProvider()
      revisionProvider.enqueue(makeExtraction(fixture.ids))

      const result = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId,
        provider: revisionProvider,
        model: 'test-model'
      })

      expect(result.status).toBe('ready')
      expect(result.candidates).toEqual({ total: 3, pending: 3, accepted: 0, rejected: 0 })
      expect(
        fixture.sqlite
          .prepare<[string], { count: number }>(
            `SELECT COUNT(*) AS count FROM fact_candidates
              WHERE revision_id = ? AND kind = 'fact'`
          )
          .get(revisionId)?.count
      ).toBe(0)
      expect(
        fixture.sqlite
          .prepare<[string], { count: number }>(
            `SELECT COUNT(*) AS count FROM fact_overrides
              WHERE chapter_id = ? AND status = 'active'`
          )
          .get(fixture.chapterId)?.count
      ).toBe(1)
    } finally {
      dispose(fixture)
    }
  })

  it('does not resurrect an asserted-then-suppressed fact during revision re-analysis', async () => {
    const fixture = createFixture()
    try {
      markAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId)
      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      fixture.factOverrides.applyCorrection({
        chapterId: fixture.chapterId,
        action: 'assert',
        assertion: {
          subjectId: fixture.ids.hero,
          predicate: 'uses_ability',
          objectId: null,
          value: '灵视',
          validFromTick: null,
          validToTick: null,
          timePrecision: 'unknown',
          truthStatus: 'true',
          narrativeMode: 'reality'
        },
        reason: '补充使用能力'
      })
      const assertedFact = fixture.sqlite
        .prepare<[string], { id: string }>(
          `SELECT id FROM facts
            WHERE asserted_in_chapter_id = ? AND status = 'active'`
        )
        .get(fixture.chapterId)!
      fixture.factOverrides.applyCorrection({
        chapterId: fixture.chapterId,
        action: 'suppress',
        factId: assertedFact.id,
        reason: '其实没有使用能力'
      })

      const overrideRows = fixture.sqlite
        .prepare<[string], { action: string; match_key: string }>(
          `SELECT action, match_key FROM fact_overrides
            WHERE chapter_id = ? ORDER BY rowid`
        )
        .all(fixture.chapterId)
      expect(overrideRows.map((row) => row.action)).toEqual(['assert', 'suppress'])
      expect(overrideRows[0]?.match_key).toBe(overrideRows[1]?.match_key)

      const started = fixture.chapters.startRevision(fixture.chapterId)
      const revisionId = started.revision!.id
      const extraction = makeExtraction(fixture.ids)
      extraction.facts = [
        {
          subjectId: fixture.ids.hero,
          predicate: 'uses_ability',
          objectId: null,
          value: '灵视',
          validFromTick: null,
          validToTick: null,
          timePrecision: 'unknown',
          narrativeMode: 'reality',
          truthStatus: 'true',
          quote: '林昼在钟楼下听见影说话',
          confidence: 0.92
        }
      ]
      const provider = new FakeAiProvider()
      provider.enqueue(extraction)

      const result = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId,
        provider,
        model: 'test-model'
      })

      expect(result.status).toBe('ready')
      // An unknown-time use would raise an L0 medium issue if it survived.
      expect(result.issues).toEqual([])
      expect(result.candidates).toEqual({ total: 3, pending: 3, accepted: 0, rejected: 0 })
      expect(
        fixture.sqlite
          .prepare<[string], { count: number }>(
            `SELECT COUNT(*) AS count FROM fact_candidates
              WHERE revision_id = ? AND kind = 'fact'`
          )
          .get(revisionId)?.count
      ).toBe(0)
      expect(
        fixture.sqlite
          .prepare<[string], { count: number }>(
            `SELECT COUNT(*) AS count FROM facts
              WHERE asserted_in_chapter_id = ? AND status = 'active'`
          )
          .get(fixture.chapterId)?.count
      ).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('does not resurrect a replaced-then-suppressed fact during revision re-analysis', async () => {
    const fixture = createFixture()
    try {
      const firstExtraction = makeExtraction(fixture.ids)
      firstExtraction.facts = [
        {
          subjectId: fixture.ids.hero,
          predicate: 'uses_ability',
          objectId: null,
          value: '灵视',
          validFromTick: null,
          validToTick: null,
          timePrecision: 'unknown',
          narrativeMode: 'reality',
          truthStatus: 'true',
          quote: '林昼在钟楼下听见影说话',
          confidence: 0.92
        }
      ]
      const firstProvider = new FakeAiProvider()
      firstProvider.enqueue(firstExtraction)
      const analyzed = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: firstProvider,
        model: 'test-model'
      })
      expect(analyzed.status).toBe('ready')
      expect(analyzed.issues).not.toContainEqual(
        expect.objectContaining({ severity: 'blocker' })
      )
      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      const originalFact = fixture.sqlite
        .prepare<[string], { id: string }>(
          `SELECT id FROM facts
            WHERE asserted_in_chapter_id = ? AND status = 'active'`
        )
        .get(fixture.chapterId)!
      fixture.factOverrides.applyCorrection({
        chapterId: fixture.chapterId,
        action: 'replace',
        factId: originalFact.id,
        patch: { value: '预知' },
        reason: '改为预知'
      })
      const replacedFact = fixture.sqlite
        .prepare<[string], { id: string; value_json: string }>(
          `SELECT id, value_json FROM facts
            WHERE asserted_in_chapter_id = ? AND status = 'active'`
        )
        .get(fixture.chapterId)!
      expect(replacedFact.id).not.toBe(originalFact.id)
      expect(replacedFact.value_json).toBe(JSON.stringify('预知'))
      fixture.factOverrides.applyCorrection({
        chapterId: fixture.chapterId,
        action: 'suppress',
        factId: replacedFact.id,
        reason: '删除预知'
      })

      const overrideRows = fixture.sqlite
        .prepare<[string], { action: string; match_key: string }>(
          `SELECT action, match_key FROM fact_overrides
            WHERE chapter_id = ? ORDER BY rowid`
        )
        .all(fixture.chapterId)
      expect(overrideRows.map((row) => row.action)).toEqual(['replace', 'suppress'])
      expect(overrideRows[0]?.match_key).not.toBe(overrideRows[1]?.match_key)

      const started = fixture.chapters.startRevision(fixture.chapterId)
      const revisionId = started.revision!.id
      const revisionExtraction = makeExtraction(fixture.ids)
      revisionExtraction.facts = [
        {
          subjectId: fixture.ids.hero,
          predicate: 'uses_ability',
          objectId: null,
          value: '灵视',
          validFromTick: null,
          validToTick: null,
          timePrecision: 'unknown',
          narrativeMode: 'reality',
          truthStatus: 'true',
          quote: '林昼在钟楼下听见影说话',
          confidence: 0.92
        }
      ]
      const provider = new FakeAiProvider()
      provider.enqueue(revisionExtraction)

      const result = await fixture.analysis.analyze({
        chapterId: fixture.chapterId,
        revisionId,
        provider,
        model: 'test-model'
      })

      expect(result.status).toBe('ready')
      expect(result.issues).toEqual([])
      expect(result.candidates).toEqual({ total: 3, pending: 3, accepted: 0, rejected: 0 })
      expect(
        fixture.sqlite
          .prepare<[string], { count: number }>(
            `SELECT COUNT(*) AS count FROM fact_candidates
              WHERE revision_id = ? AND kind = 'fact'`
          )
          .get(revisionId)?.count
      ).toBe(0)
      expect(
        fixture.sqlite
          .prepare<[string], { count: number }>(
            `SELECT COUNT(*) AS count FROM facts
              WHERE asserted_in_chapter_id = ? AND status = 'active'`
          )
          .get(fixture.chapterId)?.count
      ).toBe(0)
    } finally {
      dispose(fixture)
    }
  })
})
