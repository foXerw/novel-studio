import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  type BlueprintDraft,
  type ChapterContextPreview,
  type ChapterExtraction,
  type ChapterTime,
  type ChapterView,
  type ExtractedFact,
  type FactPredicate,
  type JobRecord
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { REPAIR_PROMPT_VERSION_ID } from '../ai/prompts'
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
import { ImpactRepository } from '../repositories/impactRepository'
import { ChapterAnalysisJobService } from '../services/chapterAnalysisJobService'
import { ChapterAnalysisService } from '../services/chapterAnalysisService'
import { ChapterContextService } from '../services/chapterContext'
import { ChapterFactsService } from '../services/chapterFactsService'
import { ChapterJobService } from '../services/chapterJobService'
import { ChapterReviewService } from '../services/chapterReviewService'
import { ChapterService } from '../services/chapterService'
import { ExtractionService } from '../services/extractionService'
import { factSemanticKey } from '../services/impactAnalysis'
import { ImpactRepairJobService } from '../services/impactRepairJobService'
import { ImpactService } from '../services/impactService'

const FAKE_MODEL = 'fake-model'
const FAKE_PROVIDER_ID = 'fake-provider'

const FILLER = '雨落在无光之城的城墙上，少年听见影子低语。'
const HERO_ABILITY_QUOTE = '林昼在钟楼下睁开双眼，看见影子的低语。'
const HERO_STATUS_QUOTE = '他握紧青铜钥匙，心底却异常警觉。'
const CH1_REVISION_QUOTE = '林昼不再依赖灵视，只凭敏锐的直觉保持警觉。'
const CH2_USE_QUOTE = '林昼凭着灵视看穿了城门后的迷雾。'
const CH2_REPAIR_QUOTE = '雨停了，林昼不再使用灵视，只凭双眼走进无光之城。'
const BLOCKER_QUOTE = '林昼抬手唤起灵火，逼退了雨幕。'
const FIRST_COMMIT_USE_QUOTE = '他凭着刚觉醒的灵视看穿了雨幕。'

const CH1_CONTENT = [HERO_ABILITY_QUOTE, HERO_STATUS_QUOTE, FILLER.repeat(60)].join('\n\n')
const CH1_REVISED_CONTENT = [CH1_REVISION_QUOTE, FILLER.repeat(60)].join('\n\n')
const CH2_CONTENT = [CH2_USE_QUOTE, FILLER.repeat(60)].join('\n\n')
const CH2_REPAIR_CONTENT = [CH2_REPAIR_QUOTE, FILLER.repeat(60)].join('\n\n')
const BLOCKER_CONTENT = [BLOCKER_QUOTE, FILLER.repeat(60)].join('\n\n')
const FIRST_COMMIT_CONTENT = [
  HERO_ABILITY_QUOTE,
  FIRST_COMMIT_USE_QUOTE,
  FILLER.repeat(60)
].join('\n\n')

const CH1_SUMMARY = '第一章摘要：林昼获得灵视，并因青铜钥匙而警觉。'
const CH2_SUMMARY = '第二章摘要：林昼凭借灵视看穿城门迷雾。'
const CH2_REPAIR_SUMMARY = '第二章摘要：林昼不再使用灵视，步行入城。'
const BLOCKER_SUMMARY = '第一章摘要：林昼在雨夜唤起灵火。'
const FIRST_SUMMARY = '第一章摘要：林昼觉醒灵视并看穿雨幕。'

const OWN_MISMATCH_FIX = '修订本章正文使其与事实修正一致后重新定稿，或进行新的修正。'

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
          beats: ['踏入城门', '影子开路'],
          children: []
        },
        {
          key: 'v1c3',
          level: 'chapter',
          title: '第三章 守光会',
          summary: '少年直面守光会的秘密。',
          beats: ['会面'],
          children: []
        }
      ]
    }
  ]
}

interface M5EntityIds {
  hero: string
  shadow: string
  city: string
  key: string
}

/**
 * Real file-backed M5 stack: temp workspace, library DB (v3), project DB (v8),
 * the approved 3-chapter blueprint, registry/repositories/services, a persisted
 * job runner, and a fake AI provider behind the real `resolveAi` injection
 * point. Nothing reaches the network.
 */
interface M5Flow {
  projectId: string
  library: SqliteDatabase
  db: SqliteDatabase
  chapterService: ChapterService
  chapterJobs: ChapterJobService
  analysisJobs: ChapterAnalysisJobService
  chapterFacts: ChapterFactsService
  impactService: ImpactService
  impactJobs: ImpactRepairJobService
  reviewService: ChapterReviewService
  chapters: ChapterRepository
  consistency: ConsistencyRepository
  impact: ImpactRepository
  factOverrides: FactOverrideRepository
  provider: FakeAiProvider
  ids: M5EntityIds
  chapterIds: string[]
  /** All usage ledger rows (generation + extraction + review + impact). */
  usageRows(): UsageRow[]
  /** `project.ledger_version`, bumped only by Canon commits/corrections. */
  ledgerVersion(): number
  projectSchemaVersion(): number
  librarySchemaVersion(): number
  /** Bounded poll until the persisted job reaches a terminal state. */
  waitForJob(jobId: string): Promise<JobRecord>
  dispose(): void
}

interface FactRow {
  id: string
  subjectId: string | null
  predicate: string
  objectId: string | null
  valueJson: string | null
  validFromTick: number | null
  validToTick: number | null
  timePrecision: string
  revealedInChapterId: string | null
  revealedInOrder: number | null
  assertedInChapterId: string | null
  sourceRevisionId: string | null
  sourceQuote: string | null
  narrativeMode: string
  truthStatus: string
  confidence: number
  status: string
  supersededById: string | null
}

interface ChangeSetRow {
  id: string
  scope: string
  targetId: string
  baseRevisionId: string | null
  newRevisionId: string | null
  status: string
  summary: string | null
  appliedAt: string | null
}

interface ImpactItemRow {
  id: string
  changeSetId: string
  targetType: string
  targetId: string
  severity: string
  reason: string
  suggestedFix: string | null
  autoFixable: number
  status: string
  resolutionReason: string | null
  resolvedAt: string | null
}

interface ImpactEvidenceRow {
  impactItemId: string
  evidenceType: string
  evidenceId: string | null
  quote: string | null
}

interface DependencyRow {
  fromFactId: string
  toFactId: string
  relation: string
  confidence: number
  source: string
  status: string
}

interface ChapterConsistencyRow {
  id: string
  status: string
  canonRevisionId: string | null
  consistencyStatus: string
  staleSince: string | null
  verifiedLedgerVersion: number | null
}

interface RevisionRow {
  id: string
  revisionNo: number
  parentRevisionId: string | null
  rootRevisionId: string | null
  contentText: string
  source: string
  model: string | null
  promptVersionId: string | null
  status: string
  analysisStatus: string
  analysisError: string | null
  contextJson: string | null
}

interface SummaryRow {
  id: string
  status: string
  content: string
  version: number
  sourceRevisionIdsJson: string | null
  model: string | null
}

interface RevealRow {
  factId: string
  chapterId: string
  sortOrder: number
  truthStatus: string
  narrativeMode: string
  note: string | null
  sourceRevisionId: string | null
}

interface AuditRow {
  entityType: string
  entityId: string | null
  action: string
  actor: string
  reason: string | null
  afterJson: string | null
}

interface OverrideRow {
  id: string
  chapterId: string
  revisionId: string | null
  targetFactId: string | null
  matchKey: string
  action: string
  payloadJson: string | null
  scope: string
  reason: string
  status: string
  createdBy: string
}

interface ExceptionRow {
  id: string
  targetType: string
  targetId: string
  reason: string
  scope: string
  createdBy: string
  revokedAt: string | null
}

function queryRows<T>(db: SqliteDatabase, sql: string, ...params: unknown[]): T[] {
  return db.prepare<unknown[], T>(sql).all(...params)
}

function queryRow<T>(db: SqliteDatabase, sql: string, ...params: unknown[]): T | undefined {
  return db.prepare<unknown[], T>(sql).get(...params)
}

function countRows(db: SqliteDatabase, table: string): number {
  return queryRow<{ count: number }>(db, `SELECT COUNT(*) AS count FROM ${table}`)?.count ?? 0
}

/** Full project-DB table snapshot used to prove preview performs no writes. */
function snapshotDatabase(db: SqliteDatabase): Record<string, unknown[]> {
  const tables = queryRows<{ name: string }>(
    db,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  )
  const result: Record<string, unknown[]> = {}
  for (const table of tables) {
    result[table.name] = queryRows<Record<string, unknown>>(db, `SELECT * FROM "${table.name}"`)
  }
  return result
}

function schemaVersion(db: SqliteDatabase): number {
  return (
    queryRow<{ version: number | null }>(db, 'SELECT MAX(version) AS version FROM schema_migrations')
      ?.version ?? 0
  )
}

function readFacts(db: SqliteDatabase): FactRow[] {
  return queryRows<FactRow>(
    db,
    `SELECT id, subject_id AS subjectId, predicate, object_id AS objectId,
            value_json AS valueJson, valid_from_tick AS validFromTick,
            valid_to_tick AS validToTick, time_precision AS timePrecision,
            revealed_in_chapter_id AS revealedInChapterId,
            revealed_in_order AS revealedInOrder,
            asserted_in_chapter_id AS assertedInChapterId,
            source_revision_id AS sourceRevisionId, source_quote AS sourceQuote,
            narrative_mode AS narrativeMode, truth_status AS truthStatus,
            confidence, status, superseded_by_id AS supersededById
     FROM facts ORDER BY rowid`
  )
}

function readChangeSets(db: SqliteDatabase): ChangeSetRow[] {
  return queryRows<ChangeSetRow>(
    db,
    `SELECT id, scope, target_id AS targetId, base_revision_id AS baseRevisionId,
            new_revision_id AS newRevisionId, status, summary,
            applied_at AS appliedAt
     FROM change_sets ORDER BY rowid`
  )
}

function readImpactItems(db: SqliteDatabase): ImpactItemRow[] {
  return queryRows<ImpactItemRow>(
    db,
    `SELECT id, change_set_id AS changeSetId, target_type AS targetType,
            target_id AS targetId, severity, reason, suggested_fix AS suggestedFix,
            auto_fixable AS autoFixable, status,
            resolution_reason AS resolutionReason, resolved_at AS resolvedAt
     FROM impact_items ORDER BY rowid`
  )
}

function readEvidence(db: SqliteDatabase): ImpactEvidenceRow[] {
  return queryRows<ImpactEvidenceRow>(
    db,
    `SELECT impact_item_id AS impactItemId, evidence_type AS evidenceType,
            evidence_id AS evidenceId, quote
     FROM impact_evidence ORDER BY rowid`
  )
}

function readDependencies(db: SqliteDatabase): DependencyRow[] {
  return queryRows<DependencyRow>(
    db,
    `SELECT from_fact_id AS fromFactId, to_fact_id AS toFactId, relation,
            confidence, source, status
     FROM fact_dependencies ORDER BY rowid`
  )
}

function readChapters(db: SqliteDatabase): ChapterConsistencyRow[] {
  return queryRows<ChapterConsistencyRow>(
    db,
    `SELECT id, status, canon_revision_id AS canonRevisionId,
            consistency_status AS consistencyStatus, stale_since AS staleSince,
            verified_ledger_version AS verifiedLedgerVersion
     FROM chapters ORDER BY "order"`
  )
}

function readRevisions(db: SqliteDatabase, chapterId: string): RevisionRow[] {
  return queryRows<RevisionRow>(
    db,
    `SELECT id, revision_no AS revisionNo, parent_revision_id AS parentRevisionId,
            root_revision_id AS rootRevisionId, content_text AS contentText,
            source, model, prompt_version_id AS promptVersionId, status,
            analysis_status AS analysisStatus, analysis_error AS analysisError,
            context_json AS contextJson
     FROM chapter_revisions WHERE chapter_id = ? ORDER BY revision_no, rowid`,
    chapterId
  )
}

function readSummaries(db: SqliteDatabase, chapterId: string): SummaryRow[] {
  return queryRows<SummaryRow>(
    db,
    `SELECT id, status, content, version,
            source_revision_ids_json AS sourceRevisionIdsJson, model
     FROM summaries
     WHERE scope = 'chapter' AND target_id = ? AND level = 1
     ORDER BY rowid`,
    chapterId
  )
}

function readReveals(db: SqliteDatabase): RevealRow[] {
  return queryRows<RevealRow>(
    db,
    `SELECT fact_id AS factId, chapter_id AS chapterId, "order" AS sortOrder,
            truth_status AS truthStatus, narrative_mode AS narrativeMode,
            note, source_revision_id AS sourceRevisionId
     FROM fact_reveals ORDER BY rowid`
  )
}

function readAuditRows(db: SqliteDatabase): AuditRow[] {
  return queryRows<AuditRow>(
    db,
    `SELECT entity_type AS entityType, entity_id AS entityId, action, actor,
            reason, after_json AS afterJson
     FROM audit_log ORDER BY rowid`
  )
}

function readOverrides(db: SqliteDatabase): OverrideRow[] {
  return queryRows<OverrideRow>(
    db,
    `SELECT id, chapter_id AS chapterId, revision_id AS revisionId,
            target_fact_id AS targetFactId, match_key AS matchKey, action,
            payload_json AS payloadJson, scope, reason, status,
            created_by AS createdBy
     FROM fact_overrides ORDER BY rowid`
  )
}

function readExceptions(db: SqliteDatabase): ExceptionRow[] {
  return queryRows<ExceptionRow>(
    db,
    `SELECT id, target_type AS targetType, target_id AS targetId, reason,
            scope, created_by AS createdBy, revoked_at AS revokedAt
     FROM consistency_exceptions ORDER BY rowid`
  )
}

function makeFact(
  subjectId: string,
  predicate: FactPredicate,
  overrides: Partial<Omit<ExtractedFact, 'subjectId' | 'predicate'>> = {}
): ExtractedFact {
  return {
    subjectId,
    predicate,
    objectId: null,
    value: null,
    validFromTick: null,
    validToTick: null,
    timePrecision: 'unknown',
    narrativeMode: 'reality',
    truthStatus: 'true',
    quote: HERO_ABILITY_QUOTE,
    confidence: 0.95,
    ...overrides
  }
}

function makeExtraction(
  facts: ExtractedFact[],
  chapterTime: ChapterTime = { label: '雨夜', startTick: 10, endTick: 12 }
): ChapterExtraction {
  return {
    facts,
    events: [],
    knowledge: [],
    foreshadows: [],
    chapterTime
  }
}

function abilityOnlyExtraction(ids: M5EntityIds): ChapterExtraction {
  return makeExtraction(
    [
      makeFact(ids.hero, 'has_ability', {
        value: '灵视',
        validFromTick: 10,
        validToTick: 16,
        timePrecision: 'exact',
        quote: HERO_ABILITY_QUOTE
      })
    ],
    { label: '雨夜', startTick: 10, endTick: 12 }
  )
}

function ch1FullExtraction(ids: M5EntityIds): ChapterExtraction {
  return makeExtraction(
    [
      makeFact(ids.hero, 'has_ability', {
        value: '灵视',
        validFromTick: 10,
        validToTick: 16,
        timePrecision: 'exact',
        quote: HERO_ABILITY_QUOTE
      }),
      makeFact(ids.hero, 'status', { value: '警觉', quote: HERO_STATUS_QUOTE })
    ],
    { label: '雨夜', startTick: 10, endTick: 12 }
  )
}

function ch1RevisedExtraction(ids: M5EntityIds): ChapterExtraction {
  return makeExtraction(
    [makeFact(ids.hero, 'status', { value: '警觉', quote: CH1_REVISION_QUOTE })],
    { label: '雨夜', startTick: 10, endTick: 12 }
  )
}

function ch1SuppressedReemitExtraction(ids: M5EntityIds): ChapterExtraction {
  return makeExtraction(
    [
      makeFact(ids.hero, 'has_ability', {
        value: '灵视',
        validFromTick: 10,
        validToTick: 16,
        timePrecision: 'exact',
        quote: HERO_ABILITY_QUOTE
      })
    ],
    { label: '雨夜', startTick: 10, endTick: 12 }
  )
}

function ch2Extraction(ids: M5EntityIds): ChapterExtraction {
  return makeExtraction(
    [
      makeFact(ids.hero, 'uses_ability', {
        value: '灵视',
        validFromTick: 12,
        validToTick: 14,
        timePrecision: 'exact',
        quote: CH2_USE_QUOTE
      })
    ],
    { label: '入城', startTick: 12, endTick: 20 }
  )
}

function ch2RepairExtraction(ids: M5EntityIds): ChapterExtraction {
  return makeExtraction(
    [makeFact(ids.hero, 'status', { value: '坚定', quote: CH2_REPAIR_QUOTE })],
    { label: '入城', startTick: 12, endTick: 20 }
  )
}

function blockerExtraction(ids: M5EntityIds): ChapterExtraction {
  return makeExtraction(
    [
      makeFact(ids.hero, 'uses_ability', {
        value: '灵火',
        validFromTick: 10,
        validToTick: 12,
        timePrecision: 'exact',
        quote: BLOCKER_QUOTE
      })
    ],
    { label: '雨夜', startTick: 10, endTick: 12 }
  )
}

function firstCommitExtraction(ids: M5EntityIds): ChapterExtraction {
  return makeExtraction(
    [
      makeFact(ids.hero, 'has_ability', {
        value: '灵视',
        validFromTick: 10,
        validToTick: 16,
        timePrecision: 'exact',
        quote: HERO_ABILITY_QUOTE
      }),
      makeFact(ids.hero, 'uses_ability', {
        value: '灵视',
        validFromTick: 12,
        validToTick: 14,
        timePrecision: 'exact',
        quote: FIRST_COMMIT_USE_QUOTE
      })
    ],
    { label: '雨夜', startTick: 10, endTick: 12 }
  )
}

/** Polls the persisted job row until a terminal state with a bounded wait. */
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

function captureAppError(action: () => unknown): AppError {
  try {
    action()
  } catch (error) {
    if (error instanceof AppError) {
      return error
    }
    throw error
  }
  throw new Error('Expected an AppError')
}

/** Generates a draft and auto-analysis through the real job path, then commits. */
async function generateAndCommit(
  flow: M5Flow,
  chapterId: string,
  draft: { content: string; summary: string },
  chapterExtraction: ChapterExtraction
): Promise<{ revisionId: string; view: ChapterView }> {
  flow.provider.enqueue(draft, { inputTokens: 100, outputTokens: 50 })
  flow.provider.enqueue(chapterExtraction, { inputTokens: 60, outputTokens: 20 })
  const job = flow.chapterJobs.startGenerate({ chapterId })
  const done = await flow.waitForJob(job.id)
  if (done.status !== 'done') {
    throw new Error(`生成任务失败：${done.error ?? done.status}`)
  }
  const view = flow.chapterService.get(chapterId)
  const revisionId = view.revision?.id
  if (revisionId === undefined) {
    throw new Error('生成任务未保存草稿版本')
  }
  return { revisionId, view: flow.chapterService.commit({ chapterId, revisionId }) }
}

function createM5Flow(): M5Flow {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m5-flow-'))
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
      title: 'M5 修订流程',
      permissionMode: 'director',
      reviewPreset: 'standard'
    })
    registry.open(project.id)
    const active = registry.getActive()
    if (active === null) {
      throw new Error('M5 流程夹具：项目未打开')
    }
    const db = active.db

    // The approved 3-chapter blueprint is the whole plan; `ChapterService.list`
    // materializes it. The fixture never calls AI for the blueprint.
    const blueprint = new BlueprintRepository(db)
    const saved = blueprint.saveDraft(APPROVED_BLUEPRINT)
    for (const anchor of saved.anchors) {
      if (anchor.hardness === 'must') {
        blueprint.approveAnchor(anchor.id)
      }
    }
    const approved = blueprint.approve()
    if (!approved.approved) {
      throw new Error('M5 流程夹具：蓝图未批准')
    }
    const entityId = (name: string): string => {
      const entity = approved.entities.find((candidate) => candidate.name === name)
      if (entity === undefined) {
        throw new Error(`M5 流程夹具：缺少实体 ${name}`)
      }
      return entity.id
    }
    const ids: M5EntityIds = {
      hero: entityId('林昼'),
      shadow: entityId('影'),
      city: entityId('无光之城'),
      key: entityId('青铜钥匙')
    }

    const chapters = new ChapterRepository(db)
    const consistency = new ConsistencyRepository(db)
    const impact = new ImpactRepository(db)
    const factOverrides = new FactOverrideRepository(db)
    const context = new ChapterContextService({ blueprint, chapters, consistency })
    const chapterService = new ChapterService({ chapters, consistency, context })
    const extraction = new ExtractionService({ blueprints: blueprint })
    const analysis = new ChapterAnalysisService({
      chapters,
      consistency,
      extraction,
      blueprints: blueprint,
      factOverrides
    })
    const chapterFacts = new ChapterFactsService({ chapters, overrides: factOverrides })
    const impactService = new ImpactService({ chapters, impact })
    const runner = new JobRunner(db)
    const usage = new UsageRepository(library)
    const projectId = active.summary.id

    // The sole fake: queued draft/extraction/repair responses served behind the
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
      projectId,
      chapters: chapterService,
      analysis,
      jobs: runner,
      usage,
      resolveAi
    })
    const analysisJobs = new ChapterAnalysisJobService({
      projectId,
      analysis,
      chapters: chapterService,
      jobs: runner,
      usage,
      resolveAi
    })
    const impactJobs = new ImpactRepairJobService({
      projectId,
      impact,
      chapters,
      context,
      analysis,
      jobs: runner,
      usage,
      resolveAi
    })
    const reviewService = new ChapterReviewService({
      projectId,
      chapters,
      blueprints: blueprint,
      consistency,
      usage
    })

    const chapterIds = chapterService.list().map((chapter) => chapter.id)
    if (chapterIds.length !== 3) {
      throw new Error('M5 流程夹具：蓝图应物化 3 章')
    }

    return {
      projectId,
      library,
      db,
      chapterService,
      chapterJobs,
      analysisJobs,
      chapterFacts,
      impactService,
      impactJobs,
      reviewService,
      chapters,
      consistency,
      impact,
      factOverrides,
      provider,
      ids,
      chapterIds,
      usageRows: () => usage.list(),
      ledgerVersion: () =>
        queryRow<{ ledger_version: number }>(
          db,
          'SELECT ledger_version FROM project LIMIT 1'
        )?.ledger_version ?? -1,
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

describe('M5 revision end-to-end flow with a fake provider', () => {
  it('revises chapter 1 through preview, impact repair, and downstream recommit', async () => {
    const flow = createM5Flow()
    try {
      expect(flow.librarySchemaVersion()).toBe(7)
      expect(flow.projectSchemaVersion()).toBe(9)
      const ch1 = flow.chapterIds[0]!
      const ch2 = flow.chapterIds[1]!
      const ch3 = flow.chapterIds[2]!

      const ch1Commit = await generateAndCommit(
        flow,
        ch1,
        { content: CH1_CONTENT, summary: CH1_SUMMARY },
        abilityOnlyExtraction(flow.ids)
      )
      const ch1CanonRevisionId = ch1Commit.revisionId
      const ch1OldSummaryId = ch1Commit.view.chapter.summaryId
      expect(ch1OldSummaryId).not.toBeNull()
      expect(ch1Commit.view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: ch1CanonRevisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 1
      })
      expect(flow.ledgerVersion()).toBe(1)
      expect(readFacts(flow.db).map((fact) => [fact.predicate, fact.status])).toEqual([
        ['has_ability', 'active']
      ])

      const ch2Commit = await generateAndCommit(
        flow,
        ch2,
        { content: CH2_CONTENT, summary: CH2_SUMMARY },
        ch2Extraction(flow.ids)
      )
      const ch2CanonRevisionId = ch2Commit.revisionId
      const ch2OldSummaryId = ch2Commit.view.chapter.summaryId
      expect(ch2OldSummaryId).not.toBeNull()
      expect(ch2Commit.view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: ch2CanonRevisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 2
      })
      expect(flow.ledgerVersion()).toBe(2)

      const seededFacts = readFacts(flow.db)
      expect(seededFacts).toHaveLength(2)
      const hasFact = seededFacts.find((fact) => fact.predicate === 'has_ability')!
      const usesFact = seededFacts.find((fact) => fact.predicate === 'uses_ability')!
      expect(hasFact).toMatchObject({
        assertedInChapterId: ch1,
        valueJson: JSON.stringify('灵视'),
        validFromTick: 10,
        validToTick: 16,
        timePrecision: 'exact',
        status: 'active',
        confidence: 0.95
      })
      expect(usesFact).toMatchObject({
        assertedInChapterId: ch2,
        valueJson: JSON.stringify('灵视'),
        validFromTick: 12,
        validToTick: 14,
        timePrecision: 'exact',
        sourceQuote: CH2_USE_QUOTE,
        status: 'active',
        confidence: 0.95
      })
      expect(readDependencies(flow.db)).toEqual([
        {
          fromFactId: usesFact.id,
          toFactId: hasFact.id,
          relation: 'requires',
          confidence: 1,
          source: 'rule',
          status: 'active'
        }
      ])

      const started = flow.chapterService.startRevision(ch1)
      const revisionId = started.revision!.id
      expect(revisionId).not.toBe(ch1CanonRevisionId)
      expect(started.chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: ch1CanonRevisionId
      })
      expect(started.revision).toMatchObject({
        revisionNo: 2,
        parentRevisionId: ch1CanonRevisionId,
        rootRevisionId: ch1CanonRevisionId,
        content: CH1_CONTENT,
        source: 'human',
        model: null,
        promptVersionId: null,
        status: 'draft',
        analysisStatus: 'none'
      })
      expect(started.summary).toBe(CH1_SUMMARY)
      expect(flow.ledgerVersion()).toBe(2)
      expect(readRevisions(flow.db, ch1).map((row) => [row.id, row.status])).toEqual([
        [ch1CanonRevisionId, 'canon'],
        [revisionId, 'draft']
      ])
      const summariesAfterStart = readSummaries(flow.db, ch1)
      expect(summariesAfterStart[0]).toMatchObject({
        id: ch1OldSummaryId,
        status: 'active',
        content: CH1_SUMMARY
      })
      const stagedSummary = summariesAfterStart[1]!
      expect(stagedSummary).toMatchObject({ status: 'draft', content: CH1_SUMMARY })
      expect(JSON.parse(stagedSummary.sourceRevisionIdsJson ?? 'null')).toEqual([revisionId])

      const edited = flow.chapterService.updateDraft({
        chapterId: ch1,
        revisionId,
        content: CH1_REVISED_CONTENT
      })
      expect(edited.revision).toMatchObject({
        id: revisionId,
        content: CH1_REVISED_CONTENT,
        analysisStatus: 'stale'
      })
      flow.provider.enqueue({ ...ch1RevisedExtraction(flow.ids), summary: '更新后的摘要。' }, {
        inputTokens: 40,
        outputTokens: 12
      })
      const analyzeJob = flow.analysisJobs.startAnalyze({ chapterId: ch1, revisionId })
      const analyzeDone = await flow.waitForJob(analyzeJob.id)
      expect(analyzeDone.status).toBe('done')
      expect(analyzeDone.error).toBeUndefined()
      expect(flow.consistency.getAnalysis(ch1)).toMatchObject({
        chapterId: ch1,
        revisionId,
        status: 'ready',
        candidates: { total: 1, pending: 1, accepted: 0, rejected: 0 },
        issues: [],
        chapterTime: { label: '雨夜', startTick: 10, endTick: 12 }
      })

      // Preview is a pure projection: every project table stays byte-identical.
      const previewSnapshot = snapshotDatabase(flow.db)
      const beforePreviewCounts = {
        changeSets: countRows(flow.db, 'change_sets'),
        impactItems: countRows(flow.db, 'impact_items'),
        evidence: countRows(flow.db, 'impact_evidence'),
        dependencies: countRows(flow.db, 'fact_dependencies')
      }
      expect(beforePreviewCounts).toEqual({
        changeSets: 0,
        impactItems: 0,
        evidence: 0,
        dependencies: 1
      })
      const preview = flow.impactService.previewImpact(ch1, revisionId)
      expect(snapshotDatabase(flow.db)).toEqual(previewSnapshot)
      expect({
        changeSets: countRows(flow.db, 'change_sets'),
        impactItems: countRows(flow.db, 'impact_items'),
        evidence: countRows(flow.db, 'impact_evidence'),
        dependencies: countRows(flow.db, 'fact_dependencies')
      }).toEqual(beforePreviewCounts)
      expect(readChapters(flow.db).find((row) => row.id === ch2)).toMatchObject({
        consistencyStatus: 'ok',
        staleSince: null
      })
      const expectedRevisionReason =
        '第1章《第一章 雨夜》的修订使事实「林昼 拥有能力：灵视」不再成立；第2章《第二章 无光之城》仍依赖它（林昼 使用能力：灵视）。'
      const expectedRevisionFix =
        '修订第2章《第二章 无光之城》以消除对该事实的依赖，或驳回该影响项、标为例外。'
      expect(preview).toEqual({
        chapterId: ch1,
        revisionId,
        summary: '第1章修订：移除 1 条、变更 0 条、新增 1 条事实，影响 1 个下游章节',
        items: [
          {
            targetChapterId: ch2,
            targetChapterTitle: '第二章 无光之城',
            targetChapterOrder: 2,
            severity: 'blocker',
            reason: expectedRevisionReason,
            suggestedFix: expectedRevisionFix,
            evidence: [
              { evidenceType: 'fact', evidenceId: hasFact.id, quote: HERO_ABILITY_QUOTE },
              { evidenceType: 'fact', evidenceId: usesFact.id, quote: CH2_USE_QUOTE },
              { evidenceType: 'chapter', evidenceId: ch2, quote: null }
            ]
          }
        ]
      })

      const committed = flow.chapterService.commit({ chapterId: ch1, revisionId })
      expect(committed.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: revisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 3
      })
      expect(committed.revision).toMatchObject({
        id: revisionId,
        status: 'canon',
        content: CH1_REVISED_CONTENT
      })
      expect(committed.summary).toBe('更新后的摘要。')
      const next = flow.chapterService.previewContext(ch2)
      expect(next.sections.find(section => section.id === `summary:${ch1}`)?.content)
        .toBe('更新后的摘要。')
      expect(flow.ledgerVersion()).toBe(3)

      const factsAfterRev = readFacts(flow.db)
      expect(factsAfterRev.find((fact) => fact.id === hasFact.id)).toMatchObject({
        status: 'superseded',
        supersededById: null
      })
      const newCh1Fact = factsAfterRev.find(
        (fact) => fact.assertedInChapterId === ch1 && fact.status === 'active'
      )!
      expect(newCh1Fact).toMatchObject({
        predicate: 'status',
        valueJson: JSON.stringify('警觉'),
        sourceRevisionId: revisionId,
        sourceQuote: CH1_REVISION_QUOTE,
        confidence: 0.95,
        status: 'active'
      })
      expect(factsAfterRev.find((fact) => fact.id === usesFact.id)).toMatchObject({
        status: 'active'
      })
      expect(
        factsAfterRev.filter((fact) => fact.assertedInChapterId === ch1 && fact.status === 'active')
      ).toHaveLength(1)

      const chapterChangeSet = readChangeSets(flow.db)[0]!
      expect(readChangeSets(flow.db)).toHaveLength(1)
      expect(chapterChangeSet).toMatchObject({
        scope: 'chapter',
        targetId: ch1,
        baseRevisionId: ch1CanonRevisionId,
        newRevisionId: revisionId,
        status: 'ready',
        summary: '第1章修订：移除 1 条、变更 0 条、新增 1 条事实，影响 1 个下游章节',
        appliedAt: null
      })
      const impactItem = readImpactItems(flow.db)[0]!
      expect(readImpactItems(flow.db)).toHaveLength(1)
      expect(impactItem).toMatchObject({
        changeSetId: chapterChangeSet.id,
        targetType: 'chapter',
        targetId: ch2,
        severity: 'blocker',
        reason: expectedRevisionReason,
        suggestedFix: expectedRevisionFix,
        autoFixable: 1,
        status: 'pending',
        resolutionReason: null,
        resolvedAt: null
      })
      expect(readEvidence(flow.db)).toEqual([
        {
          impactItemId: impactItem.id,
          evidenceType: 'fact',
          evidenceId: hasFact.id,
          quote: HERO_ABILITY_QUOTE
        },
        {
          impactItemId: impactItem.id,
          evidenceType: 'fact',
          evidenceId: usesFact.id,
          quote: CH2_USE_QUOTE
        },
        {
          impactItemId: impactItem.id,
          evidenceType: 'chapter',
          evidenceId: ch2,
          quote: null
        }
      ])

      const chaptersAfterRev = readChapters(flow.db)
      expect(chaptersAfterRev.find((row) => row.id === ch1)).toMatchObject({
        status: 'canon',
        canonRevisionId: revisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 3
      })
      const staleCh2 = chaptersAfterRev.find((row) => row.id === ch2)!
      expect(staleCh2).toMatchObject({
        status: 'canon',
        canonRevisionId: ch2CanonRevisionId,
        consistencyStatus: 'stale',
        verifiedLedgerVersion: 2
      })
      expect(staleCh2.staleSince).not.toBeNull()
      expect(chaptersAfterRev.find((row) => row.id === ch3)).toMatchObject({
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 0
      })
      expect(readRevisions(flow.db, ch1)).toEqual([
        expect.objectContaining({ id: ch1CanonRevisionId, status: 'superseded' }),
        expect.objectContaining({
          id: revisionId,
          status: 'canon',
          contentText: CH1_REVISED_CONTENT
        })
      ])
      const ch1SummariesAfterCommit = readSummaries(flow.db, ch1)
      expect(
        ch1SummariesAfterCommit.find((summary) => summary.id === ch1OldSummaryId)
      ).toMatchObject({ status: 'superseded' })
      const activeCh1Summary = ch1SummariesAfterCommit.find(
        (summary) => summary.status === 'active'
      )!
      expect(activeCh1Summary).toMatchObject({ content: '更新后的摘要。', version: 2 })
      expect(JSON.parse(activeCh1Summary.sourceRevisionIdsJson ?? 'null')).toEqual([
        revisionId
      ])
      expect(readDependencies(flow.db)).toEqual([])
      expect(
        readAuditRows(flow.db).filter(
          (row) => row.entityType === 'chapter' && row.entityId === ch1 && row.action === 'approve'
        )
      ).toHaveLength(2)

      const overview = flow.impactService.getOverview()
      expect(overview.ledgerVersion).toBe(3)
      expect(overview.staleChapters).toEqual([
        {
          chapterId: ch2,
          order: 2,
          title: '第二章 无光之城',
          staleSince: expect.any(String),
          pendingImpacts: 1,
          maxSeverity: 'blocker'
        }
      ])
      expect(overview.changeSets).toHaveLength(1)
      expect(overview.changeSets[0]).toMatchObject({
        id: chapterChangeSet.id,
        scope: 'chapter',
        targetId: ch1,
        targetTitle: '第一章 雨夜',
        baseRevisionId: ch1CanonRevisionId,
        newRevisionId: revisionId,
        status: 'ready',
        summary: chapterChangeSet.summary,
        counts: { total: 1, pending: 1, applied: 0, dismissed: 0, exception: 0 }
      })
      expect(overview.impactItems).toHaveLength(1)
      expect(overview.impactItems[0]).toMatchObject({
        id: impactItem.id,
        changeSetId: chapterChangeSet.id,
        targetType: 'chapter',
        targetId: ch2,
        targetChapterId: ch2,
        targetChapterTitle: '第二章 无光之城',
        targetChapterStatus: 'canon',
        severity: 'blocker',
        status: 'pending',
        resolutionReason: null,
        autoFixable: true
      })
      expect(overview.impactItems[0]!.evidence).toHaveLength(3)

      const usageBeforeRepair = flow.usageRows().length
      flow.provider.enqueue(
        { content: CH2_REPAIR_CONTENT, summary: CH2_REPAIR_SUMMARY },
        { inputTokens: 120, outputTokens: 60, cachedTokens: 10 }
      )
      flow.provider.enqueue(ch2RepairExtraction(flow.ids), {
        inputTokens: 80,
        outputTokens: 30
      })
      const repairJob = flow.impactJobs.startRepair(impactItem.id)
      expect(repairJob).toMatchObject({ type: 'impact', status: 'queued', progress: 0 })
      expect(JSON.parse(repairJob.inputJson ?? 'null')).toEqual({ impactItemId: impactItem.id })
      const repairDone = await flow.waitForJob(repairJob.id)
      expect(repairDone.status).toBe('done')
      expect(repairDone.error).toBeUndefined()
      expect(repairDone.progress).toBe(1)
      const repairOutput = JSON.parse(repairDone.outputJson ?? 'null') as {
        chapterId: string
        revisionId: string
        impactItemId: string
      }
      expect(repairOutput.chapterId).toBe(ch2)
      expect(repairOutput.impactItemId).toBe(impactItem.id)
      const repairRevisionId = repairOutput.revisionId
      expect(
        queryRow<{
          type: string
          status: string
          targetType: string | null
          targetId: string | null
        }>(
          flow.db,
          `SELECT type, status, target_type AS targetType, target_id AS targetId
           FROM jobs WHERE id = ?`,
          repairJob.id
        )
      ).toMatchObject({
        type: 'impact',
        status: 'done',
        targetType: 'chapter',
        targetId: ch2
      })

      const ch2Draft = flow.chapterService.get(ch2)
      expect(ch2Draft.chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: ch2CanonRevisionId
      })
      expect(ch2Draft.revision).toMatchObject({
        id: repairRevisionId,
        revisionNo: 2,
        parentRevisionId: ch2CanonRevisionId,
        status: 'draft',
        content: CH2_REPAIR_CONTENT,
        source: 'ai',
        model: FAKE_MODEL,
        promptVersionId: REPAIR_PROMPT_VERSION_ID,
        analysisStatus: 'ready',
        analysisError: null
      })
      expect(ch2Draft.summary).toBe(CH2_REPAIR_SUMMARY)
      expect(readRevisions(flow.db, ch2)).toEqual([
        expect.objectContaining({ id: ch2CanonRevisionId, status: 'canon' }),
        expect.objectContaining({
          id: repairRevisionId,
          status: 'draft',
          parentRevisionId: ch2CanonRevisionId
        })
      ])
      const repairRevision = readRevisions(flow.db, ch2).find(
        (row) => row.id === repairRevisionId
      )!
      expect(repairRevision.contextJson).not.toBeNull()
      const storedRepairContext = JSON.parse(
        repairRevision.contextJson!
      ) as ChapterContextPreview
      expect(storedRepairContext.sections.find((section) => section.id === 'current-body')).toMatchObject(
        {
          id: 'current-body',
          label: '本章现有正文',
          content: CH2_CONTENT,
          included: true
        }
      )
      const instructionSection = storedRepairContext.sections.find(
        (section) => section.id === 'instruction'
      )
      expect(instructionSection).toMatchObject({
        id: 'instruction',
        label: '作者指令',
        included: true
      })
      expect(instructionSection!.content).toContain('修复目标：')
      expect(instructionSection!.content).toContain(expectedRevisionReason)
      expect(instructionSection!.content).toContain(`证据：「${HERO_ABILITY_QUOTE}」`)
      expect(instructionSection!.content).toContain(`证据：「${CH2_USE_QUOTE}」`)
      expect(storedRepairContext.sections.map((section) => section.id).indexOf('current-body')).toBeLessThan(
        storedRepairContext.sections.map((section) => section.id).indexOf('instruction')
      )
      expect(flow.consistency.getAnalysis(ch2)).toMatchObject({
        chapterId: ch2,
        revisionId: repairRevisionId,
        status: 'ready',
        candidates: { total: 1, pending: 1, accepted: 0, rejected: 0 },
        issues: []
      })
      expect(readImpactItems(flow.db)[0]).toMatchObject({ status: 'pending' })

      const usageAfterRepair = flow.usageRows()
      expect(usageAfterRepair).toHaveLength(usageBeforeRepair + 2)
      expect(usageAfterRepair.every((row) => row.projectId === flow.projectId)).toBe(true)
      expect(usageAfterRepair.filter((row) => row.feature === 'impact')).toHaveLength(1)
      expect(usageAfterRepair).toContainEqual(
        expect.objectContaining({
          feature: 'impact',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 120,
          outputTokens: 60,
          cachedTokens: 10
        })
      )
      expect(usageAfterRepair).toContainEqual(
        expect.objectContaining({
          feature: 'extraction',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 80,
          outputTokens: 30,
          cachedTokens: 0
        })
      )

      const ch2Committed = flow.chapterService.commit({
        chapterId: ch2,
        revisionId: repairRevisionId
      })
      expect(ch2Committed.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: repairRevisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 4
      })
      expect(ch2Committed.revision).toMatchObject({
        id: repairRevisionId,
        status: 'canon',
        content: CH2_REPAIR_CONTENT
      })
      expect(ch2Committed.summary).toBe(CH2_REPAIR_SUMMARY)
      expect(flow.ledgerVersion()).toBe(4)

      const finalItems = readImpactItems(flow.db)
      expect(finalItems).toHaveLength(1)
      expect(finalItems[0]).toMatchObject({
        id: impactItem.id,
        status: 'applied',
        resolutionReason: '章节已重新定稿',
        resolvedAt: expect.any(String)
      })
      expect(finalItems[0]!.resolvedAt).not.toBeNull()
      const finalChangeSets = readChangeSets(flow.db)
      expect(finalChangeSets).toHaveLength(2)
      expect(finalChangeSets.find((row) => row.id === chapterChangeSet.id)).toMatchObject({
        status: 'applied',
        appliedAt: expect.any(String)
      })
      const ch2ChangeSet = finalChangeSets.find((row) => row.newRevisionId === repairRevisionId)!
      expect(ch2ChangeSet).toMatchObject({
        scope: 'chapter',
        targetId: ch2,
        baseRevisionId: ch2CanonRevisionId,
        newRevisionId: repairRevisionId,
        status: 'applied',
        summary: '第2章修订：移除 1 条、变更 0 条、新增 1 条事实，未影响下游章节'
      })
      expect(ch2ChangeSet.appliedAt).not.toBeNull()

      const finalFacts = readFacts(flow.db)
      expect(finalFacts.find((fact) => fact.id === usesFact.id)).toMatchObject({
        status: 'superseded',
        supersededById: null
      })
      const newCh2Fact = finalFacts.find(
        (fact) => fact.assertedInChapterId === ch2 && fact.status === 'active'
      )!
      expect(newCh2Fact).toMatchObject({
        predicate: 'status',
        valueJson: JSON.stringify('坚定'),
        sourceRevisionId: repairRevisionId,
        sourceQuote: CH2_REPAIR_QUOTE,
        confidence: 0.95,
        status: 'active'
      })
      expect(finalFacts.find((fact) => fact.id === newCh1Fact.id)).toMatchObject({
        status: 'active'
      })
      expect(finalFacts.find((fact) => fact.id === hasFact.id)).toMatchObject({
        status: 'superseded'
      })
      expect(finalFacts.filter((fact) => fact.status === 'active')).toHaveLength(2)
      expect(readDependencies(flow.db)).toEqual([])
      const finalChapters = readChapters(flow.db)
      expect(finalChapters.find((row) => row.id === ch2)).toMatchObject({
        status: 'canon',
        canonRevisionId: repairRevisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 4
      })
      expect(finalChapters.find((row) => row.id === ch1)).toMatchObject({
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 3
      })
      expect(finalChapters.find((row) => row.id === ch3)).toMatchObject({
        consistencyStatus: 'ok',
        staleSince: null
      })
      expect(readRevisions(flow.db, ch2)).toEqual([
        expect.objectContaining({ id: ch2CanonRevisionId, status: 'superseded' }),
        expect.objectContaining({
          id: repairRevisionId,
          status: 'canon',
          contentText: CH2_REPAIR_CONTENT
        })
      ])
      const ch2Summaries = readSummaries(flow.db, ch2)
      expect(ch2Summaries.find((summary) => summary.id === ch2OldSummaryId)).toMatchObject({
        status: 'superseded'
      })
      expect(ch2Summaries.find((summary) => summary.status === 'active')).toMatchObject({
        content: CH2_REPAIR_SUMMARY,
        version: 2
      })

      const finalOverview = flow.impactService.getOverview()
      expect(finalOverview.ledgerVersion).toBe(4)
      expect(finalOverview.staleChapters).toEqual([])
      expect(finalOverview.impactItems[0]).toMatchObject({
        id: impactItem.id,
        status: 'applied',
        targetChapterStatus: 'canon'
      })
      expect(
        finalOverview.changeSets.find((row) => row.id === chapterChangeSet.id)
      ).toMatchObject({
        status: 'applied',
        counts: { total: 1, pending: 0, applied: 1, dismissed: 0, exception: 0 }
      })
      expect(
        finalOverview.changeSets.find((row) => row.id === ch2ChangeSet.id)
      ).toMatchObject({
        status: 'applied',
        counts: { total: 0, pending: 0, applied: 0, dismissed: 0, exception: 0 }
      })
    } finally {
      flow.dispose()
    }
  })

  it('persists fact overrides, records immediate corrections, and applies overrides on re-analysis', async () => {
    const flow = createM5Flow()
    try {
      const ch1 = flow.chapterIds[0]!
      const ch2 = flow.chapterIds[1]!
      const ch3 = flow.chapterIds[2]!

      const ch1Commit = await generateAndCommit(
        flow,
        ch1,
        { content: CH1_CONTENT, summary: CH1_SUMMARY },
        ch1FullExtraction(flow.ids)
      )
      const ch1CanonRevisionId = ch1Commit.revisionId
      await generateAndCommit(
        flow,
        ch2,
        { content: CH2_CONTENT, summary: CH2_SUMMARY },
        ch2Extraction(flow.ids)
      )
      expect(flow.ledgerVersion()).toBe(2)
      const factsBefore = readFacts(flow.db)
      const hasFact = factsBefore.find(
        (fact) => fact.predicate === 'has_ability' && fact.assertedInChapterId === ch1
      )!
      const statusFact = factsBefore.find(
        (fact) => fact.predicate === 'status' && fact.assertedInChapterId === ch1
      )!
      const usesFact = factsBefore.find(
        (fact) => fact.predicate === 'uses_ability' && fact.assertedInChapterId === ch2
      )!
      expect(readDependencies(flow.db)).toHaveLength(1)

      const factsView = flow.chapterFacts.getFacts(ch1)
      expect(factsView).toMatchObject({
        chapterId: ch1,
        canonRevisionId: ch1CanonRevisionId,
        editable: true
      })
      expect(factsView.facts).toEqual([
        expect.objectContaining({
          id: hasFact.id,
          subjectId: flow.ids.hero,
          subjectName: '林昼',
          predicate: 'has_ability',
          objectId: null,
          objectName: null,
          value: '灵视',
          truthStatus: 'true',
          narrativeMode: 'reality',
          quote: HERO_ABILITY_QUOTE
        }),
        expect.objectContaining({
          id: statusFact.id,
          subjectId: flow.ids.hero,
          subjectName: '林昼',
          predicate: 'status',
          objectId: null,
          objectName: null,
          value: '警觉',
          quote: HERO_STATUS_QUOTE
        })
      ])
      expect(factsView.overrides).toEqual([])
      expect(factsView.entities).toHaveLength(4)
      expect(factsView.entities).toContainEqual({
        id: flow.ids.key,
        name: '青铜钥匙',
        type: 'item'
      })

      const suppressReason = '正文并未真正赋予灵视'
      const afterSuppress = flow.chapterFacts.correct({
        chapterId: ch1,
        action: 'suppress',
        factId: hasFact.id,
        reason: suppressReason
      })
      expect(afterSuppress.facts.map((fact) => fact.id)).toEqual([statusFact.id])
      expect(afterSuppress.overrides).toHaveLength(1)
      const suppressOverride = afterSuppress.overrides[0]!
      const suppressMatchKey = factSemanticKey({
        subjectId: flow.ids.hero,
        predicate: 'has_ability',
        objectId: null,
        value: '灵视'
      })
      expect(suppressOverride).toMatchObject({
        chapterId: ch1,
        targetFactId: hasFact.id,
        matchKey: suppressMatchKey,
        action: 'suppress',
        payload: null,
        scope: 'chapter',
        reason: suppressReason,
        status: 'active'
      })
      expect(readFacts(flow.db).find((fact) => fact.id === hasFact.id)).toMatchObject({
        status: 'retconned',
        supersededById: null
      })
      expect(readOverrides(flow.db)).toEqual([
        expect.objectContaining({
          id: suppressOverride.id,
          chapterId: ch1,
          revisionId: null,
          targetFactId: hasFact.id,
          matchKey: suppressMatchKey,
          action: 'suppress',
          payloadJson: null,
          scope: 'chapter',
          reason: suppressReason,
          status: 'active',
          createdBy: 'user'
        })
      ])
      const suppressSet = readChangeSets(flow.db)[0]!
      expect(readChangeSets(flow.db)).toHaveLength(1)
      expect(suppressSet).toMatchObject({
        scope: 'fact',
        targetId: hasFact.id,
        baseRevisionId: null,
        newRevisionId: null,
        status: 'ready',
        summary: '事实修正：抑制事实「林昼 拥有能力：灵视」',
        appliedAt: null
      })
      const itemsAfterSuppress = readImpactItems(flow.db)
      expect(itemsAfterSuppress).toHaveLength(2)
      const ownMismatch = itemsAfterSuppress.find((item) => item.targetId === ch1)!
      const downstreamImpact = itemsAfterSuppress.find((item) => item.targetId === ch2)!
      expect(ownMismatch).toMatchObject({
        changeSetId: suppressSet.id,
        targetType: 'chapter',
        severity: 'high',
        status: 'pending',
        autoFixable: 1,
        reason: '正文与作者修正不一致：正文仍支持「林昼 拥有能力：灵视」，账本已按修正更新。',
        suggestedFix: OWN_MISMATCH_FIX
      })
      expect(downstreamImpact).toMatchObject({
        changeSetId: suppressSet.id,
        targetType: 'chapter',
        severity: 'blocker',
        status: 'pending',
        autoFixable: 1,
        reason:
          '第1章《第一章 雨夜》的修订使事实「林昼 拥有能力：灵视」不再成立；第2章《第二章 无光之城》仍依赖它（林昼 使用能力：灵视）。'
      })
      const evidenceAfterSuppress = readEvidence(flow.db)
      expect(
        evidenceAfterSuppress.filter((row) => row.impactItemId === ownMismatch.id)
      ).toEqual([
        {
          impactItemId: ownMismatch.id,
          evidenceType: 'fact',
          evidenceId: hasFact.id,
          quote: HERO_ABILITY_QUOTE
        },
        {
          impactItemId: ownMismatch.id,
          evidenceType: 'chapter',
          evidenceId: ch1,
          quote: null
        }
      ])
      expect(
        evidenceAfterSuppress.filter((row) => row.impactItemId === downstreamImpact.id)
      ).toEqual([
        {
          impactItemId: downstreamImpact.id,
          evidenceType: 'fact',
          evidenceId: hasFact.id,
          quote: HERO_ABILITY_QUOTE
        },
        {
          impactItemId: downstreamImpact.id,
          evidenceType: 'fact',
          evidenceId: usesFact.id,
          quote: CH2_USE_QUOTE
        },
        {
          impactItemId: downstreamImpact.id,
          evidenceType: 'chapter',
          evidenceId: ch2,
          quote: null
        }
      ])
      const chaptersAfterSuppress = readChapters(flow.db)
      expect(chaptersAfterSuppress.find((row) => row.id === ch1)).toMatchObject({
        status: 'canon',
        consistencyStatus: 'stale'
      })
      expect(chaptersAfterSuppress.find((row) => row.id === ch1)!.staleSince).not.toBeNull()
      expect(chaptersAfterSuppress.find((row) => row.id === ch2)).toMatchObject({
        consistencyStatus: 'stale'
      })
      expect(chaptersAfterSuppress.find((row) => row.id === ch2)!.staleSince).not.toBeNull()
      expect(chaptersAfterSuppress.find((row) => row.id === ch3)).toMatchObject({
        consistencyStatus: 'ok',
        staleSince: null
      })
      expect(readDependencies(flow.db)).toEqual([])
      expect(flow.ledgerVersion()).toBe(3)

      const factAudits = readAuditRows(flow.db).filter((row) => row.entityType === 'fact')
      expect(factAudits).toHaveLength(1)
      expect(factAudits[0]).toMatchObject({
        entityType: 'fact',
        entityId: hasFact.id,
        action: 'update',
        actor: 'user',
        reason: suppressReason
      })
      expect(JSON.parse(factAudits[0]!.afterJson ?? 'null')).toEqual({
        overrideId: suppressOverride.id,
        action: 'suppress',
        matchKey: suppressMatchKey
      })

      const suppressOverview = flow.impactService.getOverview()
      expect(suppressOverview.ledgerVersion).toBe(3)
      expect(
        suppressOverview.staleChapters.map((chapter) => [
          chapter.chapterId,
          chapter.order,
          chapter.pendingImpacts,
          chapter.maxSeverity
        ])
      ).toEqual([
        [ch1, 1, 1, 'high'],
        [ch2, 2, 1, 'blocker']
      ])
      expect(suppressOverview.changeSets[0]).toMatchObject({
        id: suppressSet.id,
        scope: 'fact',
        targetId: hasFact.id,
        status: 'ready',
        counts: { total: 2, pending: 2, applied: 0, dismissed: 0, exception: 0 }
      })
      expect(
        suppressOverview.impactItems.map((item) => [
          item.targetChapterId,
          item.severity,
          item.status
        ])
      ).toEqual([
        [ch2, 'blocker', 'pending'],
        [ch1, 'high', 'pending']
      ])

      const assertReason = '作者补充持有钥匙'
      const afterAssert = flow.chapterFacts.correct({
        chapterId: ch1,
        action: 'assert',
        assertion: {
          subjectId: flow.ids.hero,
          predicate: 'owns',
          objectId: flow.ids.key
        },
        reason: assertReason
      })
      const ownsFact = afterAssert.facts.find((fact) => fact.predicate === 'owns')!
      const ownsMatchKey = factSemanticKey({
        subjectId: flow.ids.hero,
        predicate: 'owns',
        objectId: flow.ids.key,
        value: null
      })
      expect(ownsFact).toMatchObject({
        subjectId: flow.ids.hero,
        subjectName: '林昼',
        predicate: 'owns',
        objectId: flow.ids.key,
        objectName: '青铜钥匙',
        value: null,
        truthStatus: 'true',
        narrativeMode: 'reality',
        timePrecision: 'unknown',
        quote: `作者修正：${assertReason}`
      })
      expect(afterAssert.facts.map((fact) => fact.predicate)).toEqual(['status', 'owns'])
      expect(afterAssert.overrides[0]).toMatchObject({
        action: 'assert',
        targetFactId: null,
        matchKey: ownsMatchKey,
        payload: {
          subjectId: flow.ids.hero,
          predicate: 'owns',
          objectId: flow.ids.key,
          value: null,
          validFromTick: null,
          validToTick: null,
          timePrecision: 'unknown',
          truthStatus: 'true',
          narrativeMode: 'reality'
        },
        scope: 'chapter',
        reason: assertReason,
        status: 'active'
      })
      const ownsRow = readFacts(flow.db).find((fact) => fact.id === ownsFact.id)!
      expect(ownsRow).toMatchObject({
        subjectId: flow.ids.hero,
        predicate: 'owns',
        objectId: flow.ids.key,
        valueJson: null,
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        revealedInChapterId: ch1,
        revealedInOrder: 1,
        assertedInChapterId: ch1,
        sourceRevisionId: ch1CanonRevisionId,
        sourceQuote: `作者修正：${assertReason}`,
        narrativeMode: 'reality',
        truthStatus: 'true',
        confidence: 1,
        status: 'active',
        supersededById: null
      })
      const changeSetsAfterAssert = readChangeSets(flow.db)
      expect(changeSetsAfterAssert).toHaveLength(2)
      const assertSet = changeSetsAfterAssert[1]!
      expect(assertSet).toMatchObject({
        scope: 'fact',
        targetId: ownsFact.id,
        baseRevisionId: null,
        newRevisionId: null,
        status: 'applied',
        summary: '事实修正：补充事实「林昼 持有：青铜钥匙」'
      })
      expect(assertSet.appliedAt).not.toBeNull()
      expect(readReveals(flow.db).find((row) => row.factId === ownsFact.id)).toEqual({
        factId: ownsFact.id,
        chapterId: ch1,
        sortOrder: 1,
        truthStatus: 'true',
        narrativeMode: 'reality',
        note: '作者修正',
        sourceRevisionId: ch1CanonRevisionId
      })
      expect(readImpactItems(flow.db)).toHaveLength(2)
      expect(flow.ledgerVersion()).toBe(4)
      const auditsAfterAssert = readAuditRows(flow.db).filter(
        (row) => row.entityType === 'fact'
      )
      expect(auditsAfterAssert).toHaveLength(2)
      expect(auditsAfterAssert[1]).toMatchObject({
        entityId: ownsFact.id,
        action: 'update',
        actor: 'user',
        reason: assertReason
      })
      expect(JSON.parse(auditsAfterAssert[1]!.afterJson ?? 'null')).toEqual({
        overrideId: afterAssert.overrides[0]!.id,
        action: 'assert',
        matchKey: ownsMatchKey
      })

      const replaceReason = '状态改为平静'
      const statusMatchKey = factSemanticKey({
        subjectId: flow.ids.hero,
        predicate: 'status',
        objectId: null,
        value: '警觉'
      })
      const afterReplace = flow.chapterFacts.correct({
        chapterId: ch1,
        action: 'replace',
        factId: statusFact.id,
        patch: { value: '平静' },
        reason: replaceReason
      })
      const replacedStatusFact = afterReplace.facts.find((fact) => fact.predicate === 'status')!
      expect(replacedStatusFact.id).not.toBe(statusFact.id)
      expect(replacedStatusFact).toMatchObject({
        subjectId: flow.ids.hero,
        subjectName: '林昼',
        predicate: 'status',
        value: '平静',
        quote: HERO_STATUS_QUOTE
      })
      expect(afterReplace.overrides[0]).toMatchObject({
        action: 'replace',
        targetFactId: statusFact.id,
        matchKey: statusMatchKey,
        payload: { value: '平静' },
        scope: 'chapter',
        reason: replaceReason,
        status: 'active'
      })
      const factsAfterReplace = readFacts(flow.db)
      expect(factsAfterReplace.find((fact) => fact.id === statusFact.id)).toMatchObject({
        status: 'superseded',
        supersededById: replacedStatusFact.id
      })
      expect(factsAfterReplace.find((fact) => fact.id === replacedStatusFact.id)).toMatchObject({
        subjectId: flow.ids.hero,
        predicate: 'status',
        valueJson: JSON.stringify('平静'),
        sourceRevisionId: ch1CanonRevisionId,
        sourceQuote: HERO_STATUS_QUOTE,
        confidence: 0.95,
        status: 'active',
        supersededById: null
      })
      expect(
        readReveals(flow.db).filter((row) => row.factId === replacedStatusFact.id)
      ).toEqual([
        {
          factId: replacedStatusFact.id,
          chapterId: ch1,
          sortOrder: 1,
          truthStatus: 'true',
          narrativeMode: 'reality',
          note: '作者修正',
          sourceRevisionId: ch1CanonRevisionId
        }
      ])
      const changeSetsAfterReplace = readChangeSets(flow.db)
      expect(changeSetsAfterReplace).toHaveLength(3)
      const replaceSet = changeSetsAfterReplace[2]!
      expect(replaceSet).toMatchObject({
        scope: 'fact',
        targetId: statusFact.id,
        baseRevisionId: null,
        newRevisionId: null,
        status: 'ready',
        summary: '事实修正：替换事实「林昼 身份/状态：警觉」',
        appliedAt: null
      })
      const itemsAfterReplace = readImpactItems(flow.db)
      expect(itemsAfterReplace).toHaveLength(3)
      const ownStatusImpact = itemsAfterReplace.find(
        (item) => item.changeSetId === replaceSet.id
      )!
      expect(ownStatusImpact).toMatchObject({
        targetType: 'chapter',
        targetId: ch1,
        severity: 'high',
        status: 'pending',
        autoFixable: 1,
        reason: '正文与作者修正不一致：正文仍支持「林昼 身份/状态：警觉」，账本已按修正更新。',
        suggestedFix: OWN_MISMATCH_FIX
      })
      expect(
        readEvidence(flow.db).filter((row) => row.impactItemId === ownStatusImpact.id)
      ).toEqual([
        {
          impactItemId: ownStatusImpact.id,
          evidenceType: 'fact',
          evidenceId: statusFact.id,
          quote: HERO_STATUS_QUOTE
        },
        {
          impactItemId: ownStatusImpact.id,
          evidenceType: 'chapter',
          evidenceId: ch1,
          quote: null
        }
      ])
      expect(flow.ledgerVersion()).toBe(5)
      expect(readOverrides(flow.db)).toHaveLength(3)
      const auditsAfterReplace = readAuditRows(flow.db).filter(
        (row) => row.entityType === 'fact'
      )
      expect(auditsAfterReplace).toHaveLength(3)
      expect(auditsAfterReplace[2]).toMatchObject({
        entityId: statusFact.id,
        action: 'update',
        actor: 'user',
        reason: replaceReason
      })
      expect(JSON.parse(auditsAfterReplace[2]!.afterJson ?? 'null')).toEqual({
        overrideId: afterReplace.overrides[0]!.id,
        action: 'replace',
        matchKey: statusMatchKey
      })

      const started = flow.chapterService.startRevision(ch1)
      const revisionId = started.revision!.id
      expect(started.revision).toMatchObject({
        revisionNo: 2,
        parentRevisionId: ch1CanonRevisionId,
        status: 'draft'
      })
      const analysisContent = [HERO_ABILITY_QUOTE, FILLER.repeat(60)].join('\n\n')
      const edited = flow.chapterService.updateDraft({
        chapterId: ch1,
        revisionId,
        content: analysisContent
      })
      expect(edited.revision).toMatchObject({ id: revisionId, analysisStatus: 'stale' })
      flow.provider.enqueue({ ...ch1SuppressedReemitExtraction(flow.ids), summary: '更新后的摘要。' }, {
        inputTokens: 30,
        outputTokens: 10
      })
      const analyzeJob = flow.analysisJobs.startAnalyze({ chapterId: ch1, revisionId })
      const analyzeDone = await flow.waitForJob(analyzeJob.id)
      expect(analyzeDone.status).toBe('done')
      expect(analyzeDone.error).toBeUndefined()

      const analysis = flow.consistency.getAnalysis(ch1)!
      expect(analysis).toMatchObject({
        chapterId: ch1,
        revisionId,
        status: 'ready',
        candidates: { total: 1, pending: 1, accepted: 0, rejected: 0 },
        issues: []
      })
      expect(analysis.issues).toEqual([])
      const candidates = flow.chapterService.listCandidates(ch1, revisionId)
      expect(candidates).toHaveLength(1)
      const [candidate] = candidates
      expect(candidate).toMatchObject({
        kind: 'fact',
        confidence: 1,
        sourceQuote: `作者修正：${assertReason}`,
        status: 'pending'
      })
      expect(candidate!.payload.kind).toBe('fact')
      if (candidate!.payload.kind === 'fact') {
        expect(candidate!.payload.data).toMatchObject({
          subjectId: flow.ids.hero,
          predicate: 'owns',
          objectId: flow.ids.key,
          value: null,
          quote: `作者修正：${assertReason}`,
          confidence: 1
        })
      }
      const candidateRows = queryRows<{
        kind: string
        payload_json: string
        confidence: number
        source_quote: string | null
        status: string
      }>(
        flow.db,
        `SELECT kind, payload_json, confidence, source_quote, status
         FROM fact_candidates WHERE revision_id = ? ORDER BY rowid`,
        revisionId
      )
      expect(candidateRows).toHaveLength(1)
      expect(JSON.parse(candidateRows[0]!.payload_json)).toMatchObject({
        predicate: 'owns',
        quote: `作者修正：${assertReason}`,
        confidence: 1
      })
      expect(candidateRows.some((row) => row.payload_json.includes('has_ability'))).toBe(false)
      expect(flow.ledgerVersion()).toBe(5)
    } finally {
      flow.dispose()
    }
  })

  it('truncates a long assert reason in the ledger and synthetic candidates without corrupting analysis', async () => {
    const flow = createM5Flow()
    try {
      const ch1 = flow.chapterIds[0]!
      await generateAndCommit(
        flow,
        ch1,
        { content: CH1_CONTENT, summary: CH1_SUMMARY },
        abilityOnlyExtraction(flow.ids)
      )
      const longReason = `${'修'.repeat(294)}😀${'正'.repeat(500)}`
      const expectedQuote = `作者修正：${'修'.repeat(294)}`
      expect(longReason.length).toBe(796)
      expect(expectedQuote).toHaveLength(299)

      const afterAssert = flow.chapterFacts.correct({
        chapterId: ch1,
        action: 'assert',
        assertion: {
          subjectId: flow.ids.hero,
          predicate: 'owns',
          objectId: flow.ids.key
        },
        reason: longReason
      })
      const ownsFact = afterAssert.facts.find((fact) => fact.predicate === 'owns')!
      expect(ownsFact.quote).toBe(expectedQuote)
      expect(ownsFact.quote!.length).toBeLessThanOrEqual(300)
      expect(ownsFact.quote!.startsWith('作者修正：')).toBe(true)
      expect(readFacts(flow.db).find((fact) => fact.id === ownsFact.id)).toMatchObject({
        sourceQuote: expectedQuote,
        status: 'active'
      })
      expect(afterAssert.overrides[0]).toMatchObject({
        action: 'assert',
        reason: longReason,
        status: 'active'
      })

      const started = flow.chapterService.startRevision(ch1)
      const revisionId = started.revision!.id
      flow.provider.enqueue(ch1SuppressedReemitExtraction(flow.ids), {
        inputTokens: 30,
        outputTokens: 10
      })
      const analyzeJob = flow.analysisJobs.startAnalyze({ chapterId: ch1, revisionId })
      const analyzeDone = await flow.waitForJob(analyzeJob.id)
      expect(analyzeDone.status).toBe('done')
      expect(analyzeDone.error).toBeUndefined()
      expect(flow.consistency.getAnalysis(ch1)).toMatchObject({
        chapterId: ch1,
        revisionId,
        status: 'ready',
        issues: []
      })

      // Candidate list parsing, impact preview candidate parsing, and commit all accept the quote.
      const candidates = flow.chapterService.listCandidates(ch1, revisionId)
      const ownsCandidate = candidates.find(
        (candidate) =>
          candidate.kind === 'fact' &&
          candidate.payload.kind === 'fact' &&
          candidate.payload.data.predicate === 'owns'
      )
      expect(ownsCandidate).toBeDefined()
      expect(ownsCandidate!.sourceQuote).toBe(expectedQuote)
      if (ownsCandidate!.payload.kind === 'fact') {
        expect(ownsCandidate!.payload.data.quote).toBe(expectedQuote)
        expect(ownsCandidate!.payload.data.quote.length).toBeLessThanOrEqual(300)
      }
      const applied = flow.impact.listAppliedCandidatesForRevision(ch1, revisionId)
      expect(
        applied.find(
          (candidate) => candidate.kind === 'fact' && candidate.data.predicate === 'owns'
        )
      ).toBeDefined()
      const preview = flow.impactService.previewImpact(ch1, revisionId)
      expect(preview.chapterId).toBe(ch1)
      expect(preview.items).toEqual([])

      const committed = flow.chapterService.commit({ chapterId: ch1, revisionId })
      expect(committed.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: revisionId
      })
      const activeOwns = readFacts(flow.db).find(
        (fact) => fact.predicate === 'owns' && fact.status === 'active'
      )!
      expect(activeOwns.sourceQuote).toBe(expectedQuote)
      expect(flow.factOverrides.listActiveForChapter(ch1).map((item) => item.reason)).toContain(
        longReason
      )
      expect(flow.chapterFacts.getFacts(ch1).overrides[0]?.reason).toBe(longReason)
    } finally {
      flow.dispose()
    }
  })

  it('allows an L0 blocker only through a revocable scoped exception', async () => {
    const flow = createM5Flow()
    try {
      const ch1 = flow.chapterIds[0]!
      const ch2 = flow.chapterIds[1]!

      flow.provider.enqueue(
        { content: BLOCKER_CONTENT, summary: BLOCKER_SUMMARY },
        { inputTokens: 80, outputTokens: 40 }
      )
      flow.provider.enqueue(blockerExtraction(flow.ids), {
        inputTokens: 50,
        outputTokens: 20
      })
      const genJob = flow.chapterJobs.startGenerate({ chapterId: ch1 })
      const genDone = await flow.waitForJob(genJob.id)
      expect(genDone.status).toBe('done')
      expect(genDone.error).toBeUndefined()
      const draft = flow.chapterService.get(ch1)
      const revisionId = draft.revision!.id
      expect(draft.revision).toMatchObject({ status: 'draft', analysisStatus: 'ready' })

      const analysis = flow.consistency.getAnalysis(ch1)!
      expect(analysis).toMatchObject({
        chapterId: ch1,
        revisionId,
        status: 'ready',
        candidates: { total: 1, pending: 1, accepted: 0, rejected: 0 }
      })
      expect(analysis.issues).toHaveLength(1)
      expect(analysis.issues[0]).toMatchObject({
        severity: 'blocker',
        category: 'consistency',
        title: '使用了未掌握的能力'
      })
      const viewBefore = flow.reviewService.getView(ch1)
      expect(viewBefore.issues).toHaveLength(1)
      const blocker = viewBefore.issues[0]!
      expect(blocker).toMatchObject({
        layer: 'L0',
        severity: 'blocker',
        status: 'open',
        exceptionId: null,
        exceptionScope: null
      })

      const blocked = captureAppError(() =>
        flow.chapterService.commit({ chapterId: ch1, revisionId })
      )
      expect(blocked.code).toBe('INVALID_INPUT')
      expect(blocked.message).toBe('本章存在未解决的硬冲突')
      expect(flow.ledgerVersion()).toBe(0)
      expect(readFacts(flow.db)).toEqual([])
      expect(readChapters(flow.db).find((row) => row.id === ch1)).toMatchObject({
        status: 'drafting',
        canonRevisionId: null,
        consistencyStatus: 'ok',
        verifiedLedgerVersion: 0
      })

      const afterException = flow.reviewService.addException(blocker.id, '梦境设定', 'chapter')
      const excepted = afterException.issues.find((issue) => issue.id === blocker.id)!
      expect(excepted).toMatchObject({
        status: 'exception',
        exceptionScope: 'chapter',
        resolutionReason: '梦境设定',
        exceptionId: expect.any(String)
      })
      const exceptionId = excepted.exceptionId!
      expect(flow.consistency.getAnalysis(ch1)!.issues).toEqual([])
      expect(readExceptions(flow.db)).toEqual([
        {
          id: exceptionId,
          targetType: 'issue',
          targetId: blocker.id,
          reason: '梦境设定',
          scope: 'chapter',
          createdBy: 'user',
          revokedAt: null
        }
      ])
      expect(
        queryRow<{
          status: string
          exceptionId: string | null
          resolutionReason: string | null
        }>(
          flow.db,
          `SELECT status, exception_id AS exceptionId, resolution_reason AS resolutionReason
           FROM review_issues WHERE id = ?`,
          blocker.id
        )
      ).toEqual({
        status: 'exception',
        exceptionId,
        resolutionReason: '梦境设定'
      })
      expect(
        flow.chapterService.previewContext(ch1).sections.find((section) => section.id === 'exceptions')
      ).toMatchObject({
        id: 'exceptions',
        label: '作者声明例外',
        content: '- 梦境设定（范围：本章）',
        included: true
      })
      expect(
        flow.chapterService.previewContext(ch2).sections.find((section) => section.id === 'exceptions')
      ).toBeUndefined()

      const committed = flow.chapterService.commit({ chapterId: ch1, revisionId })
      expect(committed.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: revisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 1
      })
      expect(flow.ledgerVersion()).toBe(1)
      expect(readFacts(flow.db)).toEqual([
        expect.objectContaining({
          predicate: 'uses_ability',
          valueJson: JSON.stringify('灵火'),
          status: 'active',
          assertedInChapterId: ch1,
          sourceRevisionId: revisionId,
          sourceQuote: BLOCKER_QUOTE,
          confidence: 0.95
        })
      ])

      const revoked = flow.reviewService.revokeException(exceptionId)
      expect(revoked.issues.find((issue) => issue.id === blocker.id)).toMatchObject({
        status: 'open',
        resolutionReason: null,
        exceptionId: null,
        exceptionScope: null
      })
      expect(readExceptions(flow.db)).toEqual([
        {
          id: exceptionId,
          targetType: 'issue',
          targetId: blocker.id,
          reason: '梦境设定',
          scope: 'chapter',
          createdBy: 'user',
          revokedAt: expect.any(String)
        }
      ])
      expect(flow.consistency.listActiveExceptionsForChapter(ch1)).toEqual([])
      expect(
        flow.chapterService.previewContext(ch1).sections.find((section) => section.id === 'exceptions')
      ).toBeUndefined()
      expect(flow.consistency.getAnalysis(ch1)!.issues).toHaveLength(1)

      const started = flow.chapterService.startRevision(ch1)
      const secondRevisionId = started.revision!.id
      expect(started.revision).toMatchObject({
        revisionNo: 2,
        parentRevisionId: revisionId,
        status: 'draft'
      })
      flow.chapterService.updateDraft({
        chapterId: ch1,
        revisionId: secondRevisionId,
        content: `${BLOCKER_CONTENT}\n\n${FILLER.repeat(4)}`
      })
      flow.provider.enqueue({ ...blockerExtraction(flow.ids), summary: '更新后的摘要。' }, {
        inputTokens: 45,
        outputTokens: 18
      })
      const analyzeJob = flow.analysisJobs.startAnalyze({
        chapterId: ch1,
        revisionId: secondRevisionId
      })
      const analyzeDone = await flow.waitForJob(analyzeJob.id)
      expect(analyzeDone.status).toBe('done')
      expect(analyzeDone.error).toBeUndefined()
      const secondAnalysis = flow.consistency.getAnalysis(ch1)!
      expect(secondAnalysis).toMatchObject({
        chapterId: ch1,
        revisionId: secondRevisionId,
        status: 'ready'
      })
      expect(secondAnalysis.issues).toHaveLength(1)
      expect(secondAnalysis.issues[0]).toMatchObject({
        severity: 'blocker',
        title: '使用了未掌握的能力'
      })
      const secondView = flow.reviewService.getView(ch1)
      const secondBlocker = secondView.issues.find(
        (issue) => issue.layer === 'L0' && issue.severity === 'blocker'
      )!
      expect(secondBlocker).toMatchObject({
        status: 'open',
        exceptionId: null,
        exceptionScope: null
      })

      const blockedAgain = captureAppError(() =>
        flow.chapterService.commit({ chapterId: ch1, revisionId: secondRevisionId })
      )
      expect(blockedAgain.code).toBe('INVALID_INPUT')
      expect(blockedAgain.message).toBe('本章存在未解决的硬冲突')
      expect(flow.ledgerVersion()).toBe(1)
      expect(readFacts(flow.db)).toHaveLength(1)
      expect(readChapters(flow.db).find((row) => row.id === ch1)).toMatchObject({
        status: 'drafting',
        canonRevisionId: revisionId
      })
    } finally {
      flow.dispose()
    }
  })

  it('carries an active L0 exception across re-analysis and new revisions until revoked', async () => {
    const flow = createM5Flow()
    try {
      const ch1 = flow.chapterIds[0]!
      flow.provider.enqueue(
        { content: BLOCKER_CONTENT, summary: BLOCKER_SUMMARY },
        { inputTokens: 80, outputTokens: 40 }
      )
      flow.provider.enqueue(blockerExtraction(flow.ids), {
        inputTokens: 50,
        outputTokens: 20
      })
      const genJob = flow.chapterJobs.startGenerate({ chapterId: ch1 })
      const genDone = await flow.waitForJob(genJob.id)
      expect(genDone.status).toBe('done')
      expect(genDone.error).toBeUndefined()
      const revision1 = flow.chapterService.get(ch1).revision!.id
      const firstBlocker = flow.reviewService
        .getView(ch1)
        .issues.find(
          (issue) =>
            issue.layer === 'L0' && issue.severity === 'blocker' && issue.status === 'open'
        )!
      expect(firstBlocker).toBeDefined()
      const exceptionId = flow.reviewService.addException(
        firstBlocker.id,
        '梦境设定',
        'chapter'
      ).issues.find((issue) => issue.id === firstBlocker.id)!.exceptionId!
      expect(exceptionId).toEqual(expect.any(String))

      // Edit + re-analysis of the same revision carries the exception without duplicates.
      flow.chapterService.updateDraft({
        chapterId: ch1,
        revisionId: revision1,
        content: `${BLOCKER_CONTENT}\n\n${FILLER.repeat(4)}`
      })
      flow.provider.enqueue({ ...blockerExtraction(flow.ids), summary: '更新后的摘要。' }, {
        inputTokens: 45,
        outputTokens: 18
      })
      const reanalyzeJob = flow.analysisJobs.startAnalyze({
        chapterId: ch1,
        revisionId: revision1
      })
      const reanalyzeDone = await flow.waitForJob(reanalyzeJob.id)
      expect(reanalyzeDone.status).toBe('done')
      expect(reanalyzeDone.error).toBeUndefined()
      expect(flow.consistency.getAnalysis(ch1)).toMatchObject({
        revisionId: revision1,
        status: 'ready',
        issues: []
      })
      const afterReanalyze = flow.reviewService.getView(ch1)
      expect(
        afterReanalyze.issues.find(
          (issue) =>
            issue.layer === 'L0' && issue.severity === 'blocker' && issue.id !== firstBlocker.id
        )
      ).toMatchObject({
        status: 'exception',
        exceptionId,
        exceptionScope: 'chapter',
        resolutionReason: '梦境设定'
      })
      expect(
        afterReanalyze.issues.some(
          (issue) => issue.status === 'open' && issue.severity === 'blocker'
        )
      ).toBe(false)
      const carriedContext = flow.chapterService
        .previewContext(ch1)
        .sections.find((section) => section.id === 'exceptions')!
      expect(carriedContext.content).toBe('- 梦境设定（范围：本章）')
      expect(carriedContext.content.split('\n')).toHaveLength(1)
      expect(flow.consistency.listActiveExceptionsForChapter(ch1)).toEqual([
        { id: exceptionId, reason: '梦境设定', scope: 'chapter' }
      ])

      const committed = flow.chapterService.commit({ chapterId: ch1, revisionId: revision1 })
      expect(committed.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: revision1,
        consistencyStatus: 'ok',
        verifiedLedgerVersion: 1
      })
      expect(flow.ledgerVersion()).toBe(1)

      // A new revision of the same chapter also carries the active exception.
      const startedRevision = flow.chapterService.startRevision(ch1)
      const revision2 = startedRevision.revision!.id
      flow.provider.enqueue(blockerExtraction(flow.ids), {
        inputTokens: 45,
        outputTokens: 18
      })
      const secondAnalyzeJob = flow.analysisJobs.startAnalyze({
        chapterId: ch1,
        revisionId: revision2
      })
      const secondAnalyzeDone = await flow.waitForJob(secondAnalyzeJob.id)
      expect(secondAnalyzeDone.status).toBe('done')
      expect(secondAnalyzeDone.error).toBeUndefined()
      const secondView = flow.reviewService.getView(ch1)
      const revision2Issues = secondView.issues.filter(
        (issue) => issue.layer === 'L0' && issue.severity === 'blocker'
      )
      expect(revision2Issues).toHaveLength(1)
      expect(revision2Issues[0]).toMatchObject({
        status: 'exception',
        exceptionId,
        exceptionScope: 'chapter',
        resolutionReason: '梦境设定'
      })
      expect(flow.consistency.listOpenBlockers(ch1, revision2)).toEqual([])
      expect(
        flow.chapterService
          .previewContext(ch1)
          .sections.filter((section) => section.id === 'exceptions')
      ).toHaveLength(1)
      expect(
        flow.chapterService
          .previewContext(ch1)
          .sections.find((section) => section.id === 'exceptions')!.content
      ).toBe('- 梦境设定（范围：本章）')

      // Revoking reopens the current blocker and restores the commit gate.
      const revoked = flow.reviewService.revokeException(exceptionId)
      expect(
        revoked.issues.find((issue) => issue.id === revision2Issues[0].id)
      ).toMatchObject({
        status: 'open',
        exceptionId: null,
        exceptionScope: null,
        resolutionReason: null
      })
      const blocked = captureAppError(() =>
        flow.chapterService.commit({ chapterId: ch1, revisionId: revision2 })
      )
      expect(blocked.code).toBe('INVALID_INPUT')
      expect(blocked.message).toBe('本章存在未解决的硬冲突')

      // Re-analysis after revocation does not carry a revoked exception.
      flow.provider.enqueue(blockerExtraction(flow.ids), {
        inputTokens: 45,
        outputTokens: 18
      })
      const thirdAnalyzeJob = flow.analysisJobs.startAnalyze({
        chapterId: ch1,
        revisionId: revision2
      })
      const thirdAnalyzeDone = await flow.waitForJob(thirdAnalyzeJob.id)
      expect(thirdAnalyzeDone.status).toBe('done')
      expect(thirdAnalyzeDone.error).toBeUndefined()
      const openBlocker = flow.reviewService
        .getView(ch1)
        .issues.find(
          (issue) =>
            issue.layer === 'L0' && issue.severity === 'blocker' && issue.status === 'open'
        )!
      expect(openBlocker).toMatchObject({
        status: 'open',
        exceptionId: null,
        exceptionScope: null,
        resolutionReason: null
      })
      expect(
        flow.chapterService
          .previewContext(ch1)
          .sections.find((section) => section.id === 'exceptions')
      ).toBeUndefined()
      const stillBlocked = captureAppError(() =>
        flow.chapterService.commit({ chapterId: ch1, revisionId: revision2 })
      )
      expect(stillBlocked.message).toBe('本章存在未解决的硬冲突')

      // Re-excepting creates a new exception row, context note, and unblocks commit.
      const reExcepted = flow.reviewService.addException(openBlocker.id, '新理由', 'book')
      const newExceptionId = reExcepted.issues.find((issue) => issue.id === openBlocker.id)!
        .exceptionId!
      expect(newExceptionId).not.toBe(exceptionId)
      expect(readExceptions(flow.db)).toHaveLength(2)
      expect(readExceptions(flow.db).find((row) => row.id === exceptionId)?.revokedAt).not.toBeNull()
      expect(flow.consistency.listActiveExceptionsForChapter(ch1)).toEqual([
        { id: newExceptionId, reason: '新理由', scope: 'book' }
      ])
      const newContext = flow.chapterService
        .previewContext(ch1)
        .sections.find((section) => section.id === 'exceptions')!
      expect(newContext.content).toBe('- 新理由（范围：全书）')
      expect(newContext.content.split('\n')).toHaveLength(1)
      const recommitted = flow.chapterService.commit({ chapterId: ch1, revisionId: revision2 })
      expect(recommitted.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: revision2,
        consistencyStatus: 'ok',
        verifiedLedgerVersion: 2
      })
      expect(flow.ledgerVersion()).toBe(2)
    } finally {
      flow.dispose()
    }
  })

  it('keeps first-commit preview read-only and rebuilds dependencies without a change set', async () => {
    const flow = createM5Flow()
    try {
      const ch1 = flow.chapterIds[0]!
      const ch2 = flow.chapterIds[1]!
      const ch3 = flow.chapterIds[2]!

      const draft = flow.chapters.createDraft(
        ch1,
        { content: FIRST_COMMIT_CONTENT, summary: FIRST_SUMMARY },
        { model: FAKE_MODEL, promptVersionId: 'chapter.generate.v1', source: 'ai' }
      )
      const revisionId = draft.revision!.id
      expect(draft.revision).toMatchObject({
        status: 'draft',
        analysisStatus: 'none',
        content: FIRST_COMMIT_CONTENT
      })

      const previewSnapshot = snapshotDatabase(flow.db)
      const preview = flow.impactService.previewImpact(ch1, revisionId)
      expect(snapshotDatabase(flow.db)).toEqual(previewSnapshot)
      expect(preview).toEqual({
        chapterId: ch1,
        revisionId,
        summary: '首次定稿不会影响下游章节',
        items: []
      })
      expect({
        changeSets: countRows(flow.db, 'change_sets'),
        impactItems: countRows(flow.db, 'impact_items'),
        evidence: countRows(flow.db, 'impact_evidence'),
        dependencies: countRows(flow.db, 'fact_dependencies')
      }).toEqual({
        changeSets: 0,
        impactItems: 0,
        evidence: 0,
        dependencies: 0
      })

      flow.provider.enqueue(firstCommitExtraction(flow.ids), {
        inputTokens: 55,
        outputTokens: 22
      })
      const analyzeJob = flow.analysisJobs.startAnalyze({ chapterId: ch1, revisionId })
      const analyzeDone = await flow.waitForJob(analyzeJob.id)
      expect(analyzeDone.status).toBe('done')
      expect(analyzeDone.error).toBeUndefined()
      expect(flow.consistency.getAnalysis(ch1)).toMatchObject({
        chapterId: ch1,
        revisionId,
        status: 'ready',
        candidates: { total: 2, pending: 2, accepted: 0, rejected: 0 },
        issues: []
      })
      expect(readFacts(flow.db)).toEqual([])
      expect(flow.ledgerVersion()).toBe(0)

      const committed = flow.chapterService.commit({ chapterId: ch1, revisionId })
      expect(committed.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: revisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 1
      })
      expect(flow.ledgerVersion()).toBe(1)
      expect(countRows(flow.db, 'change_sets')).toBe(0)
      expect(countRows(flow.db, 'impact_items')).toBe(0)
      expect(countRows(flow.db, 'impact_evidence')).toBe(0)
      const facts = readFacts(flow.db)
      expect(facts.map((fact) => fact.predicate).sort()).toEqual(['has_ability', 'uses_ability'])
      expect(facts.every((fact) => fact.status === 'active')).toBe(true)
      expect(facts.every((fact) => fact.assertedInChapterId === ch1)).toBe(true)
      const hasFact = facts.find((fact) => fact.predicate === 'has_ability')!
      const usesFact = facts.find((fact) => fact.predicate === 'uses_ability')!
      const dependencies = readDependencies(flow.db)
      expect(dependencies).toHaveLength(1)
      expect(dependencies[0]).toMatchObject({
        fromFactId: usesFact.id,
        toFactId: hasFact.id,
        relation: 'requires',
        confidence: 1,
        source: 'rule',
        status: 'active'
      })
      const chapters = readChapters(flow.db)
      expect(chapters.find((row) => row.id === ch1)).toMatchObject({
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 1
      })
      expect(chapters.find((row) => row.id === ch2)).toMatchObject({
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 0
      })
      expect(chapters.find((row) => row.id === ch3)).toMatchObject({
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 0
      })
      expect(flow.impactService.getOverview()).toMatchObject({
        ledgerVersion: 1,
        staleChapters: [],
        changeSets: [],
        impactItems: []
      })

      expect(flow.impact.rebuildRuleDependencies()).toBe(1)
      expect(flow.impact.rebuildRuleDependencies()).toBe(1)
      const rebuiltDependencies = readDependencies(flow.db)
      expect(rebuiltDependencies).toHaveLength(1)
      expect(rebuiltDependencies[0]).toMatchObject({
        fromFactId: usesFact.id,
        toFactId: hasFact.id,
        relation: 'requires',
        confidence: 1,
        source: 'rule',
        status: 'active'
      })
    } finally {
      flow.dispose()
    }
  })
})
