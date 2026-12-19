import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type BlueprintDraft,
  type ChapterExtraction,
  type ChapterTime,
  type ExtractedFact,
  type ExtractionCandidate,
  type FactPredicate,
  type JobRecord,
  type L1IssuePayload,
  type LongReviewIssuePayload
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import {
  L2_REVIEW_PROMPT_VERSION_ID,
  L2_REVIEW_SYSTEM,
  L3_REVIEW_PROMPT_VERSION_ID,
  L3_REVIEW_SYSTEM
} from '../ai/prompts'
import { FakeAiProvider } from '../ai/providers/fake'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { JobRunner } from '../jobs/jobRunner'
import { ProjectRegistry } from '../projects/registry'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { ExportRecordRepository } from '../repositories/exportRecordRepository'
import { ExportRepository } from '../repositories/exportRepository'
import { FactOverrideRepository } from '../repositories/factOverrideRepository'
import { ImpactRepository } from '../repositories/impactRepository'
import {
  L2_REPLACED_RESOLUTION_REASON,
  ReviewInboxRepository
} from '../repositories/reviewInboxRepository'
import { StyleProfileRepository } from '../repositories/styleProfileRepository'
import { ChapterAnalysisJobService } from '../services/chapterAnalysisJobService'
import { ChapterAnalysisService } from '../services/chapterAnalysisService'
import { ChapterContextService } from '../services/chapterContext'
import { ChapterJobService } from '../services/chapterJobService'
import { ChapterReviewJobService } from '../services/chapterReviewJobService'
import { ChapterReviewService } from '../services/chapterReviewService'
import { ChapterService } from '../services/chapterService'
import { ExportService } from '../services/exportService'
import { ExtractionService } from '../services/extractionService'
import { ImpactService } from '../services/impactService'
import { LongReviewJobService } from '../services/longReviewJobService'
import { LongReviewService } from '../services/longReviewService'
import { buildTestTrueTypeFont, decodePdfTextForTest } from '../services/pdfTestUtils'
import { parseTrueTypeFont, type TrueTypeFont } from '../services/truetypeFont'

const FAKE_MODEL = 'fake-model'
const FAKE_PROVIDER_ID = 'fake-provider'
const TEST_PDF_FONT: TrueTypeFont = parseTrueTypeFont(buildTestTrueTypeFont())

const PROJECT_TITLE = 'M6 长线审阅流程'
const VOLUME1_TITLE = '第一卷 雨夜启程'
const VOLUME2_TITLE = '第二卷 钟楼真相'

const FILLER = '雨落在无光之城的城墙上，少年听见影子低语。'
const HERO_ABILITY_QUOTE = '林昼在钟楼下睁开双眼，看见影子的低语。'
const FORESHADOW_QUOTE = '钟楼的信号在雨幕中闪烁。'
const RESOLVED_FORESHADOW_TITLE = '影子的真名'
const RESOLVED_FORESHADOW_DESCRIPTION = '影子最终说出自己的真名。'
const CH2_USE_QUOTE = '林昼凭着灵视看穿了城门后的迷雾。'
const CH2_LOCATION_QUOTE = '林昼站在无光之城的城门前。'
const CH3_STATUS_QUOTE = '林昼在守光会的密室里保持警觉。'

const CH1_CONTENT = [HERO_ABILITY_QUOTE, FORESHADOW_QUOTE, FILLER.repeat(50)].join(
  '\n\n'
)
const CH2_CONTENT = [CH2_USE_QUOTE, CH2_LOCATION_QUOTE, FILLER.repeat(50)].join(
  '\n\n'
)
const CH3_CONTENT = [CH3_STATUS_QUOTE, FILLER.repeat(50)].join('\n\n')

const CH1_SUMMARY = '第一章摘要：林昼在雨夜听见影子低语，并发现钟楼信号。'
const CH2_SUMMARY = '第二章摘要：林昼凭灵视看穿城门迷雾，进入无光之城。'
const CH3_SUMMARY = '第三章摘要：林昼潜入守光会，保持警觉。'

const DRAFT_CHAPTER_CONTENT = '草稿正文不应进入导出：林昼尚未登上的钟楼。'
const DRAFT_CHAPTER_SUMMARY = '草稿摘要不应进入导出：钟楼章节仍在计划中。'

const STYLE_QUOTE = '雨停在半空，钟声未响。'
const STYLE_SAMPLE = '雨停在半空，钟声未响，林昼没有回头。'
const STYLE_CHAPTER_CONTENT = [
  STYLE_QUOTE,
  '林昼把青铜钥匙放回口袋，仿佛听见影子低语。',
  FILLER.repeat(10)
].join('\n\n')
const STYLE_CHAPTER_SUMMARY = '文风测试章摘要：林昼在雨后保持沉默。'

const DRAFT_META = {
  model: FAKE_MODEL,
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

const STYLE_INPUT = {
  name: '冷峻克制',
  pov: '第三人称限知',
  tense: '过去时',
  narrativeDistance: '中距',
  tone: '冷峻克制',
  sentenceRhythm: '短句为主，段末留白',
  vocabulary: '书面语为主',
  dialogueStyle: '少用副词，对话推进剧情',
  bannedPhrases: [' 仿佛 ', '不禁', '   '],
  sampleText: STYLE_SAMPLE
}

const STYLE_L1_ISSUE: L1IssuePayload = {
  severity: 'high',
  category: 'style',
  title: '使用了禁用表达',
  description: '正文出现偏离冷峻文风的表达。',
  suggestion: '对照文风档案调整用词与句长。',
  anchorQuote: null,
  confidence: 0.8
}

const L2_ISSUES: LongReviewIssuePayload[] = [
  {
    severity: 'medium',
    category: 'pacing',
    title: '第一卷中段节奏偏慢',
    description: '第二章的推进节拍偏缓。',
    suggestion: '压缩过渡段落，提前引入冲突。',
    chapterOrder: 2,
    confidence: 0.72
  },
  {
    severity: 'high',
    category: 'consistency',
    title: '卷末能力状态矛盾',
    description: '灵视的来源在卷末交代不足。',
    suggestion: '补充能力来源的上下文。',
    chapterOrder: 1,
    confidence: 0.66
  }
]

const L3_ISSUES: LongReviewIssuePayload[] = [
  {
    severity: 'medium',
    category: 'timeline',
    title: '跨卷时间线需核对',
    description: '第二卷与第三卷之间的时间跨度需核对。',
    suggestion: '在章节摘要中明确时间锚点。',
    chapterOrder: 3,
    confidence: 0.7
  },
  {
    severity: 'low',
    category: 'character',
    title: '主角长线弧可加强',
    description: '主角在全书后半段的动机变化偏少。',
    suggestion: '在后续章节增加关键抉择场面。',
    chapterOrder: null,
    confidence: 0.55
  }
]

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
    },
    {
      key: 'v2',
      level: 'volume',
      title: VOLUME2_TITLE,
      summary: '少年在钟楼揭开钥匙的秘密。',
      beats: [],
      children: [
        {
          key: 'v2c1',
          level: 'chapter',
          title: '第三章 守光会',
          summary: '少年直面守光会的秘密。',
          beats: ['会面'],
          children: []
        },
        {
          key: 'v2c2',
          level: 'chapter',
          title: '第四章 钟楼',
          summary: '少年登上钟楼。',
          beats: ['钟楼钟声'],
          children: []
        }
      ]
    }
  ]
}

interface M6EntityIds {
  hero: string
  shadow: string
  city: string
  key: string
}

interface M6ChapterIds {
  c1: string
  c2: string
  c3: string
  c4: string
}

interface M6VolumeIds {
  v1: string
  v2: string
}

interface LongRunRow {
  id: string
  scope: string
  layer: string
  targetId: string
  status: string
  model: string | null
  promptVersionId: string | null
  inputTokens: number
  outputTokens: number
  error: string | null
}

interface FactSnapshotRow {
  id: string
  status: string
  valueJson: string | null
}

/**
 * Real file-backed M6 stack: temp workspace, library DB (v3), project DB (v8),
 * approved 2-volume/4-chapter blueprint, registry/repositories/services, a
 * persisted job runner, and a fake AI provider behind the real `resolveAi`
 * injection point. Nothing reaches the network.
 */
interface M6Flow {
  projectId: string
  projectFolder: string
  library: SqliteDatabase
  db: SqliteDatabase
  chapters: ChapterRepository
  consistency: ConsistencyRepository
  impact: ImpactRepository
  context: ChapterContextService
  chapterService: ChapterService
  chapterJobs: ChapterJobService
  analysisJobs: ChapterAnalysisJobService
  styleProfiles: StyleProfileRepository
  reviewService: ChapterReviewService
  reviewJobs: ChapterReviewJobService
  inbox: ReviewInboxRepository
  longReviews: LongReviewService
  longReviewJobs: LongReviewJobService
  impactService: ImpactService
  exportsService: ExportService
  exportRecords: ExportRecordRepository
  usage: UsageRepository
  provider: FakeAiProvider
  ids: M6EntityIds
  chapterIds: M6ChapterIds
  volumeIds: M6VolumeIds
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

function readLongRuns(db: SqliteDatabase): LongRunRow[] {
  return queryRows<LongRunRow>(
    db,
    `SELECT id, scope, layer, target_id AS targetId, status, model,
            prompt_version_id AS promptVersionId,
            input_tokens AS inputTokens, output_tokens AS outputTokens, error
     FROM review_runs
     WHERE layer IN ('L2', 'L3')
     ORDER BY rowid`
  )
}

function readFactsSnapshot(db: SqliteDatabase): FactSnapshotRow[] {
  return queryRows<FactSnapshotRow>(
    db,
    `SELECT id, status, value_json AS valueJson FROM facts ORDER BY rowid`
  )
}

/** Tables L2/L3 jobs legitimately write (review results + persisted job rows). */
const LONG_REVIEW_MUTABLE_TABLES = new Set(['review_runs', 'review_issues', 'jobs'])

/**
 * Full project-DB snapshot excluding only the tables long-review jobs are
 * allowed to mutate (`review_runs`, `review_issues`, `jobs`). Ordering by
 * rowid keeps the comparison deterministic across snapshot calls.
 */
function snapshotProjectState(db: SqliteDatabase): Record<string, unknown[]> {
  const tables = queryRows<{ name: string }>(
    db,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  )
  const snapshot: Record<string, unknown[]> = {}
  for (const table of tables) {
    if (LONG_REVIEW_MUTABLE_TABLES.has(table.name)) continue
    snapshot[table.name] = queryRows<Record<string, unknown>>(
      db,
      `SELECT * FROM "${table.name}" ORDER BY rowid`
    )
  }
  return snapshot
}

function readFactsCount(db: SqliteDatabase): number {
  return countRows(db, 'facts')
}

function canonRevisionIds(flow: M6Flow): (string | null)[] {
  return [flow.chapterIds.c1, flow.chapterIds.c2, flow.chapterIds.c3].map(
    (chapterId) => flow.chapterService.get(chapterId).chapter.canonRevisionId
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

function ch1Extraction(ids: M6EntityIds): ChapterExtraction {
  return {
    facts: [
      makeFact(ids.hero, 'has_ability', {
        value: '灵视',
        validFromTick: 10,
        validToTick: 16,
        timePrecision: 'exact',
        quote: HERO_ABILITY_QUOTE
      })
    ],
    events: [],
    knowledge: [],
    foreshadows: [
      {
        action: 'plant',
        title: '青铜钥匙的秘密',
        description: '钥匙会开启无光之城。',
        relatedEntityIds: [],
        dueByChapterOrder: 4,
        quote: FORESHADOW_QUOTE,
        confidence: 0.9
      },
      {
        action: 'plant',
        title: RESOLVED_FORESHADOW_TITLE,
        description: RESOLVED_FORESHADOW_DESCRIPTION,
        relatedEntityIds: [],
        dueByChapterOrder: 3,
        quote: HERO_ABILITY_QUOTE,
        confidence: 0.9
      }
    ],
    chapterTime: { label: '雨夜', startTick: 10, endTick: 12 }
  }
}

function ch2Extraction(ids: M6EntityIds): ChapterExtraction {
  return {
    facts: [
      makeFact(ids.hero, 'uses_ability', {
        value: '灵视',
        validFromTick: 12,
        validToTick: 14,
        timePrecision: 'exact',
        quote: CH2_USE_QUOTE
      }),
      makeFact(ids.hero, 'located_at', {
        objectId: ids.city,
        quote: CH2_LOCATION_QUOTE
      })
    ],
    events: [],
    knowledge: [],
    foreshadows: [
      {
        action: 'payoff',
        title: RESOLVED_FORESHADOW_TITLE,
        description: '影子在无光之城中说出真名。',
        relatedEntityIds: [],
        dueByChapterOrder: null,
        quote: CH2_USE_QUOTE,
        confidence: 0.9
      }
    ],
    chapterTime: { label: '入城', startTick: 12, endTick: 20 }
  }
}

function ch3Extraction(ids: M6EntityIds): ChapterExtraction {
  return {
    facts: [
      makeFact(ids.hero, 'status', {
        value: '警觉',
        quote: CH3_STATUS_QUOTE
      })
    ],
    events: [],
    knowledge: [],
    foreshadows: [],
    chapterTime: { label: '守光会', startTick: 20, endTick: 24 }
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

async function captureRejection(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof AppError) {
      return error
    }
    throw error
  }
  throw new Error('Expected an AppError')
}

/**
 * Marks a draft revision analysis-ready without calling AI so the Canon commit
 * gate is satisfied. Mirrors the M3/M5 analysis fixtures.
 */
function markAnalysisReady(
  flow: M6Flow,
  chapterId: string,
  revisionId: string,
  candidates: readonly ExtractionCandidate[] = []
): void {
  const revision = flow.db
    .prepare<[string], { content_text: string }>(
      'SELECT content_text FROM chapter_revisions WHERE id = ?'
    )
    .get(revisionId)
  if (revision === undefined) {
    throw new Error('M6 快照夹具：草稿版本不存在')
  }
  const chapterTime: ChapterTime = { label: '雨夜', startTick: 10, endTick: 12 }
  flow.consistency.setAnalysisStatus(chapterId, revisionId, 'running')
  const runId = flow.consistency.startExtractionRun({
    chapterId,
    revisionId,
    model: 'analysis-model',
    promptVersionId: 'chapter.extract.v1'
  })
  flow.consistency.completeAnalysis({
    runId,
    chapterId,
    revisionId,
    expectedContent: revision.content_text,
    candidates: [...candidates],
    issues: [],
    stats: {
      chapterTime,
      total: candidates.length,
      pending: candidates.length,
      accepted: 0,
      rejected: 0
    }
  })
}

/** Generates a draft and auto-analysis through the real job path, then commits. */
async function generateAndCommit(
  flow: M6Flow,
  chapterId: string,
  draft: { content: string; summary: string },
  extraction: ChapterExtraction
): Promise<string> {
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
  flow.chapterService.commit({ chapterId, revisionId })
  return revisionId
}

function createM6Flow(): M6Flow {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m6-flow-'))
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
      throw new Error('M6 流程夹具：项目未打开')
    }
    const db = active.db
    const projectFolder = active.summary.folderPath
    const projectId = active.summary.id

    // The approved 2-volume / 4-chapter blueprint is the whole plan;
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
      throw new Error('M6 流程夹具：蓝图未批准')
    }
    const entityId = (name: string): string => {
      const entity = approved.entities.find((candidate) => candidate.name === name)
      if (entity === undefined) {
        throw new Error(`M6 流程夹具：缺少实体 ${name}`)
      }
      return entity.id
    }
    const ids: M6EntityIds = {
      hero: entityId('林昼'),
      shadow: entityId('影'),
      city: entityId('无光之城'),
      key: entityId('青铜钥匙')
    }

    const chapters = new ChapterRepository(db)
    const consistency = new ConsistencyRepository(db)
    const impact = new ImpactRepository(db)
    const factOverrides = new FactOverrideRepository(db)
    const styleProfiles = new StyleProfileRepository(db)
    const inbox = new ReviewInboxRepository(db)
    const exportRecords = new ExportRecordRepository(library)
    const exportRepository = new ExportRepository(db)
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

    const context = new ChapterContextService({
      blueprint,
      chapters,
      consistency,
      styleProfiles
    })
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
    const reviewService = new ChapterReviewService({
      projectId,
      chapters,
      blueprints: blueprint,
      consistency,
      usage,
      styleProfiles
    })
    const reviewJobs = new ChapterReviewJobService({
      projectId,
      review: reviewService,
      chapters: chapterService,
      jobs: runner,
      usage,
      resolveAi
    })
    const longReviews = new LongReviewService({
      projectId,
      chapters,
      blueprints: blueprint,
      consistency,
      inbox,
      styleProfiles
    })
    const longReviewJobs = new LongReviewJobService({
      projectId,
      reviews: longReviews,
      jobs: runner,
      usage,
      resolveAi
    })
    const impactService = new ImpactService({ chapters, impact })
    const exportsService = new ExportService({
      projectId,
      projectFolder,
      exports: exportRecords,
      repository: exportRepository,
      impact,
      loadPdfFont: () => TEST_PDF_FONT
    })

    const chapterList = chapterService.list()
    if (chapterList.length !== 4) {
      throw new Error('M6 流程夹具：蓝图应物化 4 章')
    }
    const byOrder = new Map(chapterList.map((chapter) => [chapter.order, chapter]))
    const requireChapter = (order: number) => {
      const chapter = byOrder.get(order)
      if (chapter === undefined) {
        throw new Error(`M6 流程夹具：缺少第 ${order} 章`)
      }
      return chapter
    }
    const c1 = requireChapter(1)
    const c2 = requireChapter(2)
    const c3 = requireChapter(3)
    const c4 = requireChapter(4)
    const volume1Id = c1.volumeId
    const volume2Id = c3.volumeId
    if (volume1Id === null || volume2Id === null || volume1Id === volume2Id) {
      throw new Error('M6 流程夹具：卷归属不正确')
    }

    return {
      projectId,
      projectFolder,
      library,
      db,
      chapters,
      consistency,
      impact,
      context,
      chapterService,
      chapterJobs,
      analysisJobs,
      styleProfiles,
      reviewService,
      reviewJobs,
      inbox,
      longReviews,
      longReviewJobs,
      impactService,
      exportsService,
      exportRecords,
      usage,
      provider,
      ids,
      chapterIds: { c1: c1.id, c2: c2.id, c3: c3.id, c4: c4.id },
      volumeIds: { v1: volume1Id, v2: volume2Id },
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

async function listRelativeFiles(root: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) {
      files.push(...(await listRelativeFiles(join(root, entry.name), relative)))
    } else {
      files.push(relative)
    }
  }
  return files.sort()
}

async function readAllFiles(root: string, files: readonly string[]): Promise<string> {
  const contents: string[] = []
  for (const file of files) {
    contents.push(await readFile(join(root, ...file.split('/')), 'utf8'))
  }
  return contents.join('\n')
}

function seedPendingBlocker(flow: M6Flow, targetChapterId: string): string {
  // Direct SQL seed keeps fixture setup deterministic; the assertions below
  // still exercise the real ImpactService resolve path and ExportService gate.
  const changeSetId = newId()
  const impactItemId = newId()
  const now = nowIso()
  flow.db
    .prepare<[string, string, string, string]>(
      `INSERT INTO change_sets (
         id, scope, target_id, base_revision_id, new_revision_id, status,
         summary, created_at, applied_at
       ) VALUES (?, 'chapter', ?, NULL, NULL, 'ready', ?, ?, NULL)`
    )
    .run(changeSetId, targetChapterId, '测试：下游章节需要修复', now)
  flow.db
    .prepare<[string, string, string, string, string, string, string]>(
      `INSERT INTO impact_items (
         id, change_set_id, target_type, target_id, severity, reason,
         suggested_fix, auto_fixable, status, created_at, updated_at,
         resolution_reason, resolved_at
       ) VALUES (?, ?, 'chapter', ?, 'blocker', ?, ?, 0, 'pending', ?, ?, NULL, NULL)`
    )
    .run(
      impactItemId,
      changeSetId,
      targetChapterId,
      '测试：存在未解决的阻断影响项',
      '修复下游章节后重试',
      now,
      now
    )
  return impactItemId
}

describe('M6 long-form review, style, and export flow with a fake provider', () => {
  it('saves a style profile, injects it into preview and L1 review, and leaves absent-profile flows unchanged', async () => {
    const flow = createM6Flow()
    try {
      expect(flow.librarySchemaVersion()).toBe(6)
      expect(flow.projectSchemaVersion()).toBe(9)

      const ch1 = flow.chapterIds.c1
      const draft = flow.chapters.createDraft(
        ch1,
        { content: STYLE_CHAPTER_CONTENT, summary: STYLE_CHAPTER_SUMMARY },
        DRAFT_META
      )
      const revisionId = draft.revision!.id
      markAnalysisReady(flow, ch1, revisionId)

      // Absent profile: no style section in preview and no style section in prompt.
      const previewBefore = flow.context.preview(ch1)
      expect(previewBefore.sections.find((section) => section.id === 'style')).toBeUndefined()
      expect(previewBefore.sections.some((section) => section.content.includes('禁用表达'))).toBe(
        false
      )

      const callsBeforeAbsent = flow.provider.calls.length
      flow.provider.enqueue({ issues: [] }, { inputTokens: 30, outputTokens: 5 })
      const absentJob = flow.reviewJobs.startReview({ chapterId: ch1 })
      const absentDone = await flow.waitForJob(absentJob.id)
      expect(absentDone).toMatchObject({ type: 'review', status: 'done', progress: 1 })
      expect(absentDone.error).toBeUndefined()
      expect(flow.provider.calls).toHaveLength(callsBeforeAbsent + 1)
      const absentRequest = flow.provider.calls[callsBeforeAbsent]!
      expect(absentRequest.prompt).toContain('## 本章')
      expect(absentRequest.prompt).not.toContain('## 文风档案与禁用表达')
      expect(absentRequest.prompt).not.toContain(STYLE_SAMPLE)
      expect(absentRequest.prompt).not.toContain('禁用表达：')
      expect(flow.reviewService.getView(ch1).issues).toEqual([])

      // Save the single project-scoped profile; banned phrases normalize.
      const saved = flow.styleProfiles.save(STYLE_INPUT)
      expect(saved).toMatchObject({
        scope: 'project',
        entityId: null,
        name: '冷峻克制',
        pov: '第三人称限知',
        tense: '过去时',
        narrativeDistance: '中距',
        tone: '冷峻克制',
        sentenceRhythm: '短句为主，段末留白',
        vocabulary: '书面语为主',
        dialogueStyle: '少用副词，对话推进剧情',
        bannedPhrases: ['仿佛', '不禁'],
        sampleText: STYLE_SAMPLE
      })
      expect(flow.styleProfiles.get()).toEqual(saved)

      // Saved profile appears as a droppable context section after anchors.
      const preview = flow.context.preview(ch1)
      const styleSection = preview.sections.find((section) => section.id === 'style')
      expect(styleSection).toMatchObject({
        id: 'style',
        label: '文风档案',
        included: true
      })
      expect(styleSection!.content).toContain('视角：第三人称限知')
      expect(styleSection!.content).toContain('时态：过去时')
      expect(styleSection!.content).toContain('语气：冷峻克制')
      expect(styleSection!.content).toContain('句长节奏：短句为主，段末留白')
      expect(styleSection!.content).toContain('禁用表达：仿佛、不禁')
      expect(styleSection!.content).toContain(`风格样章：${STYLE_SAMPLE}`)
      const sectionIds = preview.sections.map((section) => section.id)
      expect(sectionIds.indexOf('style')).toBeGreaterThan(sectionIds.indexOf('anchors'))

      // Saved profile appears in the L1 review prompt before the rubric.
      const callsBeforeStyle = flow.provider.calls.length
      flow.provider.enqueue(
        { issues: [STYLE_L1_ISSUE] },
        { inputTokens: 90, outputTokens: 30 }
      )
      const styleJob = flow.reviewJobs.startReview({ chapterId: ch1 })
      const styleDone = await flow.waitForJob(styleJob.id)
      expect(styleDone).toMatchObject({ type: 'review', status: 'done', progress: 1 })
      expect(styleDone.error).toBeUndefined()
      expect(flow.provider.calls).toHaveLength(callsBeforeStyle + 1)
      const styleRequest = flow.provider.calls[callsBeforeStyle]!
      expect(styleRequest.prompt).toContain('## 文风档案与禁用表达')
      expect(styleRequest.prompt).toContain('视角：第三人称限知')
      expect(styleRequest.prompt).toContain('禁用表达：仿佛、不禁')
      expect(styleRequest.prompt).toContain(`风格样章：${STYLE_SAMPLE}`)
      expect(styleRequest.prompt).toContain(STYLE_QUOTE)
      expect(styleRequest.prompt.indexOf('## 文风档案与禁用表达')).toBeLessThan(
        styleRequest.prompt.indexOf('## 审阅标准')
      )

      const chapterView = flow.reviewService.getView(ch1)
      expect(chapterView.issues).toHaveLength(1)
      expect(chapterView.issues[0]).toMatchObject({
        layer: 'L1',
        severity: 'high',
        category: 'style',
        title: '使用了禁用表达',
        status: 'open'
      })

      // The profile is advisory only: L1 issues and the saved profile do not block commit.
      const committed = flow.chapterService.commit({ chapterId: ch1, revisionId })
      expect(committed.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: revisionId,
        consistencyStatus: 'ok'
      })
      expect(flow.ledgerVersion()).toBe(1)

      const l1Usage = flow.usage.list(flow.projectId).filter((row) => row.feature === 'review_l1')
      expect(l1Usage).toHaveLength(2)
      expect(l1Usage.every((row) => row.projectId === flow.projectId)).toBe(true)
      expect(l1Usage).toContainEqual(
        expect.objectContaining({
          feature: 'review_l1',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 90,
          outputTokens: 30
        })
      )
      expect(l1Usage).toContainEqual(
        expect.objectContaining({
          feature: 'review_l1',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 30,
          outputTokens: 5
        })
      )
    } finally {
      flow.dispose()
    }
  })

  it('runs advisory L2/L3 reviews via jobs, tracks inbox dedup, and never mutates canon', async () => {
    const flow = createM6Flow()
    try {
      const { c1, c2, c3 } = flow.chapterIds
      const volume1Id = flow.volumeIds.v1
      const volume2Id = flow.volumeIds.v2

      await generateAndCommit(
        flow,
        c1,
        { content: CH1_CONTENT, summary: CH1_SUMMARY },
        ch1Extraction(flow.ids)
      )
      await generateAndCommit(
        flow,
        c2,
        { content: CH2_CONTENT, summary: CH2_SUMMARY },
        ch2Extraction(flow.ids)
      )
      await generateAndCommit(
        flow,
        c3,
        { content: CH3_CONTENT, summary: CH3_SUMMARY },
        ch3Extraction(flow.ids)
      )
      expect(flow.ledgerVersion()).toBe(3)

      const before = {
        facts: readFactsCount(flow.db),
        factRows: readFactsSnapshot(flow.db),
        changeSets: countRows(flow.db, 'change_sets'),
        impactItems: countRows(flow.db, 'impact_items'),
        canon: canonRevisionIds(flow),
        projectState: snapshotProjectState(flow.db)
      }
      expect(before).toMatchObject({ facts: 4, changeSets: 0, impactItems: 0 })
      expect(before.canon.every((id) => id !== null)).toBe(true)
      expect(Object.keys(before.projectState)).toEqual(
        expect.arrayContaining([
          'facts',
          'fact_reveals',
          'knowledge',
          'events',
          'fact_dependencies',
          'foreshadows',
          'foreshadow_links',
          'summaries',
          'chapters',
          'chapter_revisions',
          'change_sets',
          'impact_items',
          'entities',
          'bible_entries',
          'anchors',
          'style_profiles',
          'project'
        ])
      )
      expect(before.projectState.review_runs).toBeUndefined()
      expect(before.projectState.review_issues).toBeUndefined()
      expect(before.projectState.jobs).toBeUndefined()

      // --- First L2 volume review through the persisted job service ---
      const callsBeforeL2 = flow.provider.calls.length
      flow.provider.enqueue(
        { issues: L2_ISSUES },
        { inputTokens: 120, outputTokens: 40, cachedTokens: 8 }
      )
      const firstJob = flow.longReviewJobs.startVolumeReview({ volumeId: volume1Id })
      expect(firstJob).toMatchObject({ type: 'review', status: 'queued' })
      expect(JSON.parse(firstJob.inputJson ?? 'null')).toEqual({ volumeId: volume1Id })
      const firstDone = await flow.waitForJob(firstJob.id)
      expect(firstDone).toMatchObject({ type: 'review', status: 'done', progress: 1 })
      expect(firstDone.error).toBeUndefined()
      const firstOutput = JSON.parse(firstDone.outputJson ?? 'null') as {
        volumeId: string
        runId: string
      }
      expect(firstOutput.volumeId).toBe(volume1Id)
      expect(firstOutput.runId).toEqual(expect.any(String))

      expect(flow.provider.calls).toHaveLength(callsBeforeL2 + 1)
      const l2Request = flow.provider.calls[callsBeforeL2]!
      expect(l2Request.model).toBe(FAKE_MODEL)
      expect(l2Request.system).toBe(L2_REVIEW_SYSTEM)
      expect(l2Request.maxTokens).toBe(4000)
      expect(l2Request.schema.safeParse({ issues: L2_ISSUES }).success).toBe(true)
      const l2Prompt = l2Request.prompt
      expect(l2Prompt).toContain(`《${VOLUME1_TITLE}》进行卷级（L2）语义审阅`)
      expect(l2Prompt).toContain('## 本卷规划')
      expect(l2Prompt).toContain('卷摘要：少年进入无光之城。')
      expect(l2Prompt).toContain('第 1 章《第一章 雨夜》')
      expect(l2Prompt).toContain('计划摘要：少年第一次听见影子说话。')
      expect(l2Prompt).toContain('- 雨夜相遇')
      expect(l2Prompt).toContain('## 章节摘要：第 1 章《第一章 雨夜》')
      expect(l2Prompt).toContain(CH1_SUMMARY)
      expect(l2Prompt).toContain('## 章节摘要：第 2 章《第二章 无光之城》')
      expect(l2Prompt).toContain(CH2_SUMMARY)
      expect(l2Prompt).toContain('## 主要角色')
      expect(l2Prompt).toContain('林昼：能听见影子低语的失忆少年')
      expect(l2Prompt).toContain('影：林昼的影子，拥有被抹去的王国记忆')
      expect(l2Prompt).toContain('## 未回收伏笔')
      expect(l2Prompt).toContain('青铜钥匙的秘密')
      expect(l2Prompt).toContain('钥匙会开启无光之城。')
      // L2 is open-only: the resolved foreshadow never reaches the volume prompt.
      expect(l2Prompt).not.toContain(RESOLVED_FORESHADOW_TITLE)
      expect(l2Prompt).not.toContain('状态：已回收')
      expect(l2Prompt).toContain('## 卷末状态切片')
      expect(l2Prompt).toContain('- 林昼 拥有能力：灵视')
      expect(l2Prompt).toContain('- 林昼 位于：无光之城')
      // Never full chapter prose, and volume scope excludes volume 2.
      expect(l2Prompt).not.toContain(FILLER)
      expect(l2Prompt).not.toContain('第三章 守光会')
      expect(l2Prompt).not.toContain(CH3_SUMMARY)
      // Raw entity ids are resolved to names.
      expect(l2Prompt).not.toContain(flow.ids.hero)
      expect(l2Prompt).not.toContain(flow.ids.city)

      const rawRunsAfterFirst = readLongRuns(flow.db)
      expect(rawRunsAfterFirst).toHaveLength(1)
      expect(rawRunsAfterFirst[0]).toMatchObject({
        id: firstOutput.runId,
        layer: 'L2',
        scope: 'volume',
        targetId: volume1Id,
        status: 'done',
        model: FAKE_MODEL,
        promptVersionId: L2_REVIEW_PROMPT_VERSION_ID,
        inputTokens: 120,
        outputTokens: 40,
        error: null
      })

      const inboxAfterFirst = flow.longReviews.getInbox()
      expect(inboxAfterFirst).toEqual(flow.inbox.getInbox())
      expect(
        inboxAfterFirst.runs.find((run) => run.id === firstOutput.runId)
      ).toMatchObject({
        layer: 'L2',
        scope: 'volume',
        targetId: volume1Id,
        targetTitle: VOLUME1_TITLE,
        status: 'done',
        model: FAKE_MODEL,
        promptVersionId: L2_REVIEW_PROMPT_VERSION_ID,
        inputTokens: 120,
        outputTokens: 40
      })
      expect(inboxAfterFirst.volumes).toEqual([
        {
          id: volume1Id,
          title: VOLUME1_TITLE,
          order: expect.any(Number),
          canonChapterCount: 2
        },
        {
          id: volume2Id,
          title: VOLUME2_TITLE,
          order: expect.any(Number),
          canonChapterCount: 1
        }
      ])
      const firstL2Issues = inboxAfterFirst.issues.filter((issue) => issue.layer === 'L2')
      expect(firstL2Issues).toHaveLength(2)
      const issueA = firstL2Issues.find((issue) => issue.title === '第一卷中段节奏偏慢')!
      const issueB = firstL2Issues.find((issue) => issue.title === '卷末能力状态矛盾')!
      expect(issueA).toMatchObject({
        runId: firstOutput.runId,
        layer: 'L2',
        severity: 'medium',
        category: 'pacing',
        title: '第一卷中段节奏偏慢',
        status: 'open',
        resolutionReason: null,
        chapterId: c2,
        chapterTitle: '第二章 无光之城',
        volumeId: volume1Id,
        volumeTitle: VOLUME1_TITLE,
        dedupKey: `l2:${volume1Id}:pacing:第一卷中段节奏偏慢`
      })
      expect(issueB).toMatchObject({
        runId: firstOutput.runId,
        layer: 'L2',
        severity: 'high',
        category: 'consistency',
        title: '卷末能力状态矛盾',
        status: 'open',
        resolutionReason: null,
        chapterId: c1,
        chapterTitle: '第一章 雨夜',
        volumeId: volume1Id,
        volumeTitle: VOLUME1_TITLE,
        dedupKey: `l2:${volume1Id}:consistency:卷末能力状态矛盾`
      })

      const firstL2Usage = flow.usage
        .list(flow.projectId)
        .filter((row) => row.feature === 'review_l2')
      expect(firstL2Usage).toHaveLength(1)
      expect(firstL2Usage).toContainEqual(
        expect.objectContaining({
          projectId: flow.projectId,
          feature: 'review_l2',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 120,
          outputTokens: 40,
          cachedTokens: 8
        })
      )

      // L2 is advisory: no facts/change sets/impacts or canon ledger mutation.
      expect(readFactsCount(flow.db)).toBe(before.facts)
      expect(readFactsSnapshot(flow.db)).toEqual(before.factRows)
      expect(countRows(flow.db, 'change_sets')).toBe(before.changeSets)
      expect(countRows(flow.db, 'impact_items')).toBe(before.impactItems)
      expect(flow.ledgerVersion()).toBe(3)
      expect(canonRevisionIds(flow)).toEqual(before.canon)
      expect(flow.impactService.getOverview().impactItems).toEqual([])
      expect(snapshotProjectState(flow.db)).toEqual(before.projectState)

      // --- Dismiss one issue and re-run with the same multi-issue output ---
      const afterDismiss = flow.longReviews.dismissIssue(issueA.id, '测试驳回')
      expect(
        afterDismiss.issues.find((issue) => issue.id === issueA.id)
      ).toMatchObject({ status: 'dismissed', resolutionReason: '测试驳回' })
      expect(
        afterDismiss.issues.find((issue) => issue.id === issueB.id)
      ).toMatchObject({ status: 'open' })

      const callsBeforeRerun = flow.provider.calls.length
      flow.provider.enqueue({ issues: L2_ISSUES }, { inputTokens: 110, outputTokens: 35 })
      const rerunJob = flow.longReviewJobs.startVolumeReview({ volumeId: volume1Id })
      const rerunDone = await flow.waitForJob(rerunJob.id)
      expect(rerunDone).toMatchObject({ type: 'review', status: 'done', progress: 1 })
      expect(rerunDone.error).toBeUndefined()
      const rerunOutput = JSON.parse(rerunDone.outputJson ?? 'null') as {
        volumeId: string
        runId: string
      }
      expect(rerunOutput.volumeId).toBe(volume1Id)
      expect(rerunOutput.runId).not.toBe(firstOutput.runId)
      expect(flow.provider.calls).toHaveLength(callsBeforeRerun + 1)

      const afterRerun = flow.longReviews.getInbox()
      const l2AfterRerun = afterRerun.issues.filter((issue) => issue.layer === 'L2')
      expect(l2AfterRerun).toHaveLength(3)
      const keyA = `l2:${volume1Id}:pacing:第一卷中段节奏偏慢`
      const keyB = `l2:${volume1Id}:consistency:卷末能力状态矛盾`
      // Author-dismissed key is not recreated.
      expect(l2AfterRerun.filter((issue) => issue.dedupKey === keyA)).toEqual([
        expect.objectContaining({
          id: issueA.id,
          runId: firstOutput.runId,
          status: 'dismissed',
          resolutionReason: '测试驳回'
        })
      ])
      // Prior open issue for the other key is replaced; a new open one is inserted.
      const keyBIssues = l2AfterRerun.filter((issue) => issue.dedupKey === keyB)
      expect(keyBIssues).toHaveLength(2)
      expect(keyBIssues.find((issue) => issue.runId === firstOutput.runId)).toMatchObject({
        id: issueB.id,
        status: 'dismissed',
        resolutionReason: L2_REPLACED_RESOLUTION_REASON
      })
      const replacedIssueB = keyBIssues.find((issue) => issue.runId === rerunOutput.runId)!
      expect(replacedIssueB).toMatchObject({
        layer: 'L2',
        severity: 'high',
        title: '卷末能力状态矛盾',
        status: 'open',
        resolutionReason: null,
        chapterId: c1,
        chapterTitle: '第一章 雨夜',
        volumeId: volume1Id,
        volumeTitle: VOLUME1_TITLE
      })
      expect(replacedIssueB.id).not.toBe(issueB.id)
      expect(afterRerun.runs.filter((run) => run.layer === 'L2')).toHaveLength(2)

      const rerunUsage = flow.usage
        .list(flow.projectId)
        .filter((row) => row.feature === 'review_l2')
      expect(rerunUsage).toHaveLength(2)
      expect(rerunUsage).toContainEqual(
        expect.objectContaining({
          projectId: flow.projectId,
          feature: 'review_l2',
          inputTokens: 110,
          outputTokens: 35
        })
      )
      const rawRunsAfterRerun = readLongRuns(flow.db)
      expect(rawRunsAfterRerun).toHaveLength(2)
      expect(rawRunsAfterRerun.find((run) => run.id === rerunOutput.runId)).toMatchObject({
        layer: 'L2',
        scope: 'volume',
        targetId: volume1Id,
        status: 'done',
        model: FAKE_MODEL,
        promptVersionId: L2_REVIEW_PROMPT_VERSION_ID,
        inputTokens: 110,
        outputTokens: 35,
        error: null
      })

      // --- L3 book review ---
      const callsBeforeL3 = flow.provider.calls.length
      flow.provider.enqueue(
        { issues: L3_ISSUES },
        { inputTokens: 150, outputTokens: 50, cachedTokens: 5 }
      )
      const bookJob = flow.longReviewJobs.startBookReview()
      expect(bookJob).toMatchObject({ type: 'review', status: 'queued' })
      expect(JSON.parse(bookJob.inputJson ?? 'null')).toEqual({})
      const bookDone = await flow.waitForJob(bookJob.id)
      expect(bookDone).toMatchObject({ type: 'review', status: 'done', progress: 1 })
      expect(bookDone.error).toBeUndefined()
      const bookOutput = JSON.parse(bookDone.outputJson ?? 'null') as {
        runId: string
        volumeId?: string
      }
      expect(bookOutput.runId).toEqual(expect.any(String))
      expect(bookOutput.volumeId).toBeUndefined()

      expect(flow.provider.calls).toHaveLength(callsBeforeL3 + 1)
      const l3Request = flow.provider.calls[callsBeforeL3]!
      expect(l3Request.model).toBe(FAKE_MODEL)
      expect(l3Request.system).toBe(L3_REVIEW_SYSTEM)
      expect(l3Request.maxTokens).toBe(4000)
      expect(l3Request.schema.safeParse({ issues: L3_ISSUES }).success).toBe(true)
      const l3Prompt = l3Request.prompt
      expect(l3Prompt).toContain(`《${PROJECT_TITLE}》进行全书（L3）语义审阅`)
      expect(l3Prompt).toContain('## 全书概要')
      expect(l3Prompt).toContain(`作品：${PROJECT_TITLE}`)
      expect(l3Prompt).toContain('前提：失忆少年与自己的影子结盟，寻找被抹去的王国真相。')
      expect(l3Prompt).toContain('题材：奇幻')
      expect(l3Prompt).toContain('基调：温暖而神秘')
      expect(l3Prompt).toContain('主题：成长、身份认同')
      expect(l3Prompt).toContain('目标读者：青少年与成年奇幻读者')
      expect(l3Prompt).toContain('结局方向：少年接受光影共存，选择守护两个世界')
      expect(l3Prompt).toContain('## 分卷规划')
      expect(l3Prompt).toContain(`《${VOLUME1_TITLE}》`)
      expect(l3Prompt).toContain(`《${VOLUME2_TITLE}》`)
      expect(l3Prompt).toContain('## 章节摘要：第 1 章《第一章 雨夜》')
      expect(l3Prompt).toContain('## 章节摘要：第 2 章《第二章 无光之城》')
      expect(l3Prompt).toContain('## 章节摘要：第 3 章《第三章 守光会》')
      expect(l3Prompt).toContain(CH3_SUMMARY)
      expect(l3Prompt).not.toContain('## 章节摘要：第 4 章')
      expect(l3Prompt).toContain('## 伏笔总览')
      expect(l3Prompt).toContain('青铜钥匙的秘密')
      expect(l3Prompt).toContain('钥匙会开启无光之城。')
      // L3 receives every foreshadow, including the resolved thread.
      expect(l3Prompt).toContain(RESOLVED_FORESHADOW_TITLE)
      expect(l3Prompt).toContain(RESOLVED_FORESHADOW_DESCRIPTION)
      expect(l3Prompt).toContain('状态：已回收')
      expect(l3Prompt).toContain('状态：未回收')
      expect(l3Prompt).toContain('## 事实账本概览')
      expect(l3Prompt).toContain('- 林昼 拥有能力：灵视')
      expect(l3Prompt).toContain('- 林昼 位于：无光之城')
      expect(l3Prompt).toContain('- 林昼 身份/状态：警觉')
      // R11: entity names resolve in L3 facts; raw ids never reach the prompt.
      expect(l3Prompt).not.toContain(flow.ids.hero)
      expect(l3Prompt).not.toContain(flow.ids.city)
      expect(l3Prompt).not.toContain(FILLER)

      const rawRunsAfterL3 = readLongRuns(flow.db)
      expect(rawRunsAfterL3).toHaveLength(3)
      expect(rawRunsAfterL3.find((run) => run.id === bookOutput.runId)).toMatchObject({
        id: bookOutput.runId,
        layer: 'L3',
        scope: 'book',
        targetId: flow.projectId,
        status: 'done',
        model: FAKE_MODEL,
        promptVersionId: L3_REVIEW_PROMPT_VERSION_ID,
        inputTokens: 150,
        outputTokens: 50,
        error: null
      })

      const afterL3 = flow.longReviews.getInbox()
      const l3Issues = afterL3.issues.filter((issue) => issue.layer === 'L3')
      expect(l3Issues).toHaveLength(2)
      expect(l3Issues.find((issue) => issue.title === '跨卷时间线需核对')).toMatchObject({
        runId: bookOutput.runId,
        layer: 'L3',
        severity: 'medium',
        category: 'timeline',
        status: 'open',
        resolutionReason: null,
        chapterId: c3,
        chapterTitle: '第三章 守光会',
        volumeId: volume2Id,
        volumeTitle: VOLUME2_TITLE,
        dedupKey: `l3:${flow.projectId}:timeline:跨卷时间线需核对`
      })
      expect(l3Issues.find((issue) => issue.title === '主角长线弧可加强')).toMatchObject({
        runId: bookOutput.runId,
        status: 'open',
        chapterId: null,
        chapterTitle: null,
        volumeId: null,
        volumeTitle: null
      })
      expect(afterL3.runs.find((run) => run.id === bookOutput.runId)).toMatchObject({
        layer: 'L3',
        scope: 'book',
        targetId: flow.projectId,
        targetTitle: PROJECT_TITLE,
        status: 'done',
        model: FAKE_MODEL,
        promptVersionId: L3_REVIEW_PROMPT_VERSION_ID,
        inputTokens: 150,
        outputTokens: 50
      })

      const l3Usage = flow.usage
        .list(flow.projectId)
        .filter((row) => row.feature === 'review_l3')
      expect(l3Usage).toHaveLength(1)
      expect(l3Usage).toContainEqual(
        expect.objectContaining({
          projectId: flow.projectId,
          feature: 'review_l3',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 150,
          outputTokens: 50,
          cachedTokens: 5
        })
      )

      // L2/L3 issues are advisory only: never blocker, never ledger/impact writes.
      const longIssues = afterL3.issues.filter(
        (issue) => issue.layer === 'L2' || issue.layer === 'L3'
      )
      expect(longIssues.length).toBeGreaterThan(0)
      expect(longIssues.every((issue) => issue.severity !== 'blocker')).toBe(true)
      expect(readFactsCount(flow.db)).toBe(before.facts)
      expect(readFactsSnapshot(flow.db)).toEqual(before.factRows)
      expect(countRows(flow.db, 'change_sets')).toBe(before.changeSets)
      expect(countRows(flow.db, 'impact_items')).toBe(before.impactItems)
      expect(flow.ledgerVersion()).toBe(3)
      expect(canonRevisionIds(flow)).toEqual(before.canon)
      expect(flow.impactService.getOverview().impactItems).toEqual([])
      expect(snapshotProjectState(flow.db)).toEqual(before.projectState)

      // Open L2/L3 issues never gate export; the markdown snapshot still succeeds.
      const openLongIssues = longIssues.filter((issue) => issue.status === 'open')
      expect(openLongIssues.some((issue) => issue.layer === 'L2')).toBe(true)
      expect(openLongIssues.some((issue) => issue.layer === 'L3')).toBe(true)
      const advisoryExport = await flow.exportsService.exportSnapshot({
        format: 'markdown'
      })
      expect(advisoryExport).toMatchObject({ status: 'done', format: 'markdown' })
      expect(dirname(advisoryExport.path)).toBe(join(flow.projectFolder, 'exports'))
      expect((await listRelativeFiles(advisoryExport.path)).length).toBeGreaterThan(0)
      expect(snapshotProjectState(flow.db)).toEqual(before.projectState)
    } finally {
      flow.dispose()
    }
  })

  it('gates export on pending blocker impacts, writes canon-only markdown/json snapshots, and records exports', async () => {
    const flow = createM6Flow()
    try {
      const { c1, c2, c3, c4 } = flow.chapterIds
      await generateAndCommit(
        flow,
        c1,
        { content: CH1_CONTENT, summary: CH1_SUMMARY },
        ch1Extraction(flow.ids)
      )
      await generateAndCommit(
        flow,
        c2,
        { content: CH2_CONTENT, summary: CH2_SUMMARY },
        ch2Extraction(flow.ids)
      )
      await generateAndCommit(
        flow,
        c3,
        { content: CH3_CONTENT, summary: CH3_SUMMARY },
        ch3Extraction(flow.ids)
      )
      const draft = flow.chapters.createDraft(
        c4,
        { content: DRAFT_CHAPTER_CONTENT, summary: DRAFT_CHAPTER_SUMMARY },
        DRAFT_META
      )
      expect(draft.chapter).toMatchObject({ status: 'drafting', canonRevisionId: null })
      expect(draft.revision).toMatchObject({ status: 'draft', content: DRAFT_CHAPTER_CONTENT })

      const exportsDir = join(flow.projectFolder, 'exports')
      const blockerId = seedPendingBlocker(flow, c2)
      expect(await readdir(exportsDir)).toEqual([])

      // Pending blocker impact gates export: it records an error row, creates
      // no snapshot directory, and keeps the exact typed message.
      const gateError = await captureRejection(
        flow.exportsService.exportSnapshot({ format: 'markdown' })
      )
      expect(gateError).toBeInstanceOf(AppError)
      expect(gateError.code).toBe('INVALID_INPUT')
      expect(gateError.message).toBe('存在未解决的高严重度一致性影响项，暂不能导出')
      const rowsAfterGate = flow.exportRecords.list(flow.projectId)
      expect(rowsAfterGate).toHaveLength(1)
      expect(rowsAfterGate[0]).toMatchObject({
        projectId: flow.projectId,
        format: 'markdown',
        status: 'error',
        error: '存在未解决的高严重度一致性影响项，暂不能导出'
      })
      expect(existsSync(rowsAfterGate[0]!.path)).toBe(false)
      expect(await readdir(exportsDir)).toEqual([])

      const resolved = flow.impactService.resolveImpact(blockerId, 'dismiss', '测试驳回')
      expect(resolved.impactItems.find((item) => item.id === blockerId)).toMatchObject({
        status: 'dismissed',
        resolutionReason: '测试驳回'
      })
      expect(
        resolved.impactItems.some(
          (item) => item.status === 'pending' && item.severity === 'blocker'
        )
      ).toBe(false)

      // --- Markdown snapshot ---
      const markdown = await flow.exportsService.exportSnapshot({ format: 'markdown' })
      expect(markdown).toMatchObject({ status: 'done', format: 'markdown' })
      expect(dirname(markdown.path)).toBe(exportsDir)
      const markdownFiles = await listRelativeFiles(markdown.path)
      expect(markdownFiles).toEqual([
        'manifest.json',
        'manuscript/001-第一章 雨夜.md',
        'manuscript/002-第二章 无光之城.md',
        'manuscript/003-第三章 守光会.md'
      ])
      // Canon chapter bodies match canon revisions byte-for-byte.
      expect(
        await readFile(join(markdown.path, 'manuscript', '001-第一章 雨夜.md'), 'utf8')
      ).toBe(CH1_CONTENT)
      expect(
        await readFile(join(markdown.path, 'manuscript', '002-第二章 无光之城.md'), 'utf8')
      ).toBe(CH2_CONTENT)
      expect(
        await readFile(join(markdown.path, 'manuscript', '003-第三章 守光会.md'), 'utf8')
      ).toBe(CH3_CONTENT)
      expect(existsSync(join(markdown.path, 'manuscript', '004-第四章 钟楼.md'))).toBe(false)
      const markdownManifestRaw = await readFile(join(markdown.path, 'manifest.json'), 'utf8')
      const markdownManifest = JSON.parse(markdownManifestRaw) as {
        schemaVersion: number
        projectId: string
        title: string
        format: string
        exportedAt: string
        chapters: { order: number; title: string; file: string; wordCount: number }[]
        files: string[]
      }
      expect(markdownManifest).toEqual({
        schemaVersion: 1,
        projectId: flow.projectId,
        title: PROJECT_TITLE,
        format: 'markdown',
        exportedAt: markdownManifest.exportedAt,
        chapters: [
          {
            order: 1,
            title: '第一章 雨夜',
            file: 'manuscript/001-第一章 雨夜.md',
            wordCount: expect.any(Number)
          },
          {
            order: 2,
            title: '第二章 无光之城',
            file: 'manuscript/002-第二章 无光之城.md',
            wordCount: expect.any(Number)
          },
          {
            order: 3,
            title: '第三章 守光会',
            file: 'manuscript/003-第三章 守光会.md',
            wordCount: expect.any(Number)
          }
        ],
        files: markdownFiles
      })
      expect(markdownManifestRaw).toBe(`${JSON.stringify(markdownManifest, null, 2)}\n`)
      const allMarkdownText = await readAllFiles(markdown.path, markdownFiles)
      expect(allMarkdownText).not.toContain(DRAFT_CHAPTER_CONTENT)
      expect(allMarkdownText).not.toContain(DRAFT_CHAPTER_SUMMARY)
      expect(allMarkdownText).not.toContain('第四章 钟楼')

      // --- JSON snapshot ---
      const json = await flow.exportsService.exportSnapshot({ format: 'json' })
      expect(json).toMatchObject({ status: 'done', format: 'json' })
      expect(json.path).not.toBe(markdown.path)
      expect(dirname(json.path)).toBe(exportsDir)
      const jsonFiles = await listRelativeFiles(json.path)
      expect(jsonFiles).toEqual([
        'bible.json',
        'facts.jsonl',
        'foreshadows.json',
        'manifest.json',
        'plan.json',
        'summaries.json'
      ])
      const jsonManifest = JSON.parse(
        await readFile(join(json.path, 'manifest.json'), 'utf8')
      ) as {
        schemaVersion: number
        projectId: string
        title: string
        format: string
        exportedAt: string
        files: string[]
      }
      expect(jsonManifest).toMatchObject({
        schemaVersion: 1,
        projectId: flow.projectId,
        title: PROJECT_TITLE,
        format: 'json',
        files: jsonFiles
      })
      expect(Number.isNaN(Date.parse(jsonManifest.exportedAt))).toBe(false)
      const allJsonText = await readAllFiles(json.path, jsonFiles)
      expect(allJsonText).not.toContain(DRAFT_CHAPTER_CONTENT)
      expect(allJsonText).not.toContain(DRAFT_CHAPTER_SUMMARY)
      const planJson = JSON.parse(
        await readFile(join(json.path, 'plan.json'), 'utf8')
      ) as {
        volumes: { title: string }[]
        planItems: { title: string }[]
      }
      expect(planJson.volumes.map((volume) => volume.title)).toEqual([
        VOLUME1_TITLE,
        VOLUME2_TITLE
      ])
      expect(planJson.planItems.some((item) => item.title === '第一章 雨夜')).toBe(true)
      const summariesJson = JSON.parse(
        await readFile(join(json.path, 'summaries.json'), 'utf8')
      ) as {
        summaries: { chapterId: string; order: number; content: string }[]
      }
      expect(summariesJson.summaries.map((summary) => summary.order)).toEqual([1, 2, 3])
      expect(summariesJson.summaries.some((summary) => summary.chapterId === c4)).toBe(false)
      const factsRaw = await readFile(join(json.path, 'facts.jsonl'), 'utf8')
      const factsLines = factsRaw
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line) as { predicate: string; value: string | null })
      expect(factsLines).toHaveLength(4)
      expect(factsLines.map((fact) => fact.predicate).sort()).toEqual([
        'has_ability',
        'located_at',
        'status',
        'uses_ability'
      ])

      // Library exports ledger now has the gate error plus both done rows.
      const rowsAfterSnapshots = flow.exportRecords.list(flow.projectId)
      expect(rowsAfterSnapshots).toHaveLength(3)
      const doneRows = rowsAfterSnapshots.filter((row) => row.status === 'done')
      expect(doneRows).toHaveLength(2)
      expect(doneRows.every((row) => row.projectId === flow.projectId)).toBe(true)
      expect(doneRows.every((row) => row.error === null)).toBe(true)
      expect(doneRows.map((row) => row.format).sort()).toEqual(['json', 'markdown'])
      expect(doneRows.map((row) => row.path).sort()).toEqual(
        [markdown.path, json.path].sort()
      )
      expect(doneRows.every((row) => existsSync(row.path))).toBe(true)
      expect(
        doneRows.some((row) => row.id === markdown.id && row.path === markdown.path)
      ).toBe(true)
      expect(doneRows.some((row) => row.id === json.id && row.path === json.path)).toBe(true)

      // --- PDF snapshot ---
      const pdf = await flow.exportsService.exportSnapshot({ format: 'pdf' })
      expect(pdf).toMatchObject({ status: 'done', format: 'pdf' })
      expect(dirname(pdf.path)).toBe(exportsDir)
      const pdfBookFile = `${PROJECT_TITLE}.pdf`
      const pdfFiles = await listRelativeFiles(pdf.path)
      const pdfManifestRaw = await readFile(join(pdf.path, 'manifest.json'), 'utf8')
      const pdfManifest = JSON.parse(pdfManifestRaw) as {
        schemaVersion: number
        projectId: string
        title: string
        format: string
        exportedAt: string
        files: string[]
      }
      expect(Number.isNaN(Date.parse(pdfManifest.exportedAt))).toBe(false)
      const expectedPdfManifest = {
        schemaVersion: 1,
        projectId: flow.projectId,
        title: PROJECT_TITLE,
        format: 'pdf',
        exportedAt: pdfManifest.exportedAt,
        files: [pdfBookFile, 'manifest.json'].sort(),
        pdfLayout: { paper: 'A4', orientation: 'portrait', bodyFontSize: 12, marginX: 64, marginY: 72 }
      }
      expect(pdfManifest).toEqual(expectedPdfManifest)
      expect(pdfManifestRaw).toBe(`${JSON.stringify(expectedPdfManifest, null, 2)}\n`)
      expect(pdfFiles).toEqual(expectedPdfManifest.files)
      const pdfBook = await readFile(join(pdf.path, pdfBookFile))
      expect(pdfBook.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')
      const normalizedPdfText = decodePdfTextForTest(pdfBook).replace(/\s+/g, '')
      expect(normalizedPdfText).toContain(PROJECT_TITLE.replace(/\s+/g, ''))
      expect(normalizedPdfText).toContain('第1章第一章雨夜')
      expect(normalizedPdfText).toContain(HERO_ABILITY_QUOTE)
      expect(normalizedPdfText).toContain(FORESHADOW_QUOTE)
      expect(normalizedPdfText).toContain(CH2_USE_QUOTE)
      expect(normalizedPdfText).toContain(CH3_STATUS_QUOTE)
      expect(normalizedPdfText).not.toContain(DRAFT_CHAPTER_CONTENT.replace(/\s+/g, ''))
      expect(normalizedPdfText).not.toContain('第四章')

      const rows = flow.exportRecords.list(flow.projectId)
      expect(rows).toHaveLength(4)
      expect(flow.exportRecords.list()).toHaveLength(4)
      expect(rows.some((row) => row.status === 'running')).toBe(false)
      const errorRows = rows.filter((row) => row.status === 'error')
      expect(errorRows).toHaveLength(1)
      expect(errorRows[0]).toMatchObject({
        format: 'markdown',
        status: 'error',
        error: '存在未解决的高严重度一致性影响项，暂不能导出'
      })
      expect(existsSync(errorRows[0]!.path)).toBe(false)
      const finalDoneRows = rows.filter((row) => row.status === 'done')
      expect(finalDoneRows).toHaveLength(3)
      expect(finalDoneRows.map((row) => row.format).sort()).toEqual(['json', 'markdown', 'pdf'])
      expect(finalDoneRows.map((row) => row.path).sort()).toEqual(
        [markdown.path, json.path, pdf.path].sort()
      )
      expect(finalDoneRows.every((row) => existsSync(row.path))).toBe(true)
      expect(
        finalDoneRows.some((row) => row.id === pdf.id && row.path === pdf.path)
      ).toBe(true)
      expect((await readdir(exportsDir)).sort()).toEqual(
        [markdown.path, json.path, pdf.path]
          .map((path) => path.split(/[\\/]/).at(-1)!)
          .sort()
      )
    } finally {
      flow.dispose()
    }
  })
})
