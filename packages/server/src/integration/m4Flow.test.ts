import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  type BlueprintDraft,
  type CandidateView,
  type ChapterExtraction,
  type JobRecord,
  type L1IssuePayload
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { FakeAiProvider } from '../ai/providers/fake'
import { UsageRepository, type UsageRow } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { JobRunner } from '../jobs/jobRunner'
import { ProjectRegistry } from '../projects/registry'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { FactOverrideRepository } from '../repositories/factOverrideRepository'
import { ChapterAnalysisJobService } from '../services/chapterAnalysisJobService'
import { ChapterAnalysisService } from '../services/chapterAnalysisService'
import { ChapterContextService } from '../services/chapterContext'
import { ChapterJobService } from '../services/chapterJobService'
import { ChapterReviewJobService } from '../services/chapterReviewJobService'
import { ChapterReviewService } from '../services/chapterReviewService'
import { ChapterService } from '../services/chapterService'
import { ExtractionService } from '../services/extractionService'

const FAKE_MODEL = 'fake-model'
const FAKE_PROVIDER_ID = 'fake-provider'

const DRAFT_SUMMARY = '第一章摘要：林昼在雨夜听见影子低语。'
const BLOCKER_DRAFT_SUMMARY = '第一章摘要：林昼仓促迎敌。'

// Every quoted line is copied verbatim into the generated draft, because the
// extraction and L1 review services drop any item whose quote is not verbatim.
const ABILITY_QUOTE = '林昼在钟楼下听见影子低语。'
const OWN_QUOTE = '他握紧青铜钥匙，却始终没有告诉任何人。'
const RELATION_QUOTE = '影子说它曾是林昼的守夜人。'
const BLOCKER_QUOTE = '林昼抬手唤起火焰，逼退了雨幕。'
const REANALYSIS_OWN_QUOTE = '他把青铜钥匙藏进袖中，没有告诉任何人。'
const FILLER = '雨落在无光之城的城墙上，少年听见影子低语。'

const DRAFT_CONTENT = [
  ABILITY_QUOTE,
  RELATION_QUOTE,
  OWN_QUOTE,
  FILLER.repeat(140)
].join('\n\n')
const BLOCKER_DRAFT_CONTENT = [BLOCKER_QUOTE, FILLER.repeat(140)].join('\n\n')

const L1_HIGH_ISSUE: L1IssuePayload = {
  severity: 'high',
  category: 'pacing',
  title: '开篇节奏偏慢',
  description: '前两段环境描写信息密度偏低。',
  suggestion: '压缩环境描写，尽快进入影子开口的冲突。',
  anchorQuote: ABILITY_QUOTE,
  confidence: 0.82
}

const L1_MEDIUM_ISSUE: L1IssuePayload = {
  severity: 'medium',
  category: 'style',
  title: '环境意象重复',
  description: '雨声意象连续出现多次。',
  suggestion: '保留一次雨声描写即可。',
  anchorQuote: RELATION_QUOTE,
  confidence: 0.7
}

const BLOCKER_L1_ISSUE: L1IssuePayload = {
  severity: 'high',
  category: 'prose',
  title: '战斗描写突兀',
  description: '能力出现缺少铺垫。',
  suggestion: '补充能力来源或改成未遂动作。',
  anchorQuote: BLOCKER_QUOTE,
  confidence: 0.8
}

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

interface M4EntityIds {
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

interface CandidateDecisionRow {
  status: string
  resolvedAt: string | null
  extractionRunId: string
}

interface ReviewIssueRow {
  id: string
  runId: string
  layer: string
  severity: string
  category: string
  title: string
  status: string
  dedupKey: string
  resolutionReason: string | null
  anchorQuote: string | null
}

interface FactRow {
  predicate: string
  confidence: number
  subjectId: string
  objectId: string | null
  sourceQuote: string | null
}

interface FactRevealRow {
  sortOrder: number
  truthStatus: string
  narrativeMode: string
}

/**
 * Real file-backed M4 stack: temp workspace, library DB (v3), project DB (v8),
 * the approved 2-chapter blueprint, chapter/analysis/review services, a
 * persisted job runner, and a fake AI provider behind the real `resolveAi`
 * injection point. Nothing reaches the network.
 */
interface M4Flow {
  projectId: string
  chapterService: ChapterService
  chapterJobs: ChapterJobService
  analysisJobs: ChapterAnalysisJobService
  reviewService: ChapterReviewService
  reviewJobs: ChapterReviewJobService
  chapters: ChapterRepository
  consistency: ConsistencyRepository
  provider: FakeAiProvider
  /** Ids of the four approved blueprint entities, keyed by role. */
  ids: M4EntityIds
  /** All usage ledger rows (generation + extraction + review). */
  usageRows(): UsageRow[]
  /** `project.ledger_version`, bumped only by an atomic Canon commit. */
  ledgerVersion(): number
  /** Direct row count for a project table. */
  rowCount(table: CountableTable): number
  /** Raw candidate row for one id, including its carried decision timestamp. */
  candidateRow(id: string): CandidateDecisionRow | undefined
  /** Persisted L0/L1 issues for one chapter revision, insertion order. */
  reviewIssues(chapterId: string, revisionId: string): ReviewIssueRow[]
  /** Committed facts in insertion order. */
  facts(): FactRow[]
  /** Committed fact reveals in insertion order. */
  factReveals(): FactRevealRow[]
  /** `audit_log.action` rows recorded for one chapter. */
  chapterAuditActions(chapterId: string): string[]
  /** `schema_migrations` max version of the project database. */
  projectSchemaVersion(): number
  /** `schema_migrations` max version of the library database. */
  librarySchemaVersion(): number
  /** Bounded poll until the persisted job reaches a terminal state. */
  waitForJob(jobId: string): Promise<JobRecord>
  dispose(): void
}

/** Three facts: one auto-accepted high confidence and two low-confidence. */
function successExtraction(ids: M4EntityIds): ChapterExtraction {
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
        subjectId: ids.hero,
        predicate: 'relation',
        objectId: ids.shadow,
        value: null,
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: RELATION_QUOTE,
        confidence: 0.5
      }
    ],
    events: [],
    knowledge: [],
    foreshadows: [],
    chapterTime: { label: '雨夜', startTick: 10, endTick: 12 }
  }
}

/**
 * Same semantic extraction as `successExtraction`, re-analyzed after an edit:
 * the `owns` fact quotes a new verbatim line and reports lower confidence.
 * Its fingerprint is unchanged, so the author's acceptance must carry forward.
 */
function reanalyzedExtraction(ids: M4EntityIds): ChapterExtraction {
  const base = successExtraction(ids)
  return {
    ...base,
    facts: base.facts.map((fact) =>
      fact.predicate === 'owns'
        ? { ...fact, quote: REANALYSIS_OWN_QUOTE, confidence: 0.3 }
        : fact
    )
  }
}

/**
 * Extraction whose only fact is a precisely timed ability use that was never
 * acquired. The known use time is what makes this a hard block (R14).
 */
function blockerExtraction(ids: M4EntityIds): ChapterExtraction {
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

/** L1 dedup key: chapter id + category + normalized anchor quote or title. */
function l1Key(chapterId: string, category: string, basis: string): string {
  return `l1:${chapterId}:${category}:${basis.trim().replace(/\s+/g, ' ').toLowerCase()}`
}

/** Narrows a candidate to a fact and returns its predicate. */
function factPredicate(candidate: CandidateView): string {
  if (candidate.payload.kind !== 'fact') {
    throw new Error(`候选 ${candidate.id} 不是事实`)
  }
  return candidate.payload.data.predicate
}

function schemaVersion(db: SqliteDatabase): number {
  return (
    db
      .prepare<[], { version: number | null }>('SELECT MAX(version) AS version FROM schema_migrations')
      .get()?.version ?? 0
  )
}

function createM4Flow(): M4Flow {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m4-flow-'))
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
      title: 'M4 审阅流程',
      permissionMode: 'director',
      reviewPreset: 'standard'
    })
    registry.open(project.id)
    const active = registry.getActive()
    if (active === null) {
      throw new Error('M4 流程夹具：项目未打开')
    }
    const db = active.db

    // The approved 2-chapter blueprint is the whole plan; `ChapterService.list`
    // materializes it. The fixture never materializes chapters itself and never
    // calls AI for the blueprint.
    const blueprint = new BlueprintRepository(db)
    const saved = blueprint.saveDraft(APPROVED_BLUEPRINT)
    for (const anchor of saved.anchors) {
      if (anchor.hardness === 'must') {
        blueprint.approveAnchor(anchor.id)
      }
    }
    const approved = blueprint.approve()
    if (!approved.approved) {
      throw new Error('M4 流程夹具：蓝图未批准')
    }
    const entityId = (name: string): string => {
      const entity = approved.entities.find((candidate) => candidate.name === name)
      if (entity === undefined) {
        throw new Error(`M4 流程夹具：缺少实体 ${name}`)
      }
      return entity.id
    }
    const ids: M4EntityIds = {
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

    // The sole fake: queued draft/extraction/review responses served behind the
    // same `resolveAi` injection point production uses.
    const provider = new FakeAiProvider()
    const resolveAi = async (): Promise<{
      provider: FakeAiProvider
      model: string
      providerId: string
    }> => ({
      provider,
      model: FAKE_MODEL,
      providerId: FAKE_PROVIDER_ID
    })

    const chapterJobs = new ChapterJobService({
      projectId: active.summary.id,
      chapters: chapterService,
      analysis,
      jobs: runner,
      usage,
      resolveAi
    })
    const analysisJobs = new ChapterAnalysisJobService({
      projectId: active.summary.id,
      analysis,
      chapters: chapterService,
      jobs: runner,
      usage,
      resolveAi
    })
    const reviewService = new ChapterReviewService({
      projectId: active.summary.id,
      chapters,
      blueprints: blueprint,
      consistency,
      usage
    })
    const reviewJobs = new ChapterReviewJobService({
      projectId: active.summary.id,
      review: reviewService,
      chapters: chapterService,
      jobs: runner,
      usage,
      resolveAi
    })

    const rowCount = (table: CountableTable): number =>
      db.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count ?? 0

    return {
      projectId: active.summary.id,
      chapterService,
      chapterJobs,
      analysisJobs,
      reviewService,
      reviewJobs,
      chapters,
      consistency,
      provider,
      ids,
      usageRows: () => usage.list(),
      ledgerVersion: () =>
        db
          .prepare<[], { ledger_version: number }>('SELECT ledger_version FROM project LIMIT 1')
          .get()?.ledger_version ?? -1,
      rowCount,
      candidateRow: (id) =>
        db
          .prepare<[string], CandidateDecisionRow>(
            `SELECT status, resolved_at AS resolvedAt,
                    extraction_run_id AS extractionRunId
             FROM fact_candidates WHERE id = ?`
          )
          .get(id),
      reviewIssues: (chapterId, revisionId) =>
        db
          .prepare<[string, string], ReviewIssueRow>(
            `SELECT review_issues.id AS id, review_issues.run_id AS runId,
                    review_runs.layer AS layer, review_issues.severity AS severity,
                    review_issues.category AS category, review_issues.title AS title,
                    review_issues.status AS status, review_issues.dedup_key AS dedupKey,
                    review_issues.resolution_reason AS resolutionReason,
                    review_issues.anchor_quote AS anchorQuote
             FROM review_issues
             INNER JOIN review_runs ON review_runs.id = review_issues.run_id
             WHERE review_runs.target_id = ? AND review_runs.revision_id = ?
             ORDER BY review_issues.rowid`
          )
          .all(chapterId, revisionId),
      facts: () =>
        db
          .prepare<[], FactRow>(
            `SELECT predicate, confidence, subject_id AS subjectId,
                    object_id AS objectId, source_quote AS sourceQuote
             FROM facts ORDER BY rowid`
          )
          .all(),
      factReveals: () =>
        db
          .prepare<[], FactRevealRow>(
            `SELECT "order" AS sortOrder, truth_status AS truthStatus,
                    narrative_mode AS narrativeMode
             FROM fact_reveals ORDER BY rowid`
          )
          .all(),
      chapterAuditActions: (chapterId) =>
        db
          .prepare<[string], { action: string }>(
            `SELECT action FROM audit_log
             WHERE entity_type = 'chapter' AND entity_id = ?
             ORDER BY created_at, rowid`
          )
          .all(chapterId)
          .map((row) => row.action),
      projectSchemaVersion: () => schemaVersion(db),
      librarySchemaVersion: () => schemaVersion(library),
      waitForJob: (jobId) => waitForJob(runner, jobId),
      dispose
    }
  } catch (error) {
    dispose()
    throw error
  }
}

describe('M4 review end-to-end flow with a fake provider', () => {
  it('carries the approved handoff, knowledge, exact ending and corrected summary into the next request', async () => {
    const flow = createM4Flow()
    try {
      const [first, second] = flow.chapterService.list()
      const chapterId = first!.id
      const content = '林昼把青铜钥匙交给影。\n林昼知道钥匙在影手里。'
      const summary = '影接过钥匙，柜门仍然锁着。'
      const batch = successExtraction(flow.ids)
      batch.facts = [{
        ...batch.facts.find((row) => row.predicate === 'owns')!,
        subjectId: 'E2', objectId: 'E4', quote: 'L1', confidence: 1
      }]
      batch.knowledge = [{
        characterId: 'E1', targetType: 'entity', targetId: 'E4',
        propositionText: '钥匙在影手里', learnedAtTick: 11, status: 'knows',
        quote: 'L2', confidence: 0.98
      }]
      flow.provider.enqueue({ content, summary: '林昼保管钥匙。' })
      flow.provider.enqueue(batch)
      const job = flow.chapterJobs.startGenerate({ chapterId })
      expect((await flow.waitForJob(job.id)).status).toBe('done')
      const revisionId = flow.chapters.get(chapterId).revision!.id
      const rows = flow.chapterService.listCandidates(chapterId, revisionId)
      expect(rows).toHaveLength(2)
      for (const row of rows) flow.chapterService.acceptCandidate(row.id)
      flow.chapterService.updateSummary({
        chapterId, revisionId, expectedContent: content, expectedSummary: '林昼保管钥匙。', summary
      })
      flow.chapterService.commit({ chapterId, revisionId })
      const nextId = second!.id
      const preview = flow.chapterService.previewContext(nextId)
      const text = preview.sections.filter((section) => section.included).map((row) => row.content).join('\n')
      expect(text).toContain(content)
      expect(text).toContain(summary)
      expect(text).not.toContain('林昼保管钥匙。')
      expect(text).toMatch(/影.*持有.*青铜钥匙/)
      expect(preview.sections.find((section) => section.id === 'knowledge')?.content).toContain('钥匙在影手里')
      flow.provider.enqueue({ content: '影打开柜门。', summary: '柜门已开。' })
      flow.provider.enqueue({ ...batch, facts: [], knowledge: [], chapterTime: { label: '次日', startTick: 14, endTick: 16 } })
      const next = flow.chapterJobs.startGenerate({ chapterId: nextId })
      expect((await flow.waitForJob(next.id)).status).toBe('done')
      expect(flow.provider.calls).toHaveLength(4)
      expect(flow.provider.calls[2]?.prompt).toContain(summary)
      expect(flow.provider.calls[2]?.prompt).toContain('钥匙在影手里')
    } finally {
      flow.dispose()
    }
  })

  it.each([false, true])('requires approval for indexed evidence even above the confidence threshold (%s)', async (accept) => {
    const flow = createM4Flow()
    try {
      const chapterId = flow.chapterService.list()[0]!.id
      const batch = successExtraction(flow.ids)
      batch.facts = batch.facts.filter((fact) => fact.predicate === 'has_ability')
      batch.facts[0]!.quote = 'L1'
      flow.provider.enqueue({ content: ABILITY_QUOTE, summary: DRAFT_SUMMARY })
      flow.provider.enqueue(batch)
      const job = flow.chapterJobs.startGenerate({ chapterId })
      expect((await flow.waitForJob(job.id)).status).toBe('done')
      const revisionId = flow.chapters.get(chapterId).revision!.id
      const row = flow.chapterService.listCandidates(chapterId, revisionId)[0]!
      expect(row).toMatchObject({ indexed: true, sourceQuote: ABILITY_QUOTE, status: 'pending' })
      if (accept) flow.chapterService.acceptCandidate(row.id)
      flow.chapterService.commit({ chapterId, revisionId })
      expect(flow.facts().some((fact) => fact.predicate === 'has_ability')).toBe(accept)
      expect(flow.consistency.getAnalysis(chapterId)?.quality?.applied).toBe(accept ? 1 : 0)
    } finally {
      flow.dispose()
    }
  })

  it.each([false, true])('only applies a high-confidence holder after author acceptance (%s)', async (accept) => {
    const flow = createM4Flow()
    try {
      const chapterId = flow.chapterService.list()[0]!.id
      const batch = successExtraction(flow.ids)
      const holding = batch.facts.find((fact) => fact.predicate === 'owns')!
      holding.confidence = 1
      flow.provider.enqueue({ content: DRAFT_CONTENT, summary: DRAFT_SUMMARY })
      flow.provider.enqueue(batch)
      const job = flow.chapterJobs.startGenerate({ chapterId })
      expect((await flow.waitForJob(job.id)).status).toBe('done')
      const revisionId = flow.chapters.get(chapterId).revision!.id
      const view = flow.reviewService.getView(chapterId)
      const row = view.candidates.find((item) => factPredicate(item) === 'owns')!
      expect(row.status).toBe('pending')
      expect(view.entityNames?.[flow.ids.hero]).toBeTruthy()
      if (accept) flow.chapterService.acceptCandidate(row.id)
      flow.chapterService.commit({ chapterId, revisionId })
      expect(flow.facts().some((fact) => fact.predicate === 'owns')).toBe(accept)
      expect(flow.consistency.getAnalysis(chapterId)?.quality).toMatchObject({
        extracted: 3, applied: accept ? 2 : 1
      })
    } finally {
      flow.dispose()
    }
  })

  it('runs L1 review, suppresses dismissed findings, resolves candidates, and keeps the stored context', async () => {
    const flow = createM4Flow()
    try {
      // --- Real databases and approved 2-chapter blueprint -----------------
      expect(flow.librarySchemaVersion()).toBe(7)
      expect(flow.projectSchemaVersion()).toBe(9)

      const chapters = flow.chapterService.list()
      expect(chapters).toHaveLength(2)
      const chapter1 = chapters[0]!
      const chapter2 = chapters[1]!
      expect(chapter1.order).toBe(1)
      expect(chapter2.order).toBe(2)

      // The generation job re-derives this exact preview; capture it first so
      // the stored snapshot can be compared with what the prompt was built from.
      const preview = flow.chapterService.previewContext(chapter1.id)
      expect(preview.sections.map((section) => section.id)).toEqual(
        expect.arrayContaining(['story', 'chapter-plan', 'anchors'])
      )
      expect(preview.totalEstimatedTokens).toBeGreaterThan(0)
      expect(preview.budgetTokens).toBe(12000)
      expect(preview.droppedFor).toEqual([])

      // --- Generate through the real job path, analysis runs in-job --------
      flow.provider.enqueue(
        { content: DRAFT_CONTENT, summary: DRAFT_SUMMARY },
        { inputTokens: 120, outputTokens: 80 }
      )
      flow.provider.enqueue(successExtraction(flow.ids), {
        inputTokens: 70,
        outputTokens: 25
      })

      const generationJob = flow.chapterJobs.startGenerate({ chapterId: chapter1.id })
      expect(generationJob).toMatchObject({ type: 'generation', status: 'queued' })
      const generated = await flow.waitForJob(generationJob.id)
      expect(generated.status).toBe('done')
      expect(generated.error).toBeUndefined()

      const draft = flow.chapterService.get(chapter1.id)
      expect(draft.chapter.status).toBe('drafting')
      expect(draft.revision).toMatchObject({
        status: 'draft',
        source: 'ai',
        model: FAKE_MODEL,
        promptVersionId: 'chapter.generate.v2',
        analysisStatus: 'ready',
        analysisError: null
      })
      const revisionId = draft.revision!.id

      expect(flow.consistency.getAnalysis(chapter1.id)).toMatchObject({
        chapterId: chapter1.id,
        revisionId,
        status: 'ready',
        candidates: { total: 3, pending: 3, accepted: 0, rejected: 0 },
        issues: [],
        chapterTime: { label: '雨夜', startTick: 10, endTick: 12 }
      })
      expect(flow.rowCount('extraction_runs')).toBe(1)
      // One completed L0 run; no L1 run yet.
      expect(flow.rowCount('review_runs')).toBe(1)
      expect(flow.rowCount('review_issues')).toBe(0)

      // --- Context fidelity: stored snapshot is served, not reconstructed --
      const storedContext = flow.chapters.getContext(chapter1.id, revisionId)
      expect(storedContext).not.toBeNull()
      expect(storedContext).toEqual(preview)

      const beforeReview = flow.reviewService.getView(chapter1.id)
      expect(beforeReview.revisionId).toBe(revisionId)
      expect(beforeReview.context).toEqual(storedContext)
      expect(beforeReview.context!.sections.map((section) => section.id)).toEqual(
        preview.sections.map((section) => section.id)
      )
      expect(beforeReview.context!.totalEstimatedTokens).toBe(preview.totalEstimatedTokens)
      expect(beforeReview.context!.budgetTokens).toBe(12000)
      expect(beforeReview.context!.droppedFor).toEqual([])
      expect(beforeReview.runs).toHaveLength(1)
      expect(beforeReview.runs[0]).toMatchObject({
        layer: 'L0',
        status: 'done',
        promptVersionId: null,
        inputTokens: 0,
        outputTokens: 0
      })

      // --- Two low-confidence candidates remain pending before resolution --
      const candidates = flow.chapterService.listCandidates(chapter1.id, revisionId)
      expect(candidates.map((candidate) => [factPredicate(candidate), candidate.confidence, candidate.status])).toEqual([
        ['relation', 0.5, 'pending'],
        ['owns', 0.5, 'pending'],
        ['has_ability', 0.95, 'pending']
      ])

      // --- L1 review job stores a done run and open advisory issues ---------
      flow.provider.enqueue(
        { issues: [L1_HIGH_ISSUE, L1_MEDIUM_ISSUE] },
        { inputTokens: 60, outputTokens: 20, cachedTokens: 5 }
      )
      const reviewJob = flow.reviewJobs.startReview({ chapterId: chapter1.id })
      expect(reviewJob).toMatchObject({ type: 'review', status: 'queued' })
      const reviewDone = await flow.waitForJob(reviewJob.id)
      expect(reviewDone.status).toBe('done')
      expect(reviewDone.error).toBeUndefined()
      const firstOutput = JSON.parse(reviewDone.outputJson!) as {
        chapterId: string
        revisionId: string
        runId: string
      }
      expect(firstOutput).toMatchObject({ chapterId: chapter1.id, revisionId })

      const afterFirstReview = flow.reviewService.getView(chapter1.id)
      const firstL1Runs = afterFirstReview.runs.filter((run) => run.layer === 'L1')
      expect(firstL1Runs).toHaveLength(1)
      expect(firstL1Runs[0]).toMatchObject({
        id: firstOutput.runId,
        status: 'done',
        model: FAKE_MODEL,
        promptVersionId: 'chapter.reviewL1.v2',
        inputTokens: 60,
        outputTokens: 20
      })
      expect(firstL1Runs[0]!.finishedAt).not.toBeNull()

      const openAfterFirst = afterFirstReview.issues.filter((issue) => issue.status === 'open')
      expect(openAfterFirst.map((issue) => [issue.layer, issue.severity, issue.category, issue.anchorQuote])).toEqual([
        ['L1', 'high', 'pacing', ABILITY_QUOTE],
        ['L1', 'medium', 'style', RELATION_QUOTE]
      ])
      expect(openAfterFirst[0]!.dedupKey).toBe(l1Key(chapter1.id, 'pacing', ABILITY_QUOTE))
      expect(openAfterFirst[1]!.dedupKey).toBe(l1Key(chapter1.id, 'style', RELATION_QUOTE))
      expect(afterFirstReview.context).toEqual(storedContext)
      expect(flow.provider.calls[2]!.prompt).toContain(DRAFT_CONTENT)
      expect(flow.provider.calls[2]!.system).toContain('章级')

      // --- Dismiss the medium issue; the author reason is persisted --------
      const mediumIssue = openAfterFirst.find((issue) => issue.category === 'style')!
      const afterDismiss = flow.reviewService.dismissIssue(mediumIssue.id, '接受现状')
      expect(afterDismiss.issues.find((issue) => issue.id === mediumIssue.id)).toMatchObject({
        status: 'dismissed',
        resolutionReason: '接受现状'
      })

      // --- Re-run with the same output: dismissed key is not re-created ----
      flow.provider.enqueue(
        { issues: [L1_HIGH_ISSUE, L1_MEDIUM_ISSUE] },
        { inputTokens: 40, outputTokens: 10 }
      )
      const secondReviewJob = flow.reviewJobs.startReview({ chapterId: chapter1.id })
      const secondReviewDone = await flow.waitForJob(secondReviewJob.id)
      expect(secondReviewDone.status).toBe('done')

      const afterSecondReview = flow.reviewService.getView(chapter1.id)
      const secondL1Runs = afterSecondReview.runs.filter((run) => run.layer === 'L1')
      expect(secondL1Runs).toHaveLength(2)
      expect(secondL1Runs.map((run) => [run.status, run.inputTokens, run.outputTokens, run.promptVersionId])).toEqual([
        ['done', 40, 10, 'chapter.reviewL1.v2'],
        ['done', 60, 20, 'chapter.reviewL1.v2']
      ])

      const mediumKey = l1Key(chapter1.id, 'style', RELATION_QUOTE)
      const mediumRows = flow
        .reviewIssues(chapter1.id, revisionId)
        .filter((issue) => issue.dedupKey === mediumKey)
      // No new open row for the author-dismissed key; the dismissed row stays.
      expect(mediumRows).toHaveLength(1)
      expect(mediumRows[0]).toMatchObject({ status: 'dismissed', resolutionReason: '接受现状' })
      expect(mediumRows.some((issue) => issue.status === 'open')).toBe(false)

      const highRows = flow
        .reviewIssues(chapter1.id, revisionId)
        .filter((issue) => issue.dedupKey === l1Key(chapter1.id, 'pacing', ABILITY_QUOTE))
      expect(highRows.map((issue) => [issue.status, issue.resolutionReason])).toEqual([
        ['dismissed', '已被新一轮章级审阅替换'],
        ['open', null]
      ])
      const openAfterSecond = afterSecondReview.issues.filter((issue) => issue.status === 'open')
      expect(openAfterSecond.map((issue) => [issue.layer, issue.severity, issue.category])).toEqual([
        ['L1', 'high', 'pacing']
      ])

      // --- Resolve candidates on the current draft -------------------------
      const pendingFacts = flow
        .chapterService.listCandidates(chapter1.id, revisionId)
        .filter((candidate) => candidate.kind === 'fact')
      const owns = pendingFacts.find((candidate) => factPredicate(candidate) === 'owns')!
      const relation = pendingFacts.find((candidate) => factPredicate(candidate) === 'relation')!
      expect(flow.chapterService.acceptCandidate(owns.id)).toMatchObject({
        id: owns.id,
        confidence: 0.5,
        status: 'accepted'
      })
      expect(flow.chapterService.rejectCandidate(relation.id)).toMatchObject({
        id: relation.id,
        confidence: 0.5,
        status: 'rejected'
      })

      // Draft resolution still writes no ledger row.
      expect(flow.ledgerVersion()).toBe(0)
      expect(flow.rowCount('facts')).toBe(0)
      expect(flow.rowCount('fact_reveals')).toBe(0)
      expect(flow.consistency.stateSlice(chapter2.order, null).worldFacts).toHaveLength(0)

      // --- Advisory L1 never blocks; accepted low confidence enters canon --
      const committed = flow.chapterService.commit({ chapterId: chapter1.id, revisionId })
      expect(committed.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: revisionId,
        verifiedLedgerVersion: 1
      })
      expect(committed.revision).toMatchObject({ id: revisionId, status: 'canon' })
      expect(committed.revision!.content).toBe(DRAFT_CONTENT)
      expect(flow.ledgerVersion()).toBe(1)
      expect(flow.chapterAuditActions(chapter1.id)).toEqual(['approve'])

      const facts = flow.facts()
      expect(facts.map((fact) => [fact.predicate, fact.confidence])).toEqual([
        ['has_ability', 0.95],
        ['owns', 0.5]
      ])
      expect(facts[1]).toMatchObject({
        subjectId: flow.ids.hero,
        objectId: flow.ids.key,
        sourceQuote: OWN_QUOTE
      })
      expect(facts.some((fact) => fact.predicate === 'relation')).toBe(false)
      expect(flow.factReveals().map((reveal) => [reveal.sortOrder, reveal.truthStatus])).toEqual([
        [1, 'true'],
        [1, 'true']
      ])

      const afterCommitCandidates = flow.chapterService.listCandidates(chapter1.id, revisionId)
      expect(
        afterCommitCandidates.map((candidate) => [
          factPredicate(candidate),
          candidate.confidence,
          candidate.status
        ])
      ).toEqual([
        ['relation', 0.5, 'rejected'],
        ['owns', 0.5, 'accepted'],
        ['has_ability', 0.95, 'accepted']
      ])
      expect(flow.consistency.getAnalysis(chapter1.id)).toMatchObject({
        status: 'ready',
        candidates: { total: 3, pending: 0, accepted: 2, rejected: 1 }
      })

      // L1 stayed advisory: the open high issue survives the commit, but it
      // never became a ledger row, and the canon body is untouched.
      const afterCommitView = flow.reviewService.getView(chapter1.id)
      expect(afterCommitView.issues.filter((issue) => issue.layer === 'L1' && issue.status === 'open')).toHaveLength(1)
      expect(afterCommitView.context).toEqual(storedContext)
      expect(flow.rowCount('review_runs')).toBe(3)
      expect(flow.rowCount('review_issues')).toBe(3)
      expect(flow.rowCount('facts')).toBe(2)
      expect(flow.rowCount('fact_reveals')).toBe(2)

      // --- Usage: review_l1 tokens are project-attributed and summed -------
      const usageRows = flow.usageRows()
      expect(usageRows).toHaveLength(4)
      expect(usageRows.every((row) => row.projectId === flow.projectId)).toBe(true)
      expect(usageRows.filter((row) => row.feature === 'review_l1')).toHaveLength(2)
      expect(usageRows).toContainEqual(
        expect.objectContaining({
          feature: 'generation',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 120,
          outputTokens: 80
        })
      )
      expect(usageRows).toContainEqual(
        expect.objectContaining({
          feature: 'extraction',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 70,
          outputTokens: 25
        })
      )
      expect(usageRows).toContainEqual(
        expect.objectContaining({
          feature: 'review_l1',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 60,
          outputTokens: 20,
          cachedTokens: 5
        })
      )
      expect(usageRows).toContainEqual(
        expect.objectContaining({
          feature: 'review_l1',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 40,
          outputTokens: 10,
          cachedTokens: 0
        })
      )
      expect(afterCommitView.usage).toEqual({
        inputTokens: 290,
        outputTokens: 135,
        cachedTokens: 5,
        costEstimate: 0,
        byFeature: [
          { feature: 'generation', inputTokens: 120, outputTokens: 80, costEstimate: 0, unpricedCalls: 1 },
          { feature: 'extraction', inputTokens: 70, outputTokens: 25, costEstimate: 0, unpricedCalls: 1 },
          { feature: 'review_l1', inputTokens: 100, outputTokens: 30, costEstimate: 0, unpricedCalls: 2 }
        ]
      })
    } finally {
      flow.dispose()
    }
  })

  it('carries an accepted candidate across edit and re-analysis, then applies it at commit', async () => {
    const flow = createM4Flow()
    try {
      const chapter1 = flow.chapterService.list()[0]!
      flow.provider.enqueue(
        { content: DRAFT_CONTENT, summary: DRAFT_SUMMARY },
        { inputTokens: 30, outputTokens: 20 }
      )
      flow.provider.enqueue(successExtraction(flow.ids), {
        inputTokens: 20,
        outputTokens: 10
      })
      const generationJob = flow.chapterJobs.startGenerate({ chapterId: chapter1.id })
      expect((await flow.waitForJob(generationJob.id)).status).toBe('done')

      const revisionId = flow.chapterService.get(chapter1.id).revision!.id
      const owned = flow
        .chapterService.listCandidates(chapter1.id, revisionId)
        .find((candidate) => candidate.kind === 'fact' && factPredicate(candidate) === 'owns')!
      expect(flow.chapterService.acceptCandidate(owned.id).status).toBe('accepted')
      const acceptedRow = flow.candidateRow(owned.id)!
      const acceptedResolvedAt = acceptedRow.resolvedAt
      expect(acceptedResolvedAt).not.toBeNull()

      // Edit the same draft revision; every quoted line stays verbatim so the
      // re-analysis yields the same semantic candidates.
      const editedContent = `${DRAFT_CONTENT}\n\n${REANALYSIS_OWN_QUOTE}`
      const edited = flow.chapterService.updateDraft({
        chapterId: chapter1.id,
        revisionId,
        content: editedContent
      })
      expect(edited.revision).toMatchObject({ id: revisionId, analysisStatus: 'stale' })

      flow.provider.enqueue({ ...reanalyzedExtraction(flow.ids), summary: '重新分析后的摘要。' }, {
        inputTokens: 22,
        outputTokens: 11
      })
      const analyzeJob = flow.analysisJobs.startAnalyze({
        chapterId: chapter1.id,
        revisionId
      })
      const analyzeDone = await flow.waitForJob(analyzeJob.id)
      expect(analyzeDone.status).toBe('done')
      expect(analyzeDone.error).toBeUndefined()

      expect(flow.consistency.getAnalysis(chapter1.id)).toMatchObject({
        revisionId,
        status: 'ready',
        candidates: { total: 3, pending: 2, accepted: 1, rejected: 0 }
      })

      // Only the latest completed run is listed; the re-analyzed `owns` row
      // inherits the author's acceptance and the original resolution time.
      const afterReanalysis = flow.chapterService.listCandidates(chapter1.id, revisionId)
      expect(
        afterReanalysis
          .filter((candidate) => candidate.kind === 'fact')
          .map((candidate) => [factPredicate(candidate), candidate.confidence, candidate.status])
      ).toEqual([
        ['relation', 0.5, 'pending'],
        ['owns', 0.3, 'accepted'],
        ['has_ability', 0.95, 'pending']
      ])
      const carriedOwn = afterReanalysis.find(
        (candidate) => candidate.kind === 'fact' && factPredicate(candidate) === 'owns'
      )!
      expect(flow.candidateRow(carriedOwn.id)).toMatchObject({
        status: 'accepted',
        resolvedAt: acceptedResolvedAt
      })
      expect(flow.candidateRow(carriedOwn.id)!.extractionRunId).not.toBe(
        acceptedRow.extractionRunId
      )
      // The superseded run's accepted row remains as history.
      expect(flow.candidateRow(owned.id)).toMatchObject({ status: 'accepted' })

      // Commit applies only the latest completed run; the carried acceptance
      // brings the low-confidence fact into Canon with the new quote.
      const committed = flow.chapterService.commit({ chapterId: chapter1.id, revisionId })
      expect(committed.chapter.status).toBe('canon')
      const facts = flow.facts()
      expect(facts.map((fact) => [fact.predicate, fact.confidence])).toEqual([
        ['has_ability', 0.95],
        ['owns', 0.3]
      ])
      expect(facts[1]).toMatchObject({
        subjectId: flow.ids.hero,
        objectId: flow.ids.key,
        sourceQuote: REANALYSIS_OWN_QUOTE
      })
      expect(flow.consistency.getAnalysis(chapter1.id)?.candidates).toEqual({
        total: 3,
        pending: 1,
        accepted: 2,
        rejected: 0
      })
    } finally {
      flow.dispose()
    }
  })

  it('keeps an L0 hard conflict blocking and writes no ledger rows for L1 issues', async () => {
    const flow = createM4Flow()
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

      const generationJob = flow.chapterJobs.startGenerate({ chapterId: chapter1.id })
      const generated = await flow.waitForJob(generationJob.id)
      expect(generated.status).toBe('done')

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
        title: '使用了未掌握的能力'
      })

      // An advisory L1 issue is also open; only the L0 blocker may block.
      flow.provider.enqueue({ issues: [BLOCKER_L1_ISSUE] }, { inputTokens: 30, outputTokens: 10 })
      const reviewJob = flow.reviewJobs.startReview({ chapterId: chapter1.id })
      const reviewDone = await flow.waitForJob(reviewJob.id)
      expect(reviewDone.status).toBe('done')
      const reviewView = flow.reviewService.getView(chapter1.id)
      expect(reviewView.issues.filter((issue) => issue.layer === 'L1' && issue.status === 'open')).toHaveLength(1)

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
      expect(flow.rowCount('facts')).toBe(0)
      expect(flow.rowCount('fact_reveals')).toBe(0)
      expect(flow.rowCount('events')).toBe(0)
      expect(flow.chapterAuditActions(chapter1.id)).toEqual([])
      expect(
        flow.reviewIssues(chapter1.id, revisionId).map((issue) => [
          issue.layer,
          issue.severity,
          issue.status
        ])
      ).toEqual([
        ['L0', 'blocker', 'open'],
        ['L1', 'high', 'open']
      ])

      const usageRows = flow.usageRows()
      expect(usageRows).toHaveLength(3)
      expect(usageRows.every((row) => row.projectId === flow.projectId)).toBe(true)
      expect(usageRows).toContainEqual(
        expect.objectContaining({ feature: 'review_l1', inputTokens: 30, outputTokens: 10 })
      )
    } finally {
      flow.dispose()
    }
  })
})
