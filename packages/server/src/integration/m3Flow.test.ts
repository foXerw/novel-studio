import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  type BlueprintDraft,
  type ChapterExtraction,
  type JobRecord
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { FakeAiProvider } from '../ai/providers/fake'
import { UsageRepository, type UsageRow } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite } from '../db/sqlite'
import { JobRunner } from '../jobs/jobRunner'
import { ProjectRegistry } from '../projects/registry'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { FactOverrideRepository } from '../repositories/factOverrideRepository'
import { ChapterAnalysisService } from '../services/chapterAnalysisService'
import { ChapterContextService } from '../services/chapterContext'
import { ChapterJobService } from '../services/chapterJobService'
import { ChapterService } from '../services/chapterService'
import { ExtractionService } from '../services/extractionService'

const FAKE_MODEL = 'fake-model'
const FAKE_PROVIDER_ID = 'fake-provider'

const DRAFT_SUMMARY = '第一章摘要：林昼在雨夜觉醒影语。'
const BLOCKER_DRAFT_SUMMARY = '第一章摘要：林昼仓促迎敌。'

// Every quoted line is copied verbatim into the generated draft, because the
// extraction service drops any item whose quote does not appear in the text.
const ABILITY_QUOTE = '林昼在钟楼下听见影子低语。'
const OWN_QUOTE = '他握紧青铜钥匙，却始终没有告诉任何人。'
const CLAIM_QUOTE = '守卫们都说无光之城早已灭亡。'
const KNOWLEDGE_QUOTE = '林昼记住了影子在雨里说出的名字。'
const FORESHADOW_QUOTE = '青铜钥匙在月光下发出微光。'
const EVENT_QUOTE = '影子第一次开口时，满城雨声忽然停了。'
const BLOCKER_QUOTE = '林昼抬手唤起火焰，逼退了雨幕。'
const FILLER = '雨落在无光之城的城墙上，少年听见影子低语。'

// The filler pushes the quoted opening past the 2000-character previous-ending
// window, so quotes can only surface through the committed state slice.
const DRAFT_CONTENT = [
  ABILITY_QUOTE,
  KNOWLEDGE_QUOTE,
  FORESHADOW_QUOTE,
  EVENT_QUOTE,
  OWN_QUOTE,
  CLAIM_QUOTE,
  FILLER.repeat(140)
].join('\n\n')
const BLOCKER_DRAFT_CONTENT = [BLOCKER_QUOTE, FILLER.repeat(140)].join('\n\n')

const APPROVED_BLUEPRINT: BlueprintDraft = {
  premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
  storyContract: {
    genre: '奇幻',
    tone: '温暖而神秘',
    themes: ['成长', '身份认同'],
    audience: '青少年与成年奇幻读者',
    endingDirection: '少年接受光影共存，选择守护两个世界'
  },
  entities: [
    {
      key: 'hero',
      type: 'character',
      name: '林昼',
      aliases: ['影子少年'],
      summary: '能听见影子低语的失忆少年'
    },
    {
      key: 'shadow',
      type: 'character',
      name: '影',
      aliases: [],
      summary: '林昼的影子，拥有被抹去的王国记忆'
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
  bibleEntries: [
    {
      entityKey: 'hero',
      kind: 'trait',
      title: '影语者',
      content: '能听见影子低语的人。'
    }
  ],
  anchors: [
    {
      title: '雨夜初语',
      description: '林昼第一次听见影子开口',
      type: 'event',
      hardness: 'must'
    }
  ],
  plan: [
    {
      key: 'v1',
      level: 'volume',
      title: '第一卷 雨夜启程',
      summary: '少年进入无光之城。',
      beats: [],
      children: [
        {
          key: 'v1c1',
          level: 'chapter',
          title: '第一章 雨夜低语',
          summary: '少年第一次听见影子说话。',
          beats: ['雨夜相遇', '影子开口'],
          children: []
        },
        {
          key: 'v1c2',
          level: 'chapter',
          title: '第二章 无光之城',
          summary: '少年跟随影子进入被抹去的城市。',
          beats: ['踏入城门', '影子开路'],
          children: []
        }
      ]
    }
  ]
}

interface M3EntityIds {
  hero: string
  shadow: string
  city: string
  key: string
}

type CountableTable =
  | 'facts'
  | 'fact_reveals'
  | 'events'
  | 'knowledge'
  | 'foreshadows'
  | 'foreshadow_links'
  | 'fact_candidates'
  | 'extraction_runs'
  | 'review_runs'
  | 'review_issues'

/**
 * Real file-backed M3 stack: temp workspace, library DB, project DB with v3
 * migrations, the approved 2-chapter blueprint, chapter/analysis/context
 * services, a persisted job runner, and a fake AI provider behind the real
 * `resolveAi` injection point. The fake provider is the only substitute for
 * production; nothing reaches the network.
 */
interface M3Flow {
  projectId: string
  chapterService: ChapterService
  chapterJobs: ChapterJobService
  consistency: ConsistencyRepository
  provider: FakeAiProvider
  /** Ids of the four approved blueprint entities, keyed by role. */
  ids: M3EntityIds
  /** All usage ledger rows (generation + extraction). */
  usageRows(): UsageRow[]
  /** `project.ledger_version`, bumped only by an atomic Canon commit. */
  ledgerVersion(): number
  /** Direct row count for a consistency/ledger table. */
  rowCount(table: CountableTable): number
  /** `fact_reveals."order"` values in insertion order. */
  factRevealOrders(): number[]
  /** `foreshadow_links.kind` values in insertion order. */
  foreshadowLinkKinds(): string[]
  /** `review_issues.status` values in insertion order. */
  reviewIssueStatuses(): string[]
  /** `audit_log.action` rows recorded for one chapter. */
  chapterAuditActions(chapterId: string): string[]
  /** Bounded poll until the persisted job reaches a terminal state. */
  waitForJob(jobId: string): Promise<JobRecord>
  dispose(): void
}

/** One validated high-confidence extraction that must commit cleanly. */
function successExtraction(ids: M3EntityIds): ChapterExtraction {
  return {
    facts: [
      {
        subjectId: ids.hero,
        predicate: 'has_ability',
        objectId: null,
        value: '听见影子低语',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: ABILITY_QUOTE,
        confidence: 0.95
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
        quote: OWN_QUOTE,
        confidence: 0.5
      },
      {
        subjectId: ids.city,
        predicate: 'status',
        objectId: null,
        value: '早已灭亡',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'claim',
        quote: CLAIM_QUOTE,
        confidence: 0.9
      }
    ],
    events: [
      {
        title: '雨夜初语',
        description: '林昼在雨夜第一次听见影子开口。',
        participantIds: [ids.hero, ids.shadow],
        locationId: ids.city,
        storyTick: 10,
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: EVENT_QUOTE,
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
        quote: KNOWLEDGE_QUOTE,
        confidence: 0.9
      }
    ],
    foreshadows: [
      {
        action: 'plant',
        title: '青铜钥匙的秘密',
        description: '钥匙会在后续章节开启无光之城。',
        relatedEntityIds: [ids.hero, ids.key],
        dueByChapterOrder: 2,
        quote: FORESHADOW_QUOTE,
        confidence: 0.9
      }
    ],
    chapterTime: { label: '雨夜', startTick: 10, endTick: 12 }
  }
}

/**
 * Extraction whose only fact is a precisely timed ability use that was never
 * acquired. The known use time is what makes this a hard block (R14).
 */
function blockerExtraction(ids: M3EntityIds): ChapterExtraction {
  return {
    facts: [
      {
        subjectId: ids.hero,
        predicate: 'uses_ability',
        objectId: null,
        value: '唤起火焰',
        validFromTick: 10,
        validToTick: 12,
        timePrecision: 'exact',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: BLOCKER_QUOTE,
        confidence: 0.95
      }
    ],
    events: [],
    knowledge: [],
    foreshadows: [],
    chapterTime: { label: '雨夜', startTick: 10, endTick: 12 }
  }
}

/**
 * Polls the persisted job row until it reaches a terminal state. A bounded wait
 * keeps a wedged handler from hanging the suite; there is no fixed settle sleep.
 */
async function waitForJob(runner: JobRunner, jobId: string, timeoutMs = 5000): Promise<JobRecord> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const job = runner.get(jobId)
    if (job === null) {
      throw new Error(`任务 ${jobId} 不存在`)
    }
    if (job.status !== 'queued' && job.status !== 'running') {
      return job
    }
    if (Date.now() > deadline) {
      throw new Error(`任务 ${jobId} 在 ${timeoutMs}ms 内未结束（当前 ${job.status}）`)
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function createM3Flow(): M3Flow {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m3-flow-'))
  const workspaceDir = join(root, 'workspace')
  const library = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(library)
  const registry = new ProjectRegistry({ library, workspaceDir })

  const dispose = (): void => {
    try {
      registry.close()
    } finally {
      try {
        library.close()
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    }
  }

  try {
    const project = registry.create({
      title: 'M3 一致性流程',
      permissionMode: 'director',
      reviewPreset: 'standard'
    })
    registry.open(project.id)
    const active = registry.getActive()
    if (active === null) {
      throw new Error('M3 流程夹具：项目未打开')
    }
    const db = active.db

    // The approved 2-chapter blueprint is the whole plan; `ChapterService.list`
    // materializes it. The fixture never materializes chapters itself.
    const blueprint = new BlueprintRepository(db)
    const saved = blueprint.saveDraft(APPROVED_BLUEPRINT)
    for (const anchor of saved.anchors) {
      if (anchor.hardness === 'must') {
        blueprint.approveAnchor(anchor.id)
      }
    }
    const approved = blueprint.approve()
    if (!approved.approved) {
      throw new Error('M3 流程夹具：蓝图未批准')
    }
    const entityId = (name: string): string => {
      const entity = approved.entities.find((candidate) => candidate.name === name)
      if (entity === undefined) {
        throw new Error(`M3 流程夹具：缺少实体 ${name}`)
      }
      return entity.id
    }
    const ids: M3EntityIds = {
      hero: entityId('林昼'),
      shadow: entityId('影'),
      city: entityId('无光之城'),
      key: entityId('青铜钥匙')
    }

    const chapters = new ChapterRepository(db)
    const consistency = new ConsistencyRepository(db)
    const context = new ChapterContextService({ blueprint, chapters, consistency })
    const chapterService = new ChapterService({ chapters, consistency, context })
    const analysis = new ChapterAnalysisService({
      chapters,
      consistency,
      extraction: new ExtractionService({ blueprints: blueprint }),
      blueprints: blueprint,
      factOverrides: new FactOverrideRepository(db)
    })
    const runner = new JobRunner(db)
    const usage = new UsageRepository(library)

    // The sole fake: queued draft/extraction responses served behind the same
    // `resolveAi` injection point production uses.
    const provider = new FakeAiProvider()
    const chapterJobs = new ChapterJobService({
      projectId: active.summary.id,
      chapters: chapterService,
      analysis,
      jobs: runner,
      usage,
      resolveAi: async () => ({
        provider,
        model: FAKE_MODEL,
        providerId: FAKE_PROVIDER_ID
      })
    })

    const rowCount = (table: CountableTable): number =>
      db.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count ?? 0

    return {
      projectId: active.summary.id,
      chapterService,
      chapterJobs,
      consistency,
      provider,
      ids,
      usageRows: () => usage.list(),
      ledgerVersion: () =>
        db
          .prepare<[], { ledger_version: number }>('SELECT ledger_version FROM project LIMIT 1')
          .get()?.ledger_version ?? -1,
      rowCount,
      factRevealOrders: () =>
        db
          .prepare<[], { sort_order: number }>(
            'SELECT "order" AS sort_order FROM fact_reveals ORDER BY rowid'
          )
          .all()
          .map((row) => row.sort_order),
      foreshadowLinkKinds: () =>
        db
          .prepare<[], { kind: string }>('SELECT kind FROM foreshadow_links ORDER BY rowid')
          .all()
          .map((row) => row.kind),
      reviewIssueStatuses: () =>
        db
          .prepare<[], { status: string }>('SELECT status FROM review_issues ORDER BY rowid')
          .all()
          .map((row) => row.status),
      chapterAuditActions: (chapterId) =>
        db
          .prepare<[string], { action: string }>(
            `SELECT action FROM audit_log
             WHERE entity_type = 'chapter' AND entity_id = ?
             ORDER BY created_at, rowid`
          )
          .all(chapterId)
          .map((row) => row.action),
      waitForJob: (jobId) => waitForJob(runner, jobId),
      dispose
    }
  } catch (error) {
    dispose()
    throw error
  }
}

describe('M3 consistency end-to-end flow with a fake provider', () => {
  it('analyzes a generated chapter, applies high-confidence canon only at commit, and feeds chapter 2 context', async () => {
    const flow = createM3Flow()
    try {
      // --- Materialize the approved 2-chapter plan -------------------------
      const chapters = flow.chapterService.list()
      expect(chapters).toHaveLength(2)
      const chapter1 = chapters[0]!
      const chapter2 = chapters[1]!
      expect(chapter1.order).toBe(1)
      expect(chapter2.order).toBe(2)

      // --- Generate chapter 1; the same job auto-runs analysis ------------
      flow.provider.enqueue(
        { content: DRAFT_CONTENT, summary: DRAFT_SUMMARY },
        { inputTokens: 120, outputTokens: 80 }
      )
      flow.provider.enqueue(successExtraction(flow.ids), {
        inputTokens: 70,
        outputTokens: 25
      })

      const job = flow.chapterJobs.startGenerate({ chapterId: chapter1.id })
      expect(job).toMatchObject({ type: 'generation', status: 'queued' })
      const done = await flow.waitForJob(job.id)
      expect(done.status).toBe('done')
      expect(done.error).toBeUndefined()

      const draft = flow.chapterService.get(chapter1.id)
      expect(draft.chapter.status).toBe('drafting')
      expect(draft.revision).toMatchObject({
        status: 'draft',
        source: 'ai',
        model: FAKE_MODEL,
        analysisStatus: 'ready',
        analysisError: null
      })
      const revisionId = draft.revision!.id

      // --- Analysis persisted candidates and ran L0, but wrote no Canon ----
      const analysis = flow.consistency.getAnalysis(chapter1.id)
      expect(analysis).not.toBeNull()
      expect(analysis).toMatchObject({
        chapterId: chapter1.id,
        revisionId,
        status: 'ready',
        candidates: { total: 6, pending: 6, accepted: 0, rejected: 0 },
        issues: [],
        chapterTime: { label: '雨夜', startTick: 10, endTick: 12 }
      })
      expect(analysis!.extractionRunId).not.toBeNull()
      expect(flow.rowCount('extraction_runs')).toBe(1)
      // L0 ran for this revision even though it found no issue.
      expect(flow.rowCount('review_runs')).toBe(1)
      expect(flow.rowCount('review_issues')).toBe(0)

      // Candidate views are newest first; one analysis batch shares a
      // timestamp, so the extraction order is reversed.
      const pendingCandidates = flow.consistency.listCandidates(chapter1.id, revisionId)
      expect(pendingCandidates.map((row) => [row.kind, row.confidence, row.status])).toEqual([
        ['foreshadow', 0.9, 'pending'],
        ['knowledge', 0.9, 'pending'],
        ['event', 0.9, 'pending'],
        ['fact', 0.9, 'pending'],
        ['fact', 0.5, 'pending'],
        ['fact', 0.95, 'pending']
      ])

      // Nothing entered the ledger or the state slice before Canon commit.
      expect(flow.ledgerVersion()).toBe(0)
      for (const table of [
        'facts',
        'fact_reveals',
        'events',
        'knowledge',
        'foreshadows',
        'foreshadow_links'
      ] as const) {
        expect(flow.rowCount(table)).toBe(0)
      }
      const pendingSlice = flow.consistency.stateSlice(chapter2.order, null)
      expect(pendingSlice).toMatchObject({
        worldFacts: [],
        claims: [],
        knowledge: [],
        foreshadows: []
      })

      // The staged draft/candidates never leak into chapter 2's context.
      const pendingPreview = flow.chapterService.previewContext(chapter2.id)
      const pendingSectionIds = pendingPreview.sections.map((section) => section.id)
      expect(pendingSectionIds).toContain('chapter-plan')
      for (const sectionId of ['world-state', 'claims', 'knowledge', 'foreshadows']) {
        expect(pendingSectionIds).not.toContain(sectionId)
      }
      const pendingPreviewText = JSON.stringify(pendingPreview)
      expect(pendingPreviewText).not.toContain(ABILITY_QUOTE)
      expect(pendingPreviewText).not.toContain(OWN_QUOTE)
      expect(pendingPreviewText).not.toContain('青铜钥匙的秘密')

      // --- Commit applies only the high-confidence candidates --------------
      const committed = flow.chapterService.commit({ chapterId: chapter1.id, revisionId })
      expect(committed.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: revisionId,
        storyTimeLabel: '雨夜',
        storyTimeStartTick: 10,
        storyTimeEndTick: 12,
        verifiedLedgerVersion: 1
      })
      expect(committed.revision).toMatchObject({ id: revisionId, status: 'canon' })
      expect(flow.ledgerVersion()).toBe(1)
      expect(flow.chapterAuditActions(chapter1.id)).toEqual(['approve'])

      // Two facts (ability + claim), each with its reveal; one event,
      // knowledge row, open foreshadow, and plant link.
      expect(flow.rowCount('facts')).toBe(2)
      expect(flow.factRevealOrders()).toEqual([1, 1])
      expect(flow.rowCount('events')).toBe(1)
      expect(flow.rowCount('knowledge')).toBe(1)
      expect(flow.rowCount('foreshadows')).toBe(1)
      expect(flow.rowCount('foreshadow_links')).toBe(1)
      expect(flow.foreshadowLinkKinds()).toEqual(['plant'])

      const committedCandidates = flow.consistency.listCandidates(chapter1.id, revisionId)
      expect(committedCandidates.map((row) => [row.kind, row.confidence, row.status])).toEqual([
        ['foreshadow', 0.9, 'accepted'],
        ['knowledge', 0.9, 'accepted'],
        ['event', 0.9, 'accepted'],
        ['fact', 0.9, 'accepted'],
        ['fact', 0.5, 'pending'],
        ['fact', 0.95, 'accepted']
      ])
      expect(committedCandidates[4]!.status).toBe('pending')
      expect(flow.consistency.getAnalysis(chapter1.id)).toMatchObject({
        status: 'ready',
        candidates: { total: 6, pending: 1, accepted: 5, rejected: 0 }
      })

      // --- Chapter 2 sees only the committed state slice -------------------
      const slice = flow.consistency.stateSlice(chapter2.order, null)
      expect(slice.worldFacts).toHaveLength(1)
      expect(slice.worldFacts[0]).toMatchObject({
        subjectId: flow.ids.hero,
        predicate: 'has_ability',
        value: '听见影子低语',
        truthStatus: 'true',
        narrativeMode: 'reality',
        confidence: 0.95
      })
      expect(slice.claims).toHaveLength(1)
      expect(slice.claims[0]).toMatchObject({
        subjectId: flow.ids.city,
        predicate: 'status',
        value: '早已灭亡',
        truthStatus: 'claim'
      })
      expect(slice.knowledge).toHaveLength(1)
      expect(slice.knowledge[0]).toMatchObject({
        characterId: flow.ids.hero,
        status: 'knows',
        learnedInOrder: 1
      })
      expect(slice.foreshadows).toHaveLength(1)
      expect(slice.foreshadows[0]).toMatchObject({
        title: '青铜钥匙的秘密',
        status: 'open',
        plantedInOrder: 1,
        dueByOrder: 2
      })
      // The low-confidence ownership fact never enters the slice.
      expect(slice.worldFacts.some((fact) => fact.predicate === 'owns')).toBe(false)

      const preview = flow.chapterService.previewContext(chapter2.id)
      const section = (id: string) => preview.sections.find((candidate) => candidate.id === id)
      const worldState = section('world-state')
      expect(worldState).toBeDefined()
      expect(worldState!.content).toContain('林昼 拥有能力：听见影子低语')
      expect(worldState!.content).toContain('真实·现实')
      expect(worldState!.content).not.toContain(OWN_QUOTE)
      expect(worldState!.content).not.toContain('持有')
      expect(section('claims')!.label).toBe('声称与信念')
      expect(section('claims')!.content).toContain('无光之城 身份/状态：早已灭亡')
      expect(section('claims')!.content).toContain('以下内容来自叙事中的声称、信念或未知信息')
      expect(section('knowledge')!.content).toContain(
        '林昼 知道：无光之城（第1章习得；故事时间 10）'
      )
      expect(section('foreshadows')!.content).toContain('青铜钥匙的秘密')
      expect(section('foreshadows')!.content).toContain('埋设：第1章')
      expect(section('foreshadows')!.content).toContain('应在第2章前回收')

      // --- Usage: project-attributed generation and extraction -------------
      expect(flow.provider.calls).toHaveLength(2)
      expect(flow.provider.calls[0]!.prompt).toContain('## 本章计划')
      expect(flow.provider.calls[1]!.prompt).toContain(ABILITY_QUOTE)

      const usageRows = flow.usageRows()
      expect(usageRows).toHaveLength(2)
      expect(usageRows.every((row) => row.projectId === flow.projectId)).toBe(true)
      expect(usageRows).toContainEqual(
        expect.objectContaining({
          projectId: flow.projectId,
          feature: 'generation',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 120,
          outputTokens: 80
        })
      )
      expect(usageRows).toContainEqual(
        expect.objectContaining({
          projectId: flow.projectId,
          feature: 'extraction',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 70,
          outputTokens: 25
        })
      )
    } finally {
      flow.dispose()
    }
  })

  it('blocks Canon commit on an L0 hard conflict and leaves canon, ledger, and facts unchanged', async () => {
    const flow = createM3Flow()
    try {
      const chapter1 = flow.chapterService.list()[0]!

      flow.provider.enqueue(
        { content: BLOCKER_DRAFT_CONTENT, summary: BLOCKER_DRAFT_SUMMARY },
        { inputTokens: 90, outputTokens: 60 }
      )
      flow.provider.enqueue(blockerExtraction(flow.ids), {
        inputTokens: 50,
        outputTokens: 20
      })

      const job = flow.chapterJobs.startGenerate({ chapterId: chapter1.id })
      const done = await flow.waitForJob(job.id)
      expect(done.status).toBe('done')

      const draft = flow.chapterService.get(chapter1.id)
      expect(draft.revision).toMatchObject({ status: 'draft', analysisStatus: 'ready' })
      const revisionId = draft.revision!.id

      const analysis = flow.consistency.getAnalysis(chapter1.id)
      expect(analysis).toMatchObject({
        status: 'ready',
        candidates: { total: 1, pending: 1, accepted: 0, rejected: 0 }
      })
      expect(analysis!.issues).toHaveLength(1)
      expect(analysis!.issues[0]).toMatchObject({
        severity: 'blocker',
        category: 'consistency',
        title: '使用了未掌握的能力',
        dedupKey: `l0:ability:${flow.ids.hero}`,
        targetType: 'fact'
      })
      expect(flow.rowCount('review_issues')).toBe(1)

      // The rejected commit must not materialize the pending candidate or bump
      // any canon/ledger row.
      expect(flow.ledgerVersion()).toBe(0)
      for (const table of [
        'facts',
        'fact_reveals',
        'events',
        'knowledge',
        'foreshadows',
        'foreshadow_links'
      ] as const) {
        expect(flow.rowCount(table)).toBe(0)
      }

      const error = (() => {
        try {
          flow.chapterService.commit({ chapterId: chapter1.id, revisionId })
        } catch (caught) {
          return caught
        }
        return null
      })()
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('INVALID_INPUT')
      expect((error as AppError).message).toBe('本章存在未解决的硬冲突')

      const after = flow.chapterService.get(chapter1.id)
      expect(after.chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: null,
        storyTimeLabel: null,
        storyTimeStartTick: null,
        storyTimeEndTick: null
      })
      expect(after.revision).toMatchObject({ id: revisionId, status: 'draft' })
      expect(flow.ledgerVersion()).toBe(0)
      for (const table of [
        'facts',
        'fact_reveals',
        'events',
        'knowledge',
        'foreshadows',
        'foreshadow_links'
      ] as const) {
        expect(flow.rowCount(table)).toBe(0)
      }
      expect(flow.chapterAuditActions(chapter1.id)).toEqual([])
      expect(
        flow.consistency
          .listCandidates(chapter1.id, revisionId)
          .map((row) => [row.kind, row.confidence, row.status])
      ).toEqual([['fact', 0.95, 'pending']])
      expect(flow.rowCount('review_issues')).toBe(1)
      expect(flow.reviewIssueStatuses()).toEqual(['open'])
    } finally {
      flow.dispose()
    }
  })
})
