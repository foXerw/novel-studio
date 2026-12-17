import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  type BlueprintDraft,
  type ChapterExtraction,
  type ChapterTime,
  type ChapterView,
  type ExtractedFact,
  type FactPredicate,
  type JobRecord,
  type StoryDoctorAiResult
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import {
  STORY_DOCTOR_PROMPT_VERSION_ID,
  STORY_DOCTOR_SYSTEM
} from '../ai/prompts'
import { FakeAiProvider } from '../ai/providers/fake'
import type { AiGenerationRequest } from '../ai/types'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { JobRunner } from '../jobs/jobRunner'
import { ProjectRegistry } from '../projects/registry'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { FactOverrideRepository } from '../repositories/factOverrideRepository'
import { ImpactRepository } from '../repositories/impactRepository'
import { StoryDoctorRepository } from '../repositories/storyDoctorRepository'
import { ChapterAnalysisJobService } from '../services/chapterAnalysisJobService'
import { ChapterAnalysisService } from '../services/chapterAnalysisService'
import { ChapterContextService } from '../services/chapterContext'
import { ChapterJobService } from '../services/chapterJobService'
import { ChapterService } from '../services/chapterService'
import { ExtractionService } from '../services/extractionService'
import { factSemanticKey } from '../services/impactAnalysis'
import { ImpactService } from '../services/impactService'
import { StoryDoctorJobService } from '../services/storyDoctorJobService'
import { StoryDoctorService } from '../services/storyDoctorService'

const FAKE_MODEL = 'fake-model'
const FAKE_PROVIDER_ID = 'fake-provider'

const PROJECT_TITLE = 'M7 故事医生与版本回滚流程'
const VOLUME1_TITLE = '第一卷 雨夜启程'

const FILLER = '雨落在无光之城的城墙上，少年听见影子低语。'

const STORY_ABILITY_QUOTE = '林昼在钟楼下睁开双眼，看见影子的低语。'
const STORY_CH2_USE_QUOTE = '林昼凭着灵视看穿了城门后的迷雾。'

const STORY_CH1_CONTENT = [STORY_ABILITY_QUOTE, FILLER.repeat(50)].join('\n\n')
const STORY_CH2_CONTENT = [STORY_CH2_USE_QUOTE, FILLER.repeat(50)].join('\n\n')
const STORY_CH1_SUMMARY = '第一章摘要：林昼在雨夜觉醒灵视。'
const STORY_CH2_SUMMARY = '第二章摘要：林昼凭灵视看穿城门迷雾。'

const STORY_MESSAGE = '林昼在第 1 章还没有学会灵视，请把这条能力设定从账本里移除。'
const STORY_INTERPRETATION = '作者认为第 1 章时林昼尚未学会灵视，应抑制该能力事实。'
const STORY_REASON = '第 1 章尚未学会灵视'
const STORY_EXPLANATION = '依据作者说明，第 1 章的能力事实与设定不符。'
const STORY_CONFIDENCE = 0.95
const OWN_MISMATCH_FIX = '修订本章正文使其与事实修正一致后重新定稿，或进行新的修正。'
const UNDO_RESOLUTION_REASON = '故事医生修正已撤销'
const EMPTY_CORRECTIONS_ERROR =
  '未能从当前账本中定位到需要修正的事实，请补充实体或章节信息后重试'
const INVALID_PROPOSAL_ERROR = '故事医生返回的修正提案无效，请重试'

const ROLLBACK_V1_ABILITY_QUOTE =
  'V1_MARKER 林昼在钟楼下睁开双眼，看见影子的低语。'
const ROLLBACK_V1_STATUS_QUOTE = 'V1_MARKER 他握紧青铜钥匙，心底保持警觉。'
const ROLLBACK_V1_CONTENT = [
  ROLLBACK_V1_ABILITY_QUOTE,
  ROLLBACK_V1_STATUS_QUOTE,
  FILLER.repeat(40)
].join('\n\n')
const ROLLBACK_V1_SUMMARY = '第一章第一版摘要：林昼在雨夜保持警觉。'

const ROLLBACK_V2_STATUS_QUOTE =
  'V2_MARKER 林昼在城门下屏住呼吸，神情变得坚定。'
const ROLLBACK_V2_CONTENT = [ROLLBACK_V2_STATUS_QUOTE, FILLER.repeat(40)].join('\n\n')
const ROLLBACK_V2_SUMMARY = '第一章第二版摘要：林昼在城门下变得坚定。'

const ROLLBACK_CH2_USE_QUOTE = 'V1_MARKER 林昼凭着灵视看穿了城门后的迷雾。'
const ROLLBACK_CH2_CONTENT = [ROLLBACK_CH2_USE_QUOTE, FILLER.repeat(40)].join('\n\n')
const ROLLBACK_CH2_SUMMARY = '第二章摘要：林昼凭灵视看穿城门迷雾。'

const DRAFT_META = {
  model: FAKE_MODEL,
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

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
    },
    {
      key: 'ability',
      type: 'ability',
      name: '灵视',
      aliases: [],
      summary: '林昼能看见影子痕迹的能力'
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
      title: VOLUME1_TITLE,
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
        }
      ]
    }
  ]
}

interface M7EntityIds {
  hero: string
  shadow: string
  city: string
  key: string
  ability: string
}

interface M7ChapterIds {
  c1: string
  c2: string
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

interface AuditRow {
  entityType: string
  entityId: string | null
  action: string
  actor: string
  reason: string | null
  beforeJson: string | null
  afterJson: string | null
  model: string | null
  promptVersionId: string | null
}

interface SummaryRow {
  id: string
  scope: string
  targetId: string
  level: number
  content: string
  sourceRevisionIdsJson: string | null
  version: number
  status: string
  model: string | null
}

/**
 * Real file-backed M7 stack: temp workspace, library DB (v3), project DB (v8),
 * approved 2-chapter blueprint (with a dedicated ability entity), registry,
 * repositories/services, a persisted job runner, and a fake AI provider behind
 * the real `resolveAi` injection point. Nothing reaches the network.
 */
interface M7Flow {
  projectId: string
  library: SqliteDatabase
  db: SqliteDatabase
  chapters: ChapterRepository
  consistency: ConsistencyRepository
  impact: ImpactRepository
  factOverrides: FactOverrideRepository
  storyDoctor: StoryDoctorRepository
  chapterService: ChapterService
  chapterJobs: ChapterJobService
  analysisJobs: ChapterAnalysisJobService
  impactService: ImpactService
  doctorService: StoryDoctorService
  doctorJobs: StoryDoctorJobService
  usage: UsageRepository
  provider: FakeAiProvider
  ids: M7EntityIds
  chapterIds: M7ChapterIds
  ledgerVersion(): number
  projectSchemaVersion(): number
  librarySchemaVersion(): number
  waitForJob(jobId: string): Promise<JobRecord>
  dispose(): void
}

function queryRows<T>(db: SqliteDatabase, sql: string, ...params: unknown[]): T[] {
  return db.prepare<unknown[], T>(sql).all(...params)
}

function queryRow<T>(
  db: SqliteDatabase,
  sql: string,
  ...params: unknown[]
): T | undefined {
  return db.prepare<unknown[], T>(sql).get(...params)
}

function countRows(db: SqliteDatabase, table: string): number {
  return (
    queryRow<{ count: number }>(db, `SELECT COUNT(*) AS count FROM ${table}`)?.count ??
    0
  )
}

function schemaVersion(db: SqliteDatabase): number {
  return (
    queryRow<{ version: number | null }>(
      db,
      'SELECT MAX(version) AS version FROM schema_migrations'
    )?.version ?? 0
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

function readAuditRows(db: SqliteDatabase): AuditRow[] {
  return queryRows<AuditRow>(
    db,
    `SELECT entity_type AS entityType, entity_id AS entityId, action, actor,
            reason, before_json AS beforeJson, after_json AS afterJson,
            model, prompt_version_id AS promptVersionId
     FROM audit_log ORDER BY rowid`
  )
}

function readChapterSummaries(db: SqliteDatabase, chapterId: string): SummaryRow[] {
  return queryRows<SummaryRow>(
    db,
    `SELECT id, scope, target_id AS targetId, level, content,
            source_revision_ids_json AS sourceRevisionIdsJson, version,
            status, model
     FROM summaries
     WHERE scope = 'chapter' AND target_id = ? AND level = 1
     ORDER BY rowid`,
    chapterId
  )
}

function snapshotTables(
  db: SqliteDatabase,
  tables: readonly string[]
): Record<string, Record<string, unknown>[]> {
  const snapshot: Record<string, Record<string, unknown>[]> = {}
  for (const table of tables) {
    snapshot[table] = queryRows<Record<string, unknown>>(
      db,
      `SELECT * FROM ${table} ORDER BY rowid`
    )
  }
  return snapshot
}

/** Preview read-only snapshot over every table a fact correction may touch. */
function snapshotPreviewState(flow: M7Flow): Record<string, unknown> {
  return {
    ...snapshotTables(flow.db, [
      'facts',
      'fact_reveals',
      'fact_overrides',
      'change_sets',
      'impact_items',
      'impact_evidence',
      'audit_log',
      'chapters',
      'chapter_revisions',
      'summaries',
      'fact_dependencies'
    ]),
    ledgerVersion: flow.ledgerVersion()
  }
}

/** Canon-preservation snapshot: chapter headers, revision rows, summaries. */
function snapshotCanonState(db: SqliteDatabase): Record<string, unknown> {
  return {
    chapters: queryRows<Record<string, unknown>>(
      db,
      `SELECT id, status, canon_revision_id AS canonRevisionId,
              summary_id AS summaryId, word_count AS wordCount
       FROM chapters ORDER BY "order"`
    ),
    revisions: queryRows<Record<string, unknown>>(
      db,
      'SELECT * FROM chapter_revisions ORDER BY rowid'
    ),
    summaries: queryRows<Record<string, unknown>>(
      db,
      'SELECT * FROM summaries ORDER BY rowid'
    )
  }
}

function storyDoctorUsage(flow: M7Flow) {
  return flow.usage.list(flow.projectId).filter((row) => row.feature === 'story_doctor')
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
    quote: STORY_ABILITY_QUOTE,
    confidence: 0.95,
    ...overrides
  }
}

function makeExtraction(
  facts: ExtractedFact[],
  chapterTime: ChapterTime
): ChapterExtraction {
  return {
    facts,
    events: [],
    knowledge: [],
    foreshadows: [],
    chapterTime
  }
}

function storyDoctorCh1Extraction(ids: M7EntityIds): ChapterExtraction {
  return makeExtraction(
    [
      makeFact(ids.hero, 'has_ability', {
        objectId: ids.ability,
        validFromTick: 10,
        validToTick: 16,
        timePrecision: 'exact',
        quote: STORY_ABILITY_QUOTE
      })
    ],
    { label: '雨夜', startTick: 10, endTick: 12 }
  )
}

function storyDoctorCh2Extraction(ids: M7EntityIds): ChapterExtraction {
  return makeExtraction(
    [
      makeFact(ids.hero, 'uses_ability', {
        objectId: ids.ability,
        validFromTick: 12,
        validToTick: 14,
        timePrecision: 'exact',
        quote: STORY_CH2_USE_QUOTE
      })
    ],
    { label: '入城', startTick: 12, endTick: 20 }
  )
}

function rollbackV1Extraction(ids: M7EntityIds): ChapterExtraction {
  return makeExtraction(
    [
      makeFact(ids.hero, 'has_ability', {
        objectId: ids.ability,
        validFromTick: 10,
        validToTick: 16,
        timePrecision: 'exact',
        quote: ROLLBACK_V1_ABILITY_QUOTE
      }),
      makeFact(ids.hero, 'status', {
        value: '警觉',
        quote: ROLLBACK_V1_STATUS_QUOTE
      })
    ],
    { label: '雨夜', startTick: 10, endTick: 12 }
  )
}

function rollbackV2Extraction(ids: M7EntityIds): ChapterExtraction {
  return makeExtraction(
    [
      makeFact(ids.hero, 'status', {
        value: '坚定',
        quote: ROLLBACK_V2_STATUS_QUOTE
      })
    ],
    { label: '雨夜', startTick: 10, endTick: 12 }
  )
}

function rollbackCh2Extraction(ids: M7EntityIds): ChapterExtraction {
  return makeExtraction(
    [
      makeFact(ids.hero, 'uses_ability', {
        objectId: ids.ability,
        validFromTick: 12,
        validToTick: 14,
        timePrecision: 'exact',
        quote: ROLLBACK_CH2_USE_QUOTE
      })
    ],
    { label: '入城', startTick: 12, endTick: 20 }
  )
}

function storyDoctorSuppressResponse(
  chapterId: string,
  factId: string,
  reason: string = STORY_REASON
): StoryDoctorAiResult {
  return {
    interpretation: STORY_INTERPRETATION,
    corrections: [
      {
        action: 'suppress',
        chapterId,
        factId,
        reason,
        explanation: STORY_EXPLANATION,
        confidence: STORY_CONFIDENCE
      }
    ]
  }
}

/** Polls the persisted job row until a terminal state with a bounded wait. */
async function waitForJob(
  runner: JobRunner,
  jobId: string,
  timeoutMs = 5000
): Promise<JobRecord> {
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
  flow: M7Flow,
  chapterId: string,
  draft: { content: string; summary: string },
  extraction: ChapterExtraction
): Promise<{ revisionId: string; view: ChapterView }> {
  flow.provider.enqueue(draft, { inputTokens: 100, outputTokens: 50 })
  flow.provider.enqueue(extraction, { inputTokens: 60, outputTokens: 20 })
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

/** Runs one Story Doctor proposal job behind the real job service. */
async function runStoryDoctorJob(
  flow: M7Flow,
  message: string,
  response: StoryDoctorAiResult,
  usage: { inputTokens: number; outputTokens: number; cachedTokens?: number }
): Promise<{
  job: JobRecord
  done: JobRecord
  request: AiGenerationRequest<unknown>
}> {
  const callsBefore = flow.provider.calls.length
  flow.provider.enqueue(response, usage)
  const job = flow.doctorJobs.startProposal({ message })
  const done = await flow.waitForJob(job.id)
  const request = flow.provider.calls[callsBefore]
  if (request === undefined) {
    throw new Error('故事医生未调用 FakeAiProvider')
  }
  return { job, done, request }
}

function createM7Flow(): M7Flow {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m7-flow-'))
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
      title: PROJECT_TITLE,
      permissionMode: 'director',
      reviewPreset: 'standard'
    })
    registry.open(project.id)
    const active = registry.getActive()
    if (active === null) {
      throw new Error('M7 流程夹具：项目未打开')
    }
    const db = active.db
    const projectId = active.summary.id

    // The approved 2-chapter blueprint is the whole plan;
    // `ChapterService.list` materializes it. The fixture never calls AI for it.
    const blueprint = new BlueprintRepository(db)
    const saved = blueprint.saveDraft(APPROVED_BLUEPRINT)
    for (const anchor of saved.anchors) {
      if (anchor.hardness === 'must') {
        blueprint.approveAnchor(anchor.id)
      }
    }
    const approved = blueprint.approve()
    if (!approved.approved) {
      throw new Error('M7 流程夹具：蓝图未批准')
    }
    const entityId = (name: string): string => {
      const entity = approved.entities.find((candidate) => candidate.name === name)
      if (entity === undefined) {
        throw new Error(`M7 流程夹具：缺少实体 ${name}`)
      }
      return entity.id
    }
    const ids: M7EntityIds = {
      hero: entityId('林昼'),
      shadow: entityId('影'),
      city: entityId('无光之城'),
      key: entityId('青铜钥匙'),
      ability: entityId('灵视')
    }

    const chapters = new ChapterRepository(db)
    const consistency = new ConsistencyRepository(db)
    const impact = new ImpactRepository(db)
    const factOverrides = new FactOverrideRepository(db)
    const storyDoctor = new StoryDoctorRepository(db)
    const usage = new UsageRepository(library)
    const runner = new JobRunner(db)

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
    const impactService = new ImpactService({ chapters, impact })
    const doctorService = new StoryDoctorService({
      projectId,
      chapters,
      doctor: storyDoctor,
      facts: factOverrides
    })
    const doctorJobs = new StoryDoctorJobService({
      projectId,
      doctorService,
      jobs: runner,
      usage,
      resolveAi
    })

    const chapterList = chapterService.list()
    if (chapterList.length !== 2) {
      throw new Error('M7 流程夹具：蓝图应物化 2 章')
    }
    const byOrder = new Map(chapterList.map((chapter) => [chapter.order, chapter]))
    const requireChapter = (order: number) => {
      const chapter = byOrder.get(order)
      if (chapter === undefined) {
        throw new Error(`M7 流程夹具：缺少第 ${order} 章`)
      }
      return chapter
    }
    const c1 = requireChapter(1)
    const c2 = requireChapter(2)

    return {
      projectId,
      library,
      db,
      chapters,
      consistency,
      impact,
      factOverrides,
      storyDoctor,
      chapterService,
      chapterJobs,
      analysisJobs,
      impactService,
      doctorService,
      doctorJobs,
      usage,
      provider,
      ids,
      chapterIds: { c1: c1.id, c2: c2.id },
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

describe('M7 story doctor and rollback flow with a fake provider', () => {
  it('runs Story Doctor proposals through jobs, preview, apply, undo, reject, and AI failure paths without touching canon', async () => {
    const flow = createM7Flow()
    try {
      expect(flow.librarySchemaVersion()).toBe(4)
      expect(flow.projectSchemaVersion()).toBe(8)
      expect(STORY_DOCTOR_PROMPT_VERSION_ID).toBe('story.doctor.v1')
      const ch1 = flow.chapterIds.c1
      const ch2 = flow.chapterIds.c2

      // No canon chapter yet: Story Doctor rejects before any job row is written.
      const noCanonJobError = captureAppError(() =>
        flow.doctorJobs.startProposal({ message: '移除林昼的灵视设定。' })
      )
      expect(noCanonJobError).toBeInstanceOf(AppError)
      expect(noCanonJobError.code).toBe('INVALID_INPUT')
      expect(noCanonJobError.message).toBe('尚无已定稿章节，无法使用故事医生')
      const noCanonDirectError = captureAppError(() => flow.doctorService.assertProposable())
      expect(noCanonDirectError.code).toBe('INVALID_INPUT')
      expect(noCanonDirectError.message).toBe('尚无已定稿章节，无法使用故事医生')
      expect(countRows(flow.db, 'jobs')).toBe(0)
      expect(countRows(flow.db, 'story_doctor_runs')).toBe(0)
      expect(flow.provider.calls).toHaveLength(0)

      // Canon chapter 1 owns has_ability 灵视; chapter 2 uses it downstream.
      const ch1Commit = await generateAndCommit(
        flow,
        ch1,
        { content: STORY_CH1_CONTENT, summary: STORY_CH1_SUMMARY },
        storyDoctorCh1Extraction(flow.ids)
      )
      const ch2Commit = await generateAndCommit(
        flow,
        ch2,
        { content: STORY_CH2_CONTENT, summary: STORY_CH2_SUMMARY },
        storyDoctorCh2Extraction(flow.ids)
      )
      expect(ch1Commit.view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: ch1Commit.revisionId,
        consistencyStatus: 'ok'
      })
      expect(ch2Commit.view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: ch2Commit.revisionId,
        consistencyStatus: 'ok'
      })
      expect(flow.ledgerVersion()).toBe(2)

      const initialFacts = readFacts(flow.db)
      const ch1AbilityFact = initialFacts.find(
        (fact) => fact.assertedInChapterId === ch1 && fact.predicate === 'has_ability'
      )!
      const ch2UseFact = initialFacts.find(
        (fact) => fact.assertedInChapterId === ch2 && fact.predicate === 'uses_ability'
      )!
      expect(ch1AbilityFact).toMatchObject({
        subjectId: flow.ids.hero,
        objectId: flow.ids.ability,
        valueJson: null,
        validFromTick: 10,
        validToTick: 16,
        timePrecision: 'exact',
        sourceQuote: STORY_ABILITY_QUOTE,
        status: 'active'
      })
      expect(ch2UseFact).toMatchObject({
        subjectId: flow.ids.hero,
        objectId: flow.ids.ability,
        validFromTick: 12,
        validToTick: 14,
        sourceQuote: STORY_CH2_USE_QUOTE,
        status: 'active'
      })
      const ch1AbilityFactId = ch1AbilityFact.id
      const ch2UseFactId = ch2UseFact.id
      expect(readDependencies(flow.db)).toEqual([
        {
          fromFactId: ch2UseFactId,
          toFactId: ch1AbilityFactId,
          relation: 'requires',
          confidence: 1,
          source: 'rule',
          status: 'active'
        }
      ])

      const canonBaseline = snapshotCanonState(flow.db)

      // --- Proposal job: persisted story_doctor job + usage + prompt safety ---
      const callsBeforeProposal = flow.provider.calls.length
      const firstResponse = storyDoctorSuppressResponse(ch1, ch1AbilityFactId)
      const {
        job: firstJob,
        done: firstDone,
        request: firstRequest
      } = await runStoryDoctorJob(flow, STORY_MESSAGE, firstResponse, {
        inputTokens: 120,
        outputTokens: 30,
        cachedTokens: 5
      })
      expect(flow.provider.calls).toHaveLength(callsBeforeProposal + 1)
      expect(firstJob).toMatchObject({
        type: 'story_doctor',
        status: 'queued',
        progress: 0
      })
      expect(JSON.parse(firstJob.inputJson ?? 'null')).toEqual({ message: STORY_MESSAGE })
      expect(
        queryRow<{
          type: string
          target_type: string | null
          target_id: string | null
        }>(
          flow.db,
          'SELECT type, target_type, target_id FROM jobs WHERE id = ?',
          firstJob.id
        )
      ).toEqual({
        type: 'story_doctor',
        target_type: 'project',
        target_id: flow.projectId
      })
      expect(firstDone).toMatchObject({
        id: firstJob.id,
        type: 'story_doctor',
        status: 'done',
        progress: 1
      })
      expect(firstDone.error).toBeUndefined()
      const firstOutput = JSON.parse(firstDone.outputJson ?? 'null') as { runId: string }
      expect(firstOutput).toEqual({ runId: expect.any(String) })
      const runId = firstOutput.runId

      expect(firstRequest.model).toBe(FAKE_MODEL)
      expect(firstRequest.system).toBe(STORY_DOCTOR_SYSTEM)
      expect(firstRequest.maxTokens).toBe(3000)
      expect(firstRequest.schema.safeParse(firstResponse).success).toBe(true)
      const prompt = firstRequest.prompt
      expect(prompt).toContain('## 作者的话')
      expect(prompt).toContain(STORY_MESSAGE)
      expect(prompt).toContain('## 实体列表')
      expect(prompt).toContain(`- ${flow.ids.hero}｜林昼（character；别名：影子少年）`)
      expect(prompt).toContain(`- ${flow.ids.ability}｜灵视（ability）`)
      expect(prompt).toContain(`（id：${ch1}）`)
      expect(prompt).toContain(`（id：${ch2}）`)
      expect(prompt).toContain(`[${ch1AbilityFactId}] 林昼 拥有能力：灵视`)
      expect(prompt).toContain('林昼')
      expect(prompt).toContain('灵视')
      expect(prompt).not.toContain(FILLER)
      expect(prompt).not.toContain(STORY_ABILITY_QUOTE)
      expect(prompt).not.toContain(STORY_CH2_USE_QUOTE)

      const usageAfterFirst = storyDoctorUsage(flow)
      expect(usageAfterFirst).toHaveLength(1)
      expect(usageAfterFirst[0]).toMatchObject({
        projectId: flow.projectId,
        feature: 'story_doctor',
        providerId: FAKE_PROVIDER_ID,
        model: FAKE_MODEL,
        inputTokens: 120,
        outputTokens: 30,
        cachedTokens: 5
      })

      const rawRun = queryRow<{
        id: string
        message: string
        interpretation: string
        status: string
        model: string | null
        prompt_version_id: string | null
        input_tokens: number
        output_tokens: number
        resolved_at: string | null
      }>(
        flow.db,
        `SELECT id, message, interpretation, status, model, prompt_version_id,
                input_tokens, output_tokens, resolved_at
         FROM story_doctor_runs WHERE id = ?`,
        runId
      )
      expect(rawRun).toMatchObject({
        id: runId,
        message: STORY_MESSAGE,
        interpretation: STORY_INTERPRETATION,
        status: 'proposed',
        model: FAKE_MODEL,
        prompt_version_id: 'story.doctor.v1',
        input_tokens: 120,
        output_tokens: 30,
        resolved_at: null
      })
      const rawProposal = queryRow<{
        id: string
        chapter_id: string
        action: string
        fact_id: string | null
        payload_json: string
        reason: string
        explanation: string
        confidence: number
        status: string
        override_id: string | null
        change_set_id: string | null
        resolved_at: string | null
      }>(
        flow.db,
        `SELECT id, chapter_id, action, fact_id, payload_json, reason,
                explanation, confidence, status, override_id, change_set_id,
                resolved_at
         FROM fact_corrections WHERE run_id = ?`,
        runId
      )
      expect(rawProposal).toMatchObject({
        chapter_id: ch1,
        action: 'suppress',
        fact_id: ch1AbilityFactId,
        payload_json: '{}',
        reason: STORY_REASON,
        explanation: STORY_EXPLANATION,
        confidence: STORY_CONFIDENCE,
        status: 'proposed',
        override_id: null,
        change_set_id: null,
        resolved_at: null
      })
      const proposalId = rawProposal!.id

      // --- Runs list, read-only preview, and view mapping ---
      const runs = flow.doctorService.listRuns()
      expect(runs).toHaveLength(1)
      expect(runs[0]).toMatchObject({
        id: runId,
        message: STORY_MESSAGE,
        interpretation: STORY_INTERPRETATION,
        status: 'proposed',
        model: FAKE_MODEL,
        promptVersionId: 'story.doctor.v1',
        inputTokens: 120,
        outputTokens: 30,
        proposalCount: 1,
        resolvedAt: null
      })
      expect(runs[0]!.createdAt).toEqual(expect.any(String))

      const previewBaseline = snapshotPreviewState(flow)
      const previewDetail = flow.doctorService.getRun(runId)
      expect(snapshotPreviewState(flow)).toEqual(previewBaseline)
      expect(snapshotCanonState(flow.db)).toEqual(canonBaseline)
      expect(previewDetail).toMatchObject({
        id: runId,
        message: STORY_MESSAGE,
        interpretation: STORY_INTERPRETATION,
        status: 'proposed',
        model: FAKE_MODEL,
        promptVersionId: 'story.doctor.v1',
        inputTokens: 120,
        outputTokens: 30,
        proposalCount: 1,
        resolvedAt: null
      })
      expect(previewDetail.proposals).toHaveLength(1)
      const previewProposal = previewDetail.proposals[0]!
      expect(previewProposal).toMatchObject({
        id: proposalId,
        runId,
        chapterId: ch1,
        chapterTitle: '第一章 雨夜',
        chapterOrder: 1,
        action: 'suppress',
        targetFactId: ch1AbilityFactId,
        targetFactLabel: '林昼 拥有能力：灵视',
        patch: null,
        assertion: null,
        reason: STORY_REASON,
        explanation: STORY_EXPLANATION,
        confidence: STORY_CONFIDENCE,
        status: 'proposed',
        overrideId: null,
        changeSetId: null,
        resolvedAt: null
      })
      expect(previewProposal.createdAt).toEqual(expect.any(String))

      const expectedOwnMismatchReason =
        '正文与作者修正不一致：正文仍支持「林昼 拥有能力：灵视」，账本已按修正更新。'
      const expectedDownstreamReason =
        '第1章《第一章 雨夜》的修订使事实「林昼 拥有能力：灵视」不再成立；第2章《第二章 无光之城》仍依赖它（林昼 使用能力：灵视）。'
      const expectedDownstreamFix =
        '修订第2章《第二章 无光之城》以消除对该事实的依赖，或驳回该影响项、标为例外。'
      expect(previewDetail.impacts).toHaveLength(2)
      const ownPreview = previewDetail.impacts.find(
        (item) => item.targetChapterId === ch1
      )
      const downstreamPreview = previewDetail.impacts.find(
        (item) => item.targetChapterId === ch2
      )
      expect(ownPreview).toEqual({
        targetChapterId: ch1,
        targetChapterTitle: '第一章 雨夜',
        targetChapterOrder: 1,
        severity: 'high',
        reason: expectedOwnMismatchReason,
        suggestedFix: OWN_MISMATCH_FIX,
        evidence: [
          { evidenceType: 'fact', evidenceId: ch1AbilityFactId, quote: STORY_ABILITY_QUOTE },
          { evidenceType: 'chapter', evidenceId: ch1, quote: null }
        ]
      })
      expect(downstreamPreview).toEqual({
        targetChapterId: ch2,
        targetChapterTitle: '第二章 无光之城',
        targetChapterOrder: 2,
        severity: 'blocker',
        reason: expectedDownstreamReason,
        suggestedFix: expectedDownstreamFix,
        evidence: [
          { evidenceType: 'fact', evidenceId: ch1AbilityFactId, quote: STORY_ABILITY_QUOTE },
          { evidenceType: 'fact', evidenceId: ch2UseFactId, quote: STORY_CH2_USE_QUOTE },
          { evidenceType: 'chapter', evidenceId: ch2, quote: null }
        ]
      })

      // --- Apply: ledger correction + override + change set + impacts only ---
      const applied = flow.doctorService.applyRun(runId)
      expect(applied).toMatchObject({
        id: runId,
        status: 'applied',
        resolvedAt: expect.any(String),
        proposalCount: 1
      })
      expect(applied.impacts).toEqual([])
      const appliedProposal = applied.proposals[0]!
      expect(appliedProposal).toMatchObject({
        id: proposalId,
        status: 'applied',
        resolvedAt: expect.any(String),
        targetFactId: ch1AbilityFactId,
        targetFactLabel: '林昼 拥有能力：灵视'
      })
      expect(appliedProposal.overrideId).toEqual(expect.any(String))
      expect(appliedProposal.changeSetId).toEqual(expect.any(String))
      expect(appliedProposal.resolvedAt).not.toBeNull()
      const overrideId = appliedProposal.overrideId!
      const changeSetId = appliedProposal.changeSetId!

      const appliedDetail = flow.doctorService.getRun(runId)
      expect(appliedDetail.status).toBe('applied')
      expect(appliedDetail.impacts).toEqual([])

      const factsAfterApply = readFacts(flow.db)
      expect(factsAfterApply.find((fact) => fact.id === ch1AbilityFactId)).toMatchObject({
        status: 'retconned',
        supersededById: null
      })
      expect(factsAfterApply.find((fact) => fact.id === ch2UseFactId)).toMatchObject({
        status: 'active'
      })
      expect(factsAfterApply.filter((fact) => fact.status === 'active')).toHaveLength(1)

      const expectedMatchKey = factSemanticKey({
        subjectId: flow.ids.hero,
        predicate: 'has_ability',
        objectId: flow.ids.ability,
        value: null
      })
      const overridesAfterApply = readOverrides(flow.db)
      expect(overridesAfterApply).toHaveLength(1)
      expect(overridesAfterApply[0]).toMatchObject({
        id: overrideId,
        chapterId: ch1,
        revisionId: null,
        targetFactId: ch1AbilityFactId,
        matchKey: expectedMatchKey,
        action: 'suppress',
        payloadJson: null,
        scope: 'chapter',
        reason: STORY_REASON,
        status: 'active',
        createdBy: 'user'
      })

      const changeSetsAfterApply = readChangeSets(flow.db)
      expect(changeSetsAfterApply).toHaveLength(1)
      expect(changeSetsAfterApply[0]).toMatchObject({
        id: changeSetId,
        scope: 'fact',
        targetId: ch1AbilityFactId,
        baseRevisionId: null,
        newRevisionId: null,
        status: 'ready',
        summary: '事实修正：抑制事实「林昼 拥有能力：灵视」',
        appliedAt: null
      })

      const impactItemsAfterApply = readImpactItems(flow.db)
      expect(impactItemsAfterApply).toHaveLength(2)
      const ownImpact = impactItemsAfterApply.find((item) => item.targetId === ch1)!
      const downstreamImpact = impactItemsAfterApply.find((item) => item.targetId === ch2)!
      expect(ownImpact).toMatchObject({
        changeSetId,
        targetType: 'chapter',
        targetId: ch1,
        severity: 'high',
        reason: expectedOwnMismatchReason,
        suggestedFix: OWN_MISMATCH_FIX,
        autoFixable: 1,
        status: 'pending',
        resolutionReason: null,
        resolvedAt: null
      })
      expect(downstreamImpact).toMatchObject({
        changeSetId,
        targetType: 'chapter',
        targetId: ch2,
        severity: 'blocker',
        reason: expectedDownstreamReason,
        suggestedFix: expectedDownstreamFix,
        autoFixable: 1,
        status: 'pending',
        resolutionReason: null,
        resolvedAt: null
      })
      expect(ownImpact.id).not.toBe(downstreamImpact.id)

      const evidenceAfterApply = readEvidence(flow.db)
      expect(
        evidenceAfterApply.filter((row) => row.impactItemId === ownImpact.id)
      ).toEqual([
        {
          impactItemId: ownImpact.id,
          evidenceType: 'fact',
          evidenceId: ch1AbilityFactId,
          quote: STORY_ABILITY_QUOTE
        },
        {
          impactItemId: ownImpact.id,
          evidenceType: 'chapter',
          evidenceId: ch1,
          quote: null
        }
      ])
      expect(
        evidenceAfterApply.filter((row) => row.impactItemId === downstreamImpact.id)
      ).toEqual([
        {
          impactItemId: downstreamImpact.id,
          evidenceType: 'fact',
          evidenceId: ch1AbilityFactId,
          quote: STORY_ABILITY_QUOTE
        },
        {
          impactItemId: downstreamImpact.id,
          evidenceType: 'fact',
          evidenceId: ch2UseFactId,
          quote: STORY_CH2_USE_QUOTE
        },
        {
          impactItemId: downstreamImpact.id,
          evidenceType: 'chapter',
          evidenceId: ch2,
          quote: null
        }
      ])

      expect(flow.ledgerVersion()).toBe(3)
      expect(readDependencies(flow.db)).toEqual([])
      expect(snapshotCanonState(flow.db)).toEqual(canonBaseline)

      const factAuditsAfterApply = readAuditRows(flow.db).filter(
        (row) => row.entityType === 'fact'
      )
      expect(factAuditsAfterApply).toHaveLength(1)
      expect(factAuditsAfterApply[0]).toMatchObject({
        entityType: 'fact',
        entityId: ch1AbilityFactId,
        action: 'update',
        actor: 'user',
        reason: STORY_REASON,
        model: null,
        promptVersionId: null
      })
      expect(JSON.parse(factAuditsAfterApply[0]!.afterJson ?? 'null')).toEqual({
        overrideId,
        action: 'suppress',
        matchKey: expectedMatchKey
      })

      const appliedOverview = flow.impactService.getOverview()
      expect(appliedOverview.ledgerVersion).toBe(3)
      expect(appliedOverview.changeSets.find((row) => row.id === changeSetId)).toMatchObject({
        id: changeSetId,
        scope: 'fact',
        targetId: ch1AbilityFactId,
        status: 'ready',
        counts: { total: 2, pending: 2, applied: 0, dismissed: 0, exception: 0 }
      })

      // --- Undo: restore fact, revoke override, dismiss change set + impacts ---
      const undone = flow.doctorService.undoRun(runId)
      expect(undone).toMatchObject({
        id: runId,
        status: 'undone',
        resolvedAt: expect.any(String),
        proposalCount: 1
      })
      expect(undone.impacts).toEqual([])
      expect(undone.proposals).toHaveLength(1)
      expect(undone.proposals[0]).toMatchObject({
        id: proposalId,
        status: 'undone',
        overrideId,
        changeSetId,
        resolvedAt: expect.any(String)
      })
      expect(undone.proposals[0]!.resolvedAt).not.toBeNull()
      expect(
        queryRow<{ status: string; resolved_at: string | null }>(
          flow.db,
          'SELECT status, resolved_at FROM story_doctor_runs WHERE id = ?',
          runId
        )
      ).toMatchObject({ status: 'undone', resolved_at: expect.any(String) })
      expect(
        queryRow<{ status: string; resolved_at: string | null }>(
          flow.db,
          'SELECT status, resolved_at FROM fact_corrections WHERE id = ?',
          proposalId
        )
      ).toMatchObject({ status: 'undone', resolved_at: expect.any(String) })

      const factsAfterUndo = readFacts(flow.db)
      expect(factsAfterUndo.find((fact) => fact.id === ch1AbilityFactId)).toMatchObject({
        status: 'active',
        supersededById: null
      })
      expect(factsAfterUndo.find((fact) => fact.id === ch2UseFactId)).toMatchObject({
        status: 'active'
      })
      expect(factsAfterUndo.filter((fact) => fact.status === 'active')).toHaveLength(2)

      const overridesAfterUndo = readOverrides(flow.db)
      expect(overridesAfterUndo).toHaveLength(1)
      expect(overridesAfterUndo[0]).toMatchObject({
        id: overrideId,
        status: 'revoked'
      })

      const changeSetsAfterUndo = readChangeSets(flow.db)
      expect(changeSetsAfterUndo).toHaveLength(1)
      expect(changeSetsAfterUndo[0]).toMatchObject({
        id: changeSetId,
        scope: 'fact',
        targetId: ch1AbilityFactId,
        status: 'dismissed'
      })

      const impactItemsAfterUndo = readImpactItems(flow.db)
      expect(impactItemsAfterUndo).toHaveLength(2)
      for (const item of impactItemsAfterUndo) {
        expect(item).toMatchObject({
          changeSetId,
          status: 'dismissed',
          resolutionReason: UNDO_RESOLUTION_REASON,
          resolvedAt: expect.any(String)
        })
        expect(item.resolvedAt).not.toBeNull()
      }
      expect(readEvidence(flow.db)).toHaveLength(5)
      expect(flow.ledgerVersion()).toBe(4)
      expect(readDependencies(flow.db)).toEqual([
        {
          fromFactId: ch2UseFactId,
          toFactId: ch1AbilityFactId,
          relation: 'requires',
          confidence: 1,
          source: 'rule',
          status: 'active'
        }
      ])

      const factAuditsAfterUndo = readAuditRows(flow.db).filter(
        (row) => row.entityType === 'fact'
      )
      expect(factAuditsAfterUndo.map((row) => row.action)).toEqual(['update', 'rollback'])
      const rollbackAudit = factAuditsAfterUndo[1]!
      expect(rollbackAudit).toMatchObject({
        entityType: 'fact',
        entityId: ch1AbilityFactId,
        action: 'rollback',
        actor: 'user',
        reason: UNDO_RESOLUTION_REASON,
        model: null,
        promptVersionId: null
      })
      expect(JSON.parse(rollbackAudit.afterJson ?? 'null')).toEqual({
        overrideId,
        changeSetId,
        action: 'suppress'
      })
      expect(snapshotCanonState(flow.db)).toEqual(canonBaseline)

      const secondUndoError = captureAppError(() => flow.doctorService.undoRun(runId))
      expect(secondUndoError).toBeInstanceOf(AppError)
      expect(secondUndoError.code).toBe('INVALID_INPUT')
      expect(secondUndoError.message).toBe('只能撤销已应用的提案')
      expect(flow.ledgerVersion()).toBe(4)

      // --- Second proposal rejected without ledger/change-set changes ---
      const rejectBaseline = {
        ledgerVersion: flow.ledgerVersion(),
        facts: readFacts(flow.db),
        overrides: readOverrides(flow.db),
        changeSets: readChangeSets(flow.db),
        impactItems: readImpactItems(flow.db),
        impactEvidence: readEvidence(flow.db),
        factDependencies: readDependencies(flow.db),
        audits: readAuditRows(flow.db),
        canon: snapshotCanonState(flow.db)
      }
      const secondReason = '第二次移除提案'
      const {
        done: secondDone,
        request: secondRequest
      } = await runStoryDoctorJob(
        flow,
        '再次移除林昼的灵视设定。',
        storyDoctorSuppressResponse(ch1, ch1AbilityFactId, secondReason),
        { inputTokens: 40, outputTokens: 10 }
      )
      expect(secondDone).toMatchObject({
        type: 'story_doctor',
        status: 'done',
        progress: 1
      })
      expect(secondDone.error).toBeUndefined()
      expect(secondRequest.prompt).toContain('再次移除林昼的灵视设定。')
      const secondOutput = JSON.parse(secondDone.outputJson ?? 'null') as { runId: string }
      expect(secondOutput).toEqual({ runId: expect.any(String) })
      const secondRunId = secondOutput.runId
      expect(secondRunId).not.toBe(runId)
      expect(storyDoctorUsage(flow)).toHaveLength(2)

      const runsBeforeReject = flow.doctorService.listRuns()
      expect(runsBeforeReject).toHaveLength(2)
      expect(runsBeforeReject.find((run) => run.id === secondRunId)).toMatchObject({
        status: 'proposed',
        proposalCount: 1,
        resolvedAt: null
      })
      expect(runsBeforeReject.find((run) => run.id === runId)).toMatchObject({
        status: 'undone'
      })

      const rejected = flow.doctorService.rejectRun(secondRunId)
      expect(rejected).toMatchObject({
        id: secondRunId,
        status: 'rejected',
        resolvedAt: expect.any(String),
        proposalCount: 1
      })
      expect(rejected.impacts).toEqual([])
      expect(rejected.proposals).toHaveLength(1)
      expect(rejected.proposals[0]).toMatchObject({
        chapterId: ch1,
        chapterTitle: '第一章 雨夜',
        chapterOrder: 1,
        action: 'suppress',
        targetFactId: ch1AbilityFactId,
        targetFactLabel: '林昼 拥有能力：灵视',
        reason: secondReason,
        status: 'rejected',
        overrideId: null,
        changeSetId: null,
        resolvedAt: expect.any(String)
      })
      expect(rejected.proposals[0]!.resolvedAt).not.toBeNull()
      expect(
        queryRow<{ status: string; resolved_at: string | null }>(
          flow.db,
          'SELECT status, resolved_at FROM story_doctor_runs WHERE id = ?',
          secondRunId
        )
      ).toMatchObject({ status: 'rejected', resolved_at: expect.any(String) })
      expect(
        queryRow<{
          status: string
          resolved_at: string | null
          override_id: string | null
          change_set_id: string | null
        }>(
          flow.db,
          'SELECT status, resolved_at, override_id, change_set_id FROM fact_corrections WHERE run_id = ?',
          secondRunId
        )
      ).toMatchObject({
        status: 'rejected',
        resolved_at: expect.any(String),
        override_id: null,
        change_set_id: null
      })
      expect({
        ledgerVersion: flow.ledgerVersion(),
        facts: readFacts(flow.db),
        overrides: readOverrides(flow.db),
        changeSets: readChangeSets(flow.db),
        impactItems: readImpactItems(flow.db),
        impactEvidence: readEvidence(flow.db),
        factDependencies: readDependencies(flow.db),
        audits: readAuditRows(flow.db),
        canon: snapshotCanonState(flow.db)
      }).toEqual(rejectBaseline)
      const runsAfterReject = flow.doctorService.listRuns()
      expect(runsAfterReject.find((run) => run.id === secondRunId)?.status).toBe(
        'rejected'
      )
      expect(runsAfterReject.find((run) => run.id === runId)?.status).toBe('undone')

      // --- Invalid AI output: error job, usage recorded, no run persisted ---
      const invalidBaseline = {
        ledgerVersion: flow.ledgerVersion(),
        facts: readFacts(flow.db),
        overrides: readOverrides(flow.db),
        changeSets: readChangeSets(flow.db),
        impactItems: readImpactItems(flow.db),
        impactEvidence: readEvidence(flow.db),
        factDependencies: readDependencies(flow.db),
        audits: readAuditRows(flow.db),
        canon: snapshotCanonState(flow.db)
      }
      expect(countRows(flow.db, 'story_doctor_runs')).toBe(2)
      expect(countRows(flow.db, 'fact_corrections')).toBe(2)

      const emptyResult = await runStoryDoctorJob(
        flow,
        '检查账本中是否有多余设定。',
        { interpretation: '当前账本没有可修正的事实。', corrections: [] },
        { inputTokens: 30, outputTokens: 10 }
      )
      expect(emptyResult.job).toMatchObject({ type: 'story_doctor', status: 'queued' })
      expect(emptyResult.done).toMatchObject({
        type: 'story_doctor',
        status: 'error'
      })
      expect(emptyResult.done.error).toBe(EMPTY_CORRECTIONS_ERROR)
      expect(emptyResult.done.outputJson).toBeUndefined()
      expect(emptyResult.request.prompt).toContain('检查账本中是否有多余设定。')
      expect(countRows(flow.db, 'story_doctor_runs')).toBe(2)
      expect(countRows(flow.db, 'fact_corrections')).toBe(2)
      expect(storyDoctorUsage(flow)).toHaveLength(3)
      expect(storyDoctorUsage(flow)).toContainEqual(
        expect.objectContaining({
          projectId: flow.projectId,
          feature: 'story_doctor',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 30,
          outputTokens: 10,
          cachedTokens: 0
        })
      )

      const invalidRefResult = await runStoryDoctorJob(
        flow,
        '把不存在的事实移除。',
        {
          interpretation: '试图引用不存在的事实。',
          corrections: [
            {
              action: 'suppress',
              chapterId: ch1,
              factId: 'missing-fact-id',
              reason: '引用不存在的事实',
              explanation: '测试无效引用',
              confidence: 0.5
            }
          ]
        },
        { inputTokens: 25, outputTokens: 8 }
      )
      expect(invalidRefResult.job).toMatchObject({
        type: 'story_doctor',
        status: 'queued'
      })
      expect(invalidRefResult.done).toMatchObject({
        type: 'story_doctor',
        status: 'error'
      })
      expect(invalidRefResult.done.error).toBe(INVALID_PROPOSAL_ERROR)
      expect(invalidRefResult.done.outputJson).toBeUndefined()
      expect(invalidRefResult.request.prompt).toContain('把不存在的事实移除。')
      expect(countRows(flow.db, 'story_doctor_runs')).toBe(2)
      expect(countRows(flow.db, 'fact_corrections')).toBe(2)
      expect(storyDoctorUsage(flow)).toHaveLength(4)
      expect(storyDoctorUsage(flow)).toContainEqual(
        expect.objectContaining({
          projectId: flow.projectId,
          feature: 'story_doctor',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 25,
          outputTokens: 8,
          cachedTokens: 0
        })
      )
      expect({
        ledgerVersion: flow.ledgerVersion(),
        facts: readFacts(flow.db),
        overrides: readOverrides(flow.db),
        changeSets: readChangeSets(flow.db),
        impactItems: readImpactItems(flow.db),
        impactEvidence: readEvidence(flow.db),
        factDependencies: readDependencies(flow.db),
        audits: readAuditRows(flow.db),
        canon: snapshotCanonState(flow.db)
      }).toEqual(invalidBaseline)
      expect(flow.ledgerVersion()).toBe(4)

      const failedStoryDoctorJobs = queryRows<{
        type: string
        status: string
        error: string | null
      }>(
        flow.db,
        `SELECT type, status, error FROM jobs
         WHERE type = 'story_doctor' AND status = 'error'
         ORDER BY rowid`
      )
      expect(failedStoryDoctorJobs).toEqual([
        { type: 'story_doctor', status: 'error', error: EMPTY_CORRECTIONS_ERROR },
        { type: 'story_doctor', status: 'error', error: INVALID_PROPOSAL_ERROR }
      ])
    } finally {
      flow.dispose()
    }
  })

  it('lists revisions, stages a rollback draft from a superseded version, and recommits it through analysis', async () => {
    const flow = createM7Flow()
    try {
      expect(flow.librarySchemaVersion()).toBe(4)
      expect(flow.projectSchemaVersion()).toBe(8)
      const ch1 = flow.chapterIds.c1
      const ch2 = flow.chapterIds.c2

      const v1Commit = await generateAndCommit(
        flow,
        ch1,
        { content: ROLLBACK_V1_CONTENT, summary: ROLLBACK_V1_SUMMARY },
        rollbackV1Extraction(flow.ids)
      )
      const v1RevisionId = v1Commit.revisionId
      expect(v1Commit.view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: v1RevisionId,
        consistencyStatus: 'ok',
        verifiedLedgerVersion: 1
      })
      expect(flow.ledgerVersion()).toBe(1)
      const v1SummaryId = v1Commit.view.chapter.summaryId
      expect(v1SummaryId).not.toBeNull()
      const v1WordCount = v1Commit.view.revision!.wordCount
      const v1Facts = readFacts(flow.db)
      const v1HasFact = v1Facts.find(
        (fact) => fact.assertedInChapterId === ch1 && fact.predicate === 'has_ability'
      )!
      const v1StatusFact = v1Facts.find(
        (fact) => fact.assertedInChapterId === ch1 && fact.predicate === 'status'
      )!
      expect(v1HasFact).toMatchObject({
        subjectId: flow.ids.hero,
        objectId: flow.ids.ability,
        sourceQuote: ROLLBACK_V1_ABILITY_QUOTE,
        status: 'active'
      })
      expect(v1StatusFact).toMatchObject({
        valueJson: JSON.stringify('警觉'),
        sourceQuote: ROLLBACK_V1_STATUS_QUOTE,
        status: 'active'
      })

      const ch2Commit = await generateAndCommit(
        flow,
        ch2,
        { content: ROLLBACK_CH2_CONTENT, summary: ROLLBACK_CH2_SUMMARY },
        rollbackCh2Extraction(flow.ids)
      )
      const ch2RevisionId = ch2Commit.revisionId
      expect(ch2Commit.view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: ch2RevisionId,
        consistencyStatus: 'ok',
        verifiedLedgerVersion: 2
      })
      expect(flow.ledgerVersion()).toBe(2)
      const ch2UseFact = readFacts(flow.db).find(
        (fact) => fact.assertedInChapterId === ch2 && fact.predicate === 'uses_ability'
      )!
      expect(ch2UseFact).toMatchObject({
        subjectId: flow.ids.hero,
        objectId: flow.ids.ability,
        sourceQuote: ROLLBACK_CH2_USE_QUOTE,
        status: 'active'
      })
      const ch2UseFactId = ch2UseFact.id
      expect(readDependencies(flow.db)).toEqual([
        {
          fromFactId: ch2UseFactId,
          toFactId: v1HasFact.id,
          relation: 'requires',
          confidence: 1,
          source: 'rule',
          status: 'active'
        }
      ])

      // Revise chapter 1 to v2 with distinct content/summary/facts, then commit.
      const v2Draft = flow.chapters.beginRevision(
        ch1,
        { content: ROLLBACK_V2_CONTENT, summary: ROLLBACK_V2_SUMMARY },
        DRAFT_META
      )
      const v2RevisionId = v2Draft.revision!.id
      expect(v2RevisionId).not.toBe(v1RevisionId)
      expect(v2Draft.revision).toMatchObject({
        revisionNo: 2,
        parentRevisionId: v1RevisionId,
        rootRevisionId: v1RevisionId,
        content: ROLLBACK_V2_CONTENT,
        source: 'ai',
        model: FAKE_MODEL,
        promptVersionId: 'chapter.generate.v1',
        status: 'draft',
        analysisStatus: 'none',
        diffSummary: null
      })
      expect(v2Draft.chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: v1RevisionId
      })
      expect(v2Draft.summary).toBe(ROLLBACK_V2_SUMMARY)
      expect(flow.ledgerVersion()).toBe(2)

      flow.provider.enqueue(rollbackV2Extraction(flow.ids), {
        inputTokens: 40,
        outputTokens: 12
      })
      const v2AnalyzeJob = flow.analysisJobs.startAnalyze({
        chapterId: ch1,
        revisionId: v2RevisionId
      })
      const v2AnalyzeDone = await flow.waitForJob(v2AnalyzeJob.id)
      expect(v2AnalyzeDone).toMatchObject({
        type: 'extraction',
        status: 'done',
        progress: 1
      })
      expect(v2AnalyzeDone.error).toBeUndefined()
      expect(flow.consistency.getAnalysis(ch1)).toMatchObject({
        chapterId: ch1,
        revisionId: v2RevisionId,
        status: 'ready',
        issues: []
      })

      const v2Commit = flow.chapterService.commit({
        chapterId: ch1,
        revisionId: v2RevisionId
      })
      expect(v2Commit.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: v2RevisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 3
      })
      expect(v2Commit.revision).toMatchObject({
        id: v2RevisionId,
        status: 'canon',
        content: ROLLBACK_V2_CONTENT
      })
      expect(v2Commit.summary).toBe(ROLLBACK_V2_SUMMARY)
      expect(flow.ledgerVersion()).toBe(3)
      const v2SummaryId = v2Commit.chapter.summaryId
      expect(v2SummaryId).not.toBeNull()
      expect(v2SummaryId).not.toBe(v1SummaryId)

      const factsAfterV2 = readFacts(flow.db)
      expect(factsAfterV2.find((fact) => fact.id === v1HasFact.id)).toMatchObject({
        status: 'superseded'
      })
      expect(factsAfterV2.find((fact) => fact.id === v1StatusFact.id)).toMatchObject({
        status: 'superseded'
      })
      const v2Fact = factsAfterV2.find(
        (fact) => fact.assertedInChapterId === ch1 && fact.status === 'active'
      )!
      expect(v2Fact).toMatchObject({
        predicate: 'status',
        subjectId: flow.ids.hero,
        valueJson: JSON.stringify('坚定'),
        sourceRevisionId: v2RevisionId,
        sourceQuote: ROLLBACK_V2_STATUS_QUOTE,
        status: 'active'
      })
      expect(
        factsAfterV2.filter(
          (fact) => fact.assertedInChapterId === ch1 && fact.status === 'active'
        )
      ).toHaveLength(1)
      const v2FactId = v2Fact.id

      const changeSetsAfterV2 = readChangeSets(flow.db)
      expect(changeSetsAfterV2).toHaveLength(1)
      const v2ChangeSet = changeSetsAfterV2[0]!
      expect(v2ChangeSet).toMatchObject({
        scope: 'chapter',
        targetId: ch1,
        baseRevisionId: v1RevisionId,
        newRevisionId: v2RevisionId,
        status: 'ready',
        summary: '第1章修订：移除 2 条、变更 0 条、新增 1 条事实，影响 1 个下游章节',
        appliedAt: null
      })
      const v2ImpactItem = readImpactItems(flow.db).find(
        (item) => item.changeSetId === v2ChangeSet.id
      )!
      expect(v2ImpactItem).toMatchObject({
        changeSetId: v2ChangeSet.id,
        targetType: 'chapter',
        targetId: ch2,
        severity: 'blocker',
        status: 'pending',
        resolutionReason: null,
        resolvedAt: null
      })
      expect(v2ImpactItem.reason).toContain('林昼 拥有能力：灵视')
      expect(
        queryRows<{ id: string; consistency_status: string }>(
          flow.db,
          'SELECT id, consistency_status FROM chapters ORDER BY "order"'
        ).find((row) => row.id === ch2)
      ).toMatchObject({ consistency_status: 'stale' })

      // Revision history shows v2 canon first and v1 superseded with its content.
      const revisionsBeforeRollback = flow.chapterService.listRevisions(ch1)
      expect(
        revisionsBeforeRollback.map((revision) => [
          revision.id,
          revision.revisionNo,
          revision.status,
          revision.content
        ])
      ).toEqual([
        [v2RevisionId, 2, 'canon', ROLLBACK_V2_CONTENT],
        [v1RevisionId, 1, 'superseded', ROLLBACK_V1_CONTENT]
      ])
      expect(revisionsBeforeRollback[0]).toMatchObject({
        parentRevisionId: v1RevisionId,
        rootRevisionId: v1RevisionId,
        source: 'ai',
        model: FAKE_MODEL,
        promptVersionId: 'chapter.generate.v1',
        analysisStatus: 'ready',
        approvedAt: expect.any(String)
      })
      expect(revisionsBeforeRollback[1]).toMatchObject({
        parentRevisionId: null,
        rootRevisionId: v1RevisionId,
        content: ROLLBACK_V1_CONTENT,
        status: 'superseded',
        analysisStatus: 'ready',
        approvedAt: expect.any(String)
      })

      // Rollback validation: current canon target and missing target.
      const currentTargetError = captureAppError(() =>
        flow.chapterService.rollbackToRevision(ch1, v2RevisionId)
      )
      expect(currentTargetError).toBeInstanceOf(AppError)
      expect(currentTargetError.code).toBe('INVALID_INPUT')
      expect(currentTargetError.message).toBe('目标版本已是当前定稿')
      const missingTargetError = captureAppError(() =>
        flow.chapterService.rollbackToRevision(ch1, 'missing-revision')
      )
      expect(missingTargetError).toBeInstanceOf(AppError)
      expect(missingTargetError.code).toBe('NOT_FOUND')
      expect(missingTargetError.message).toBe('版本不存在')

      const summariesBeforeRollback = readChapterSummaries(flow.db, ch1)
      const v2CanonRowBefore = queryRow<Record<string, unknown>>(
        flow.db,
        'SELECT * FROM chapter_revisions WHERE id = ?',
        v2RevisionId
      )
      const v1HistoricalRowBefore = queryRow<Record<string, unknown>>(
        flow.db,
        'SELECT * FROM chapter_revisions WHERE id = ?',
        v1RevisionId
      )
      const v1HistoricalSummaryBefore = summariesBeforeRollback.find(
        (row) => row.id === v1SummaryId
      )!
      const v2ActiveSummaryBefore = summariesBeforeRollback.find(
        (row) => row.id === v2SummaryId
      )!
      const factsBeforeRollback = readFacts(flow.db)
      const changeSetsBeforeRollback = readChangeSets(flow.db)
      const dependenciesBeforeRollback = readDependencies(flow.db)
      const ledgerBeforeRollback = flow.ledgerVersion()

      // --- Rollback: new draft copies v1 byte-for-byte + historical summary ---
      const rollbackView = flow.chapterService.rollbackToRevision(ch1, v1RevisionId)
      const rollbackRevisionId = rollbackView.revision!.id
      expect(rollbackRevisionId).not.toBe(v1RevisionId)
      expect(rollbackRevisionId).not.toBe(v2RevisionId)
      expect(rollbackView.revision).toMatchObject({
        id: rollbackRevisionId,
        chapterId: ch1,
        revisionNo: 3,
        parentRevisionId: v2RevisionId,
        rootRevisionId: v1RevisionId,
        content: ROLLBACK_V1_CONTENT,
        format: 'markdown',
        source: 'human',
        model: null,
        promptVersionId: null,
        status: 'draft',
        wordCount: v1WordCount,
        diffSummary: '回滚自第 1 版',
        analysisStatus: 'none',
        analysisError: null,
        approvedAt: null
      })
      expect(rollbackView.revision!.content).toBe(ROLLBACK_V1_CONTENT)

      const rollbackRevisionRow = queryRow<{
        content_text: string
        content_json: string | null
        format: string
        source: string
        model: string | null
        prompt_version_id: string | null
        context_json: string | null
        status: string
        word_count: number
        diff_summary: string | null
        analysis_status: string
        analysis_error: string | null
        approved_at: string | null
        revision_no: number
        parent_revision_id: string | null
        root_revision_id: string | null
      }>(
        flow.db,
        `SELECT content_text, content_json, format, source, model,
                prompt_version_id, context_json, status, word_count,
                diff_summary, analysis_status, analysis_error, approved_at,
                revision_no, parent_revision_id, root_revision_id
         FROM chapter_revisions WHERE id = ?`,
        rollbackRevisionId
      )
      expect(rollbackRevisionRow).toMatchObject({
        content_text: ROLLBACK_V1_CONTENT,
        content_json: null,
        format: 'markdown',
        source: 'human',
        model: null,
        prompt_version_id: null,
        context_json: null,
        status: 'draft',
        word_count: v1WordCount,
        diff_summary: '回滚自第 1 版',
        analysis_status: 'none',
        analysis_error: null,
        approved_at: null,
        revision_no: 3,
        parent_revision_id: v2RevisionId,
        root_revision_id: v1RevisionId
      })
      expect(rollbackRevisionRow?.content_text).toBe(ROLLBACK_V1_CONTENT)

      const newDraftSummaryId = rollbackView.chapter.summaryId
      expect(newDraftSummaryId).not.toBeNull()
      expect(newDraftSummaryId).not.toBe(v1SummaryId)
      expect(newDraftSummaryId).not.toBe(v2SummaryId)
      expect(rollbackView.chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: v2RevisionId,
        summaryId: newDraftSummaryId,
        wordCount: v1WordCount
      })
      expect(rollbackView.summary).toBe(ROLLBACK_V1_SUMMARY)
      expect(rollbackView.summary).not.toBe(ROLLBACK_V2_SUMMARY)

      // Canon v2 revision and active summary stay untouched; old rows survive.
      expect(
        queryRow<Record<string, unknown>>(
          flow.db,
          'SELECT * FROM chapter_revisions WHERE id = ?',
          v2RevisionId
        )
      ).toEqual(v2CanonRowBefore)
      expect(
        queryRow<Record<string, unknown>>(
          flow.db,
          'SELECT * FROM chapter_revisions WHERE id = ?',
          v1RevisionId
        )
      ).toEqual(v1HistoricalRowBefore)
      const summariesAfterRollback = readChapterSummaries(flow.db, ch1)
      expect(
        summariesAfterRollback.find((row) => row.id === v1SummaryId)
      ).toEqual(v1HistoricalSummaryBefore)
      expect(
        summariesAfterRollback.find((row) => row.id === v2SummaryId)
      ).toEqual(v2ActiveSummaryBefore)
      expect(
        summariesAfterRollback.find((row) => row.id === newDraftSummaryId)
      ).toMatchObject({
        scope: 'chapter',
        targetId: ch1,
        level: 1,
        content: ROLLBACK_V1_SUMMARY,
        sourceRevisionIdsJson: JSON.stringify([rollbackRevisionId]),
        version: 3,
        status: 'draft',
        model: null
      })
      expect(factsBeforeRollback).toEqual(readFacts(flow.db))
      expect(readChangeSets(flow.db)).toEqual(changeSetsBeforeRollback)
      expect(readDependencies(flow.db)).toEqual(dependenciesBeforeRollback)
      expect(flow.ledgerVersion()).toBe(ledgerBeforeRollback)

      const rollbackAudits = readAuditRows(flow.db).filter(
        (row) => row.entityType === 'chapter' && row.action === 'rollback'
      )
      expect(rollbackAudits).toHaveLength(1)
      expect(rollbackAudits[0]).toMatchObject({
        entityType: 'chapter',
        entityId: ch1,
        action: 'rollback',
        actor: 'user',
        reason: '回滚到第 1 版',
        model: null,
        promptVersionId: null
      })
      expect(JSON.parse(rollbackAudits[0]!.beforeJson ?? 'null')).toEqual({
        canonRevisionId: v2RevisionId,
        canonRevisionNo: 2
      })
      expect(JSON.parse(rollbackAudits[0]!.afterJson ?? 'null')).toEqual({
        revisionId: rollbackRevisionId,
        fromRevisionId: v1RevisionId,
        fromRevisionNo: 1
      })

      const revisionsAfterRollback = flow.chapterService.listRevisions(ch1)
      expect(
        revisionsAfterRollback.map((revision) => [
          revision.id,
          revision.revisionNo,
          revision.status
        ])
      ).toEqual([
        [rollbackRevisionId, 3, 'draft'],
        [v2RevisionId, 2, 'canon'],
        [v1RevisionId, 1, 'superseded']
      ])
      expect(revisionsAfterRollback[0]!.content).toBe(ROLLBACK_V1_CONTENT)
      expect(revisionsAfterRollback[1]!.content).toBe(ROLLBACK_V2_CONTENT)
      expect(revisionsAfterRollback[2]!.content).toBe(ROLLBACK_V1_CONTENT)

      // While drafting, another rollback hits the canon-status gate first.
      const rollbackWhileDrafting = captureAppError(() =>
        flow.chapterService.rollbackToRevision(ch1, v1RevisionId)
      )
      expect(rollbackWhileDrafting).toBeInstanceOf(AppError)
      expect(rollbackWhileDrafting.code).toBe('INVALID_INPUT')
      expect(rollbackWhileDrafting.message).toBe('只有已定稿章节可以回滚')
      expect(flow.chapterService.listRevisions(ch1)).toHaveLength(3)
      expect(
        readAuditRows(flow.db).filter(
          (row) => row.entityType === 'chapter' && row.action === 'rollback'
        )
      ).toHaveLength(1)

      // --- Analyze the rollback draft, then commit it through the normal path ---
      flow.provider.enqueue(rollbackV1Extraction(flow.ids), {
        inputTokens: 45,
        outputTokens: 14
      })
      const rollbackAnalyzeJob = flow.analysisJobs.startAnalyze({
        chapterId: ch1,
        revisionId: rollbackRevisionId
      })
      const rollbackAnalyzeDone = await flow.waitForJob(rollbackAnalyzeJob.id)
      expect(rollbackAnalyzeDone).toMatchObject({
        type: 'extraction',
        status: 'done',
        progress: 1
      })
      expect(rollbackAnalyzeDone.error).toBeUndefined()
      expect(flow.consistency.getAnalysis(ch1)).toMatchObject({
        chapterId: ch1,
        revisionId: rollbackRevisionId,
        status: 'ready',
        candidates: { total: 2, pending: 2, accepted: 0, rejected: 0 },
        issues: []
      })

      const rollbackCommit = flow.chapterService.commit({
        chapterId: ch1,
        revisionId: rollbackRevisionId
      })
      expect(rollbackCommit.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: rollbackRevisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 4,
        summaryId: newDraftSummaryId
      })
      expect(rollbackCommit.revision).toMatchObject({
        id: rollbackRevisionId,
        revisionNo: 3,
        parentRevisionId: v2RevisionId,
        rootRevisionId: v1RevisionId,
        content: ROLLBACK_V1_CONTENT,
        status: 'canon',
        approvedAt: expect.any(String)
      })
      expect(rollbackCommit.revision!.content).toBe(ROLLBACK_V1_CONTENT)
      expect(rollbackCommit.summary).toBe(ROLLBACK_V1_SUMMARY)
      expect(flow.ledgerVersion()).toBe(4)

      const factsAfterRollback = readFacts(flow.db)
      expect(factsAfterRollback.find((fact) => fact.id === v2FactId)).toMatchObject({
        status: 'superseded'
      })
      expect(factsAfterRollback.find((fact) => fact.id === v1HasFact.id)).toMatchObject({
        status: 'superseded'
      })
      expect(
        factsAfterRollback.find((fact) => fact.id === v1StatusFact.id)
      ).toMatchObject({ status: 'superseded' })
      const rollbackHasFact = factsAfterRollback.find(
        (fact) =>
          fact.assertedInChapterId === ch1 &&
          fact.predicate === 'has_ability' &&
          fact.status === 'active'
      )!
      expect(rollbackHasFact).toMatchObject({
        subjectId: flow.ids.hero,
        objectId: flow.ids.ability,
        validFromTick: 10,
        validToTick: 16,
        timePrecision: 'exact',
        sourceRevisionId: rollbackRevisionId,
        sourceQuote: ROLLBACK_V1_ABILITY_QUOTE,
        status: 'active'
      })
      const rollbackStatusFact = factsAfterRollback.find(
        (fact) =>
          fact.assertedInChapterId === ch1 &&
          fact.predicate === 'status' &&
          fact.status === 'active'
      )!
      expect(rollbackStatusFact).toMatchObject({
        valueJson: JSON.stringify('警觉'),
        sourceRevisionId: rollbackRevisionId,
        sourceQuote: ROLLBACK_V1_STATUS_QUOTE,
        status: 'active'
      })
      expect(
        factsAfterRollback.filter(
          (fact) => fact.assertedInChapterId === ch1 && fact.status === 'active'
        )
      ).toHaveLength(2)
      expect(
        factsAfterRollback
          .filter((fact) => fact.status === 'active')
          .map((fact) => fact.predicate)
          .sort()
      ).toEqual(['has_ability', 'status', 'uses_ability'])
      expect(readDependencies(flow.db)).toEqual([
        {
          fromFactId: ch2UseFactId,
          toFactId: rollbackHasFact.id,
          relation: 'requires',
          confidence: 1,
          source: 'rule',
          status: 'active'
        }
      ])

      const changeSetsAfterCommit = readChangeSets(flow.db)
      expect(changeSetsAfterCommit).toHaveLength(2)
      expect(
        changeSetsAfterCommit.find((row) => row.id === v2ChangeSet.id)
      ).toEqual(v2ChangeSet)
      const rollbackChangeSet = changeSetsAfterCommit.find(
        (row) => row.newRevisionId === rollbackRevisionId
      )!
      expect(rollbackChangeSet).toMatchObject({
        scope: 'chapter',
        targetId: ch1,
        baseRevisionId: v2RevisionId,
        newRevisionId: rollbackRevisionId,
        status: 'applied',
        summary: '第1章修订：移除 1 条、变更 0 条、新增 2 条事实，未影响下游章节',
        appliedAt: expect.any(String)
      })

      const summariesAfterCommit = readChapterSummaries(flow.db, ch1)
      const activeSummary = summariesAfterCommit.find((row) => row.status === 'active')!
      expect(activeSummary).toMatchObject({
        id: newDraftSummaryId,
        scope: 'chapter',
        targetId: ch1,
        level: 1,
        content: ROLLBACK_V1_SUMMARY,
        sourceRevisionIdsJson: JSON.stringify([rollbackRevisionId]),
        version: 3,
        model: null
      })
      expect(
        summariesAfterCommit.filter((row) => row.status === 'active')
      ).toHaveLength(1)
      expect(summariesAfterCommit.find((row) => row.id === v2SummaryId)).toMatchObject({
        status: 'superseded',
        content: ROLLBACK_V2_SUMMARY
      })
      expect(summariesAfterCommit.find((row) => row.id === v1SummaryId)).toMatchObject({
        status: 'superseded',
        content: ROLLBACK_V1_SUMMARY
      })

      const revisionsAfterCommit = flow.chapterService.listRevisions(ch1)
      expect(
        revisionsAfterCommit.map((revision) => [
          revision.id,
          revision.revisionNo,
          revision.status
        ])
      ).toEqual([
        [rollbackRevisionId, 3, 'canon'],
        [v2RevisionId, 2, 'superseded'],
        [v1RevisionId, 1, 'superseded']
      ])
      expect(revisionsAfterCommit[0]!.content).toBe(ROLLBACK_V1_CONTENT)
      expect(revisionsAfterCommit[1]!.content).toBe(ROLLBACK_V2_CONTENT)
      expect(revisionsAfterCommit[2]!.content).toBe(ROLLBACK_V1_CONTENT)
      expect(
        queryRow<Record<string, unknown>>(
          flow.db,
          'SELECT * FROM chapter_revisions WHERE id = ?',
          v1RevisionId
        )
      ).toEqual(v1HistoricalRowBefore)
      const finalAudits = readAuditRows(flow.db).filter(
        (row) => row.entityType === 'chapter'
      )
      expect(finalAudits.filter((row) => row.action === 'approve')).toHaveLength(4)
      expect(finalAudits.filter((row) => row.action === 'rollback')).toHaveLength(1)
    } finally {
      flow.dispose()
    }
  })
})
