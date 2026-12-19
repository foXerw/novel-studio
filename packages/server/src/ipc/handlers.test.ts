import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  AI_ROUTING_FEATURES,
  AppError,
  IpcChannels,
  countCharacters,
  newId,
  nowIso,
  type AiConnectionTestResult,
  type AiFeatureModelView,
  type AiRetryPolicyView,
  type SetAiRetryPolicyInput,
  type AiRoutingFeature,
  type AiSettingsInput,
  type AiSettingsView,
  type SetAiFeatureModelInput,
  type BackupListView,
  type BackupReason,
  type BackupView,
  type BlueprintDraft,
  type BlueprintView,
  type ChapterContextPreview,
  type ChapterFactsView,
  type ChapterReviewView,
  type ChapterRevisionView,
  type ChapterTime,
  type ChapterView,
  type ConsistencyOverview,
  type ExportResultView,
  type ExtractedFact,
  type ExtractionCandidate,
  type FactPredicate,
  type ImpactItemView,
  type ImpactPreview,
  type IpcChannel,
  type JobRecord,
  type L1ContextBudgetView,
  type L1IssuePayload,
  type LongReviewIssuePayload,
  type PickPathInput,
  type ProjectArchiveView,
  type ProjectFeatureModelView,
  type ProjectProviderView,
  type SetProjectProviderInput,
  type ProjectCreateInput,
  type ProjectSummary,
  type ReviewInboxView,
  type StoryDoctorRunDetailView,
  type StoryDoctorRunSummaryView,
  type StyleProfileInput,
  type StyleProfileView
} from '@novel-studio/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BudgetService } from '../ai/budget'
import { PricingService } from '../ai/pricing'
import { FakeAiProvider } from '../ai/providers/fake'
import { AiSettingsService } from '../ai/settings'
import type {
  AiGenerationRequest,
  AiGenerationResult,
  AiProvider,
  AiProviderConfig,
  AiResolvedProvider
} from '../ai/types'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { JobRepository, ORPHANED_JOB_ERROR } from '../jobs/jobRepository'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { ExportRecordRepository } from '../repositories/exportRecordRepository'
import { ImpactRepository } from '../repositories/impactRepository'
import { StoryDoctorRepository } from '../repositories/storyDoctorRepository'
import { MemorySecretStore } from '../secrets/memorySecretStore'
import { ManuscriptImportService } from '../services/manuscriptImportService'
import { buildTestTrueTypeFont, decodePdfTextForTest } from '../services/pdfTestUtils'
import { parseTrueTypeFont, type TrueTypeFont } from '../services/truetypeFont'
import {
  createIpcHandlers,
  type AiSettingsLike,
  type IpcHandlers,
  type ProjectRegistryLike
} from './handlers'

const RAW_KEY = 'sk-ipc-secret-123456'
const INVALID_INPUT = {
  ok: false,
  error: { code: 'INVALID_INPUT', message: '输入参数无效' }
}
const JOB_RUNNING = {
  ok: false,
  error: { code: 'JOB_RUNNING', message: '当前有生成任务，请先取消或等待' }
}
const NO_ACTIVE_PROJECT = {
  ok: false,
  error: { code: 'NO_ACTIVE_PROJECT', message: '请先打开一个项目' }
}
const INTERNAL = {
  ok: false,
  error: { code: 'INTERNAL', message: '发生内部错误，请稍后重试' }
}
const PROJECT_MISMATCH = {
  ok: false,
  error: { code: 'INVALID_INPUT', message: '项目不匹配，请重新打开项目' }
}

interface ActiveProject {
  summary: ProjectSummary
  db: SqliteDatabase
}

function makeSummary(overrides: Partial<ProjectSummary> = {}): ProjectSummary {
  return {
    id: 'p1',
    name: '测试项目',
    genre: null,
    status: 'active',
    folderPath: 'C:/workspace/p1',
    wordCount: 0,
    chapterCount: 0,
    lastOpenedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    pinned: false,
    ...overrides
  }
}

function makeBackupView(overrides: Partial<BackupView> = {}): BackupView {
  return {
    id: 'backup-1',
    projectId: 'p1',
    path: 'C:/workspace/p1/backups/manual-2026-01-02.db',
    fileName: 'manual-2026-01-02.db',
    reason: 'manual',
    schemaVersion: 8,
    sizeBytes: 4096,
    createdAt: '2026-01-02T12:00:00.000Z',
    exists: true,
    pinned: false,
    ...overrides
  }
}

function makeBackupListView(overrides: Partial<BackupListView> = {}): BackupListView {
  return {
    backups: [makeBackupView()],
    retention: 5,
    ...overrides
  }
}

class FakeProjectRegistry implements ProjectRegistryLike {
  readonly projects = new Map<string, ProjectSummary>()
  readonly dbs = new Map<string, SqliteDatabase>()
  activeProject: ActiveProject | null = null
  readonly calls = {
    list: 0,
    create: 0,
    open: 0,
    close: 0,
    delete: 0,
    rename: 0,
    importFolder: 0,
    syncProjectSummary: 0,
    discardNewProject: 0,
    exportArchive: 0,
    importArchive: 0,
    backup: 0,
    restoreBackup: 0,
    deleteBackup: 0,
    setBackupRetention: 0,
    setBackupPinned: 0,
    getBackupAutoBackup: 0,
    setBackupAutoBackup: 0,
    getBackupDailyIntervalDays: 0,
    setBackupDailyIntervalDays: 0,
    listRestoreAudit: 0,
    getBackupListView: 0
  }
  readonly importedFolders: string[] = []
  readonly syncedProjectIds: string[] = []
  readonly discardedProjectIds: string[] = []
  readonly exportedArchives: Array<{ projectId: string; destinationDir: string }> = []
  readonly importedArchives: string[] = []
  readonly backupRequests: Array<{ projectId: string; reason: string }> = []
  readonly restoredBackupIds: string[] = []
  readonly deletedBackupIds: string[] = []
  readonly pinnedRequests: Array<{ backupId: string; pinned: boolean }> = []
  autoBackup = true
  dailyIntervalDays = 1
  retention = 5
  readonly restoreAudits = new Map<string, import('@novel-studio/core').RestoreAuditView[]>()
  readonly backupViews = new Map<string, BackupListView>()

  list(): ProjectSummary[] {
    this.calls.list += 1
    return [...this.projects.values()]
  }

  create(input: ProjectCreateInput): ProjectSummary {
    this.calls.create += 1
    const id = `created-${this.calls.create}`
    const summary = makeSummary({ id, name: input.title, genre: input.genre ?? null })
    this.projects.set(id, summary)
    return summary
  }

  open(projectId: string): ProjectSummary {
    this.calls.open += 1
    const summary = this.projects.get(projectId)
    const db = this.dbs.get(projectId)
    if (summary === undefined || db === undefined) {
      throw new AppError('NOT_FOUND', '项目不存在')
    }
    this.activeProject = { summary, db }
    return summary
  }

  close(): void {
    this.calls.close += 1
    this.activeProject = null
  }

  delete(projectId: string): void {
    this.calls.delete += 1
    this.projects.delete(projectId)
    this.dbs.delete(projectId)
    if (this.activeProject?.summary.id === projectId) {
      this.activeProject = null
    }
  }

  rename(projectId: string, name: string): ProjectSummary {
    this.calls.rename += 1
    const current = this.projects.get(projectId)
    if (current === undefined) {
      throw new AppError('NOT_FOUND', '项目不存在')
    }
    const summary = { ...current, name }
    this.projects.set(projectId, summary)
    if (this.activeProject?.summary.id === projectId) {
      this.activeProject = { ...this.activeProject, summary }
    }
    return summary
  }

  importFolder(sourcePath: string): ProjectSummary {
    this.calls.importFolder += 1
    this.importedFolders.push(sourcePath)
    const id = `imported-${this.calls.importFolder}`
    const summary = makeSummary({
      id,
      name: `导入项目${this.calls.importFolder}`,
      folderPath: `C:/workspace/${id}`
    })
    this.projects.set(id, summary)
    return summary
  }

  syncProjectSummary(projectId: string): ProjectSummary {
    this.calls.syncProjectSummary += 1
    this.syncedProjectIds.push(projectId)
    const current = this.projects.get(projectId)
    if (current === undefined) {
      throw new AppError('NOT_FOUND', '项目不存在')
    }
    return current
  }

  discardNewProject(projectId: string): void {
    this.calls.discardNewProject += 1
    this.discardedProjectIds.push(projectId)
    this.projects.delete(projectId)
    this.dbs.delete(projectId)
    if (this.activeProject?.summary.id === projectId) {
      this.activeProject = null
    }
  }

  exportArchive(projectId: string, destinationDir: string): ProjectArchiveView {
    this.calls.exportArchive += 1
    this.exportedArchives.push({ projectId, destinationDir })
    return { path: `C:/exports/${projectId}.zip`, sizeBytes: 2048 }
  }

  importArchive(archivePath: string): ProjectSummary {
    this.calls.importArchive += 1
    this.importedArchives.push(archivePath)
    const id = `imported-archive-${this.calls.importArchive}`
    const summary = makeSummary({
      id,
      name: `导入压缩包${this.calls.importArchive}`,
      folderPath: `C:/workspace/${id}`
    })
    this.projects.set(id, summary)
    return summary
  }

  getBackupListView(projectId: string): BackupListView {
    this.calls.getBackupListView += 1
    return this.backupViews.get(projectId) ?? { backups: [], retention: this.retention }
  }

  backup(projectId: string, reason: BackupReason): string {
    this.calls.backup += 1
    this.backupRequests.push({ projectId, reason })
    return `C:/workspace/${projectId}/backups/${reason}.db`
  }

  restoreBackup(backupId: string): ProjectSummary {
    this.calls.restoreBackup += 1
    this.restoredBackupIds.push(backupId)
    const active = this.activeProject
    if (active === null) {
      throw new AppError('NO_ACTIVE_PROJECT', '请先打开一个项目')
    }
    return active.summary
  }

  deleteBackup(backupId: string): void {
    this.calls.deleteBackup += 1
    this.deletedBackupIds.push(backupId)
    for (const [projectId, view] of this.backupViews) {
      if (view.backups.some((backup) => backup.id === backupId)) {
        this.backupViews.set(projectId, {
          ...view,
          backups: view.backups.filter((backup) => backup.id !== backupId)
        })
      }
    }
  }

  listRestoreAudit(projectId: string): import('@novel-studio/core').RestoreAuditView[] {
    this.calls.listRestoreAudit += 1
    return this.restoreAudits.get(projectId) ?? []
  }

  getBackupAutoBackup(): boolean {
    this.calls.getBackupAutoBackup += 1
    return this.autoBackup
  }

  getBackupDailyIntervalDays(): number {
    this.calls.getBackupDailyIntervalDays += 1
    return this.dailyIntervalDays
  }

  setBackupDailyIntervalDays(days: number): number {
    this.calls.setBackupDailyIntervalDays += 1
    this.dailyIntervalDays = days
    return this.dailyIntervalDays
  }

  setBackupAutoBackup(enabled: boolean): boolean {
    this.calls.setBackupAutoBackup += 1
    this.autoBackup = enabled
    return this.autoBackup
  }

  setBackupPinned(backupId: string, pinned: boolean): void {
    this.calls.setBackupPinned += 1
    this.pinnedRequests.push({ backupId, pinned })
    for (const [projectId, view] of this.backupViews) {
      if (view.backups.some((backup) => backup.id === backupId)) {
        this.backupViews.set(projectId, {
          ...view,
          backups: view.backups.map((backup) =>
            backup.id === backupId ? { ...backup, pinned } : backup
          )
        })
      }
    }
  }

  setBackupRetention(retention: number): number {
    this.calls.setBackupRetention += 1
    this.retention = retention
    for (const [projectId, view] of this.backupViews) {
      this.backupViews.set(projectId, { ...view, retention })
    }
    return retention
  }

  getActive(): ActiveProject | null {
    return this.activeProject
  }
}

/** A provider that blocks in `generateObject` until its request signal aborts. */
class HangingProvider implements AiProvider {
  private startedResolve!: () => void
  private settledResolve!: () => void
  readonly started: Promise<void>
  readonly settled: Promise<void>

  constructor() {
    this.started = new Promise<void>((resolve) => {
      this.startedResolve = resolve
    })
    this.settled = new Promise<void>((resolve) => {
      this.settledResolve = resolve
    })
  }

  async generateObject<T>(req: AiGenerationRequest<T>): Promise<AiGenerationResult<T>> {
    this.startedResolve()
    try {
      await new Promise<never>((_, reject) => {
        const abort = () => reject(new AppError('AI_CANCELLED', 'AI 请求已取消'))
        if (req.signal?.aborted === true) {
          abort()
          return
        }
        req.signal?.addEventListener('abort', abort, { once: true })
      })
      throw new Error('unreachable')
    } finally {
      this.settledResolve()
    }
  }

  async testConnection(): Promise<void> {
    // Not used by these tests.
  }
}

/** Minimal AI settings port that resolves to a fixed provider (live-job tests). */
class StubAiSettings implements AiSettingsLike {
  private readonly provider: AiProvider

  constructor(provider: AiProvider) {
    this.provider = provider
  }

  async getView(): Promise<AiSettingsView> {
    throw new Error('stub settings: getView is not used')
  }

  async save(): Promise<AiSettingsView> {
    throw new Error('stub settings: save is not used')
  }

  async clearKey(): Promise<AiSettingsView> {
    throw new Error('stub settings: clearKey is not used')
  }

  async deleteProvider(): Promise<AiSettingsView> {
    throw new Error('stub settings: deleteProvider is not used')
  }

  async setDefaultProvider(): Promise<AiSettingsView> {
    throw new Error('stub settings: setDefaultProvider is not used')
  }

  async setProviderEnabled(): Promise<AiSettingsView> {
    throw new Error('stub settings: setProviderEnabled is not used')
  }

  async testConnection(): Promise<AiConnectionTestResult> {
    return { ok: true, message: '连接成功' }
  }

  async resolve(): Promise<AiResolvedProvider> {
    return { provider: this.provider, model: 'stub-model', providerId: 'stub-provider' }
  }

  retryPolicy: AiRetryPolicyView = { maxRetries: 0 }

  getRetryPolicy(): AiRetryPolicyView {
    return this.retryPolicy
  }

  setRetryPolicy(input: SetAiRetryPolicyInput): AiRetryPolicyView {
    this.retryPolicy = { maxRetries: input.maxRetries }
    return this.retryPolicy
  }

  getMaxRetries(): number {
    return this.retryPolicy.maxRetries
  }

  l1ContextBudget: L1ContextBudgetView = { budgetTokens: 16000 }

  getL1ContextBudget(): L1ContextBudgetView {
    return this.l1ContextBudget
  }

  setL1ContextBudget(input: { budgetTokens: number }): L1ContextBudgetView {
    this.l1ContextBudget = { budgetTokens: input.budgetTokens }
    return this.l1ContextBudget
  }

  getL1ContextBudgetTokens(): number {
    return this.l1ContextBudget.budgetTokens
  }

  async getFeatureModels(): Promise<AiFeatureModelView[]> {
    return AI_ROUTING_FEATURES.map((feature) => ({ feature, model: null }))
  }

  async setFeatureModel(input: SetAiFeatureModelInput): Promise<AiFeatureModelView[]> {
    return AI_ROUTING_FEATURES.map((feature) => ({
      feature,
      model: feature === input.feature ? input.model : null
    }))
  }

  async resolveForFeature(feature: AiRoutingFeature, projectDb?: SqliteDatabase): Promise<AiResolvedProvider> {
    void feature
    void projectDb
    return this.resolve()
  }

  async getProjectFeatureModels(projectDb: SqliteDatabase): Promise<ProjectFeatureModelView[]> {
    void projectDb
    return AI_ROUTING_FEATURES.map((feature) => ({
      feature,
      globalModel: null,
      projectModel: null
    }))
  }

  async setProjectFeatureModel(
    projectDb: SqliteDatabase,
    input: SetAiFeatureModelInput
  ): Promise<ProjectFeatureModelView[]> {
    void projectDb
    return AI_ROUTING_FEATURES.map((feature) => ({
      feature,
      globalModel: null,
      projectModel: feature === input.feature ? input.model : null
    }))
  }

  projectProviderId: string | null = null

  async getProjectProvider(): Promise<ProjectProviderView> {
    return {
      projectProviderId: this.projectProviderId,
      effectiveProviderId: this.projectProviderId ?? 'stub-provider'
    }
  }

  async setProjectProvider(
    _projectDb: SqliteDatabase,
    input: SetProjectProviderInput
  ): Promise<ProjectProviderView> {
    this.projectProviderId = input.providerId === null ? null : input.providerId.trim()
    return this.getProjectProvider()
  }
}

const DRAFT_META = {
  model: 'test-model',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

/** Minimal approved blueprint: one must anchor and one volume plan item. */
const CHAPTER_BLUEPRINT: BlueprintDraft = {
  premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
  storyContract: {
    genre: '奇幻',
    tone: '温暖而神秘',
    themes: [],
    audience: '青少年奇幻读者',
    endingDirection: '少年接受光影共存。'
  },
  entities: [],
  bibleEntries: [],
  anchors: [
    {
      title: '雨夜初遇',
      description: '少年第一次听见影子说话',
      type: 'event',
      hardness: 'must'
    }
  ],
  plan: [
    {
      key: 'v1',
      level: 'volume',
      title: '第一卷 雨夜启程',
      summary: '少年发现自己能与影子对话。',
      beats: [],
      children: []
    }
  ]
}

interface ProjectDbFixture {
  summary: ProjectSummary
  db: SqliteDatabase
}

function createProjectDb(dir: string, id: string, name: string): ProjectDbFixture {
  const db = openSqlite(join(dir, `${id}.db`))
  applyProjectMigrations(db)
  const now = nowIso()
  db.prepare<[string, string, string, string]>(
    `INSERT INTO project (id, title, story_contract_json, created_at, updated_at)
     VALUES (?, ?, '{}', ?, ?)`
  ).run(id, name, now, now)
  return { summary: makeSummary({ id, name, folderPath: join(dir, id) }), db }
}

interface HandlerFixture {
  dir: string
  library: SqliteDatabase
  projectDbs: SqliteDatabase[]
  registry: FakeProjectRegistry
  handlers: IpcHandlers
  project: ProjectSummary
  secondProject: ProjectSummary
  activeDb: SqliteDatabase
  jobRepo: JobRepository
  usage: UsageRepository
  exportRecords: ExportRecordRepository
  /** Seeds the approved blueprint and one approved chapter plan item, no chapter row. */
  seedChapterPlan(chapterId: string): void
  /** Seeds the plan item and materializes it into a chapter row. */
  seedChapter(chapterId: string): void
}

interface FixtureOptions {
  aiSettings?: AiSettingsLike
  pickPath?: (input: PickPathInput) => Promise<string | null>
  loadPdfFont?: () => TrueTypeFont
  providerFactory?: (config: AiProviderConfig, secret: string) => AiProvider
}

const TEST_PDF_FONT: TrueTypeFont = parseTrueTypeFont(buildTestTrueTypeFont())

function createFixture(options: FixtureOptions = {}): HandlerFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-ipc-'))
  const library = openSqlite(join(dir, 'library.db'))
  applyLibraryMigrations(library)

  const aiSettings =
    options.aiSettings ??
    new AiSettingsService({
      library,
      secretStore: new MemorySecretStore(),
      ...(options.providerFactory === undefined ? {} : { providerFactory: options.providerFactory })
    })
  const usage = new UsageRepository(library)
  const pricing = new PricingService(library)
  const budget = new BudgetService(library)
  const exportRecords = new ExportRecordRepository(library)

  const registry = new FakeProjectRegistry()
  const first = createProjectDb(dir, 'p1', '测试项目')
  const second = createProjectDb(dir, 'p2', '第二项目')
  for (const entry of [first, second]) {
    registry.projects.set(entry.summary.id, entry.summary)
    registry.dbs.set(entry.summary.id, entry.db)

    // Usage rows are attributed to the active project, so the library needs it.
    const now = nowIso()
    library
      .prepare<[string, string, string, string, string]>(
        `INSERT INTO projects (id, name, folder_path, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(entry.summary.id, entry.summary.name, entry.summary.folderPath, now, now)
  }
  registry.activeProject = { summary: first.summary, db: first.db }

  const chapterRepo = new ChapterRepository(first.db)

  function seedChapterPlan(chapterId: string): void {
    const blueprint = new BlueprintRepository(first.db)
    if (blueprint.get() === null) {
      const view = blueprint.saveDraft(CHAPTER_BLUEPRINT)
      for (const anchor of view.anchors) {
        if (anchor.hardness === 'must') {
          blueprint.approveAnchor(anchor.id)
        }
      }
      blueprint.approve()
    }

    const now = nowIso()
    const nextOrder =
      first.db
        .prepare<[], { next: number }>(
          'SELECT COALESCE(MAX("order"), 0) + 1 AS next FROM plan_items'
        )
        .get()?.next ?? 1
    first.db
      .prepare<[string, number, string, string, string, string]>(
        `INSERT INTO plan_items (
           id, level, "order", title, summary, beats_json, status, version, source,
           approved_at, created_at, updated_at
         ) VALUES (?, 'chapter', ?, ?, '', '[]', 'approved', 1, 'user', ?, ?, ?)`
      )
      .run(chapterId, nextOrder, `第${nextOrder}章 测试`, now, now, now)
  }

  function seedChapter(chapterId: string): void {
    seedChapterPlan(chapterId)
    chapterRepo.materializeFromPlan()
  }

  const pickPath: (input: PickPathInput) => Promise<string | null> =
    options.pickPath ?? (async () => null)

  const handlers = createIpcHandlers({
    appInfo: {
      version: '0.1.0',
      platform: 'win32',
      workspaceDir: join(dir, 'workspace')
    },
    registry,
    aiSettings,
    usage,
    pricing,
    budget,
    exportRecords,
    pickPath,
    loadPdfFont: options.loadPdfFont ?? (() => TEST_PDF_FONT)
  })

  return {
    dir,
    library,
    projectDbs: [first.db, second.db],
    registry,
    handlers,
    project: first.summary,
    secondProject: second.summary,
    activeDb: first.db,
    jobRepo: new JobRepository(first.db),
    usage,
    exportRecords,
    seedChapterPlan,
    seedChapter
  }
}

function dispose(fixture: HandlerFixture): void {
  for (const db of fixture.projectDbs) {
    db.close()
  }
  fixture.library.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function countJobs(db: SqliteDatabase): number {
  const row = db.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM jobs').get()
  return row?.count ?? 0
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

const REVIEW_CONTENT = '雨夜，林昼在钟楼下听见影说话。他握紧青铜钥匙。'
const REVIEW_QUOTE = '林昼在钟楼下听见影说话'

const STYLE_INPUT: StyleProfileInput = {
  name: '冷峻叙事',
  pov: '第三人称',
  tense: '过去时',
  narrativeDistance: '限定视角',
  tone: '冷峻',
  sentenceRhythm: '短句为主',
  vocabulary: '朴素',
  dialogueStyle: '克制',
  bannedPhrases: ['  仿佛  ', '', '宛如'],
  sampleText: '雨夜，钟楼传来回声。'
}

function makeLongIssuePayload(
  overrides: Partial<LongReviewIssuePayload> = {}
): LongReviewIssuePayload {
  return {
    severity: 'medium',
    category: 'pacing',
    title: '节奏偏慢',
    description: '中段信息密度偏低。',
    suggestion: '压缩过场描写。',
    chapterOrder: 1,
    confidence: 0.7,
    ...overrides
  }
}

const CONTEXT_PREVIEW: ChapterContextPreview = {
  sections: [
    {
      id: 'chapter-plan',
      label: '本章规划',
      content: '林昼进入钟楼。',
      estimatedTokens: 12,
      included: true
    }
  ],
  totalEstimatedTokens: 12,
  budgetTokens: 12000,
  droppedFor: []
}

function makeL1Issue(overrides: Partial<L1IssuePayload> = {}): L1IssuePayload {
  return {
    severity: 'medium',
    category: 'pacing',
    title: '节奏偏慢',
    description: '中段信息密度偏低。',
    suggestion: '压缩过场描写。',
    anchorQuote: REVIEW_QUOTE,
    confidence: 0.7,
    ...overrides
  }
}

/** Seeds `/p1`'s chapter with one current draft and returns its revision id. */
function seedReviewDraft(fixture: HandlerFixture, contextJson?: string): string {
  fixture.seedChapter('p1')
  const created = new ChapterRepository(fixture.activeDb).createDraft(
    'p1',
    { content: REVIEW_CONTENT, summary: '林昼在雨夜听见影说话。' },
    contextJson === undefined ? DRAFT_META : { ...DRAFT_META, contextJson }
  )
  return created.revision!.id
}

/** Saves and approves the fixture blueprint if the project has none yet. */
function ensureApprovedBlueprint(fixture: HandlerFixture): void {
  const blueprint = new BlueprintRepository(fixture.activeDb)
  if (blueprint.get() === null) {
    const view = blueprint.saveDraft(CHAPTER_BLUEPRINT)
    for (const anchor of view.anchors) {
      if (anchor.hardness === 'must') {
        blueprint.approveAnchor(anchor.id)
      }
    }
    blueprint.approve()
  }
}

function insertApprovedPlanItem(
  sqlite: SqliteDatabase,
  seed: {
    id: string
    parentId?: string | null
    level: 'volume' | 'chapter'
    order: number
    title: string
  }
): void {
  const now = nowIso()
  sqlite
    .prepare<
      [string, string | null, string, number, string, string, string, string]
    >(
      `INSERT INTO plan_items (
         id, parent_id, level, "order", title, summary, beats_json, status, version,
         source, approved_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, '', '[]', 'approved', 1, 'user', ?, ?, ?)`
    )
    .run(seed.id, seed.parentId ?? null, seed.level, seed.order, seed.title, now, now, now)
}

/** Seeds one approved volume with a canon chapter and returns their ids. */
function seedCanonVolumeChapter(
  fixture: HandlerFixture,
  options: { volumeId?: string; chapterId?: string; title?: string } = {}
): { volumeId: string; chapterId: string } {
  const volumeId = options.volumeId ?? 'vol-1'
  const chapterId = options.chapterId ?? 'c1'
  ensureApprovedBlueprint(fixture)
  insertApprovedPlanItem(fixture.activeDb, {
    id: volumeId,
    level: 'volume',
    order: 1,
    title: options.title ?? '第一卷 测试'
  })
  insertApprovedPlanItem(fixture.activeDb, {
    id: chapterId,
    parentId: volumeId,
    level: 'chapter',
    order: 0,
    title: '第一章 测试'
  })
  new ChapterRepository(fixture.activeDb).materializeFromPlan()
  commitChapterWithFacts(fixture, chapterId, [], '星夜下的定稿正文。')
  return { volumeId, chapterId }
}

interface ReviewIssueSeed {
  chapterId: string
  revisionId: string
  layer: 'L0' | 'L1'
  severity: 'blocker' | 'high' | 'medium' | 'low' | 'info'
  title: string
  status?: 'open' | 'dismissed'
}

/** Inserts a finished review run plus one issue, bypassing the AI services. */
function insertReviewIssue(
  sqlite: SqliteDatabase,
  seed: ReviewIssueSeed
): { runId: string; issueId: string } {
  const now = nowIso()
  const runId = newId()
  sqlite
    .prepare<[string, string, string, string, string, string, string]>(
      `INSERT INTO review_runs (
         id, scope, target_id, revision_id, layer, status, started_at, finished_at, created_at
       ) VALUES (?, 'chapter', ?, ?, ?, 'done', ?, ?, ?)`
    )
    .run(runId, seed.chapterId, seed.revisionId, seed.layer, now, now, now)

  const issueId = newId()
  sqlite
    .prepare<[string, string, string, string, string, string, string]>(
      `INSERT INTO review_issues (
         id, run_id, severity, category, title, status, created_at, updated_at
       ) VALUES (?, ?, ?, 'pacing', ?, ?, ?, ?)`
    )
    .run(issueId, runId, seed.severity, seed.title, seed.status ?? 'open', now, now)
  return { runId, issueId }
}

/** Inserts one completed extraction run so candidates can be resolved. */
function insertCompletedExtractionRun(
  sqlite: SqliteDatabase,
  chapterId: string,
  revisionId: string
): string {
  const now = nowIso()
  const extractionRunId = newId()
  sqlite
    .prepare<[string, string, string, string, string, string]>(
      `INSERT INTO extraction_runs (
         id, chapter_id, revision_id, status, stats_json, started_at, finished_at
       ) VALUES (?, ?, ?, 'done', ?, ?, ?)`
    )
    .run(
      extractionRunId,
      chapterId,
      revisionId,
      JSON.stringify({
        chapterTime: { label: null, startTick: null, endTick: null },
        total: 1,
        pending: 1,
        accepted: 0,
        rejected: 0
      }),
      now,
      now
    )
  return extractionRunId
}

/**
 * Inserts a pending fact candidate for the given current draft revision. The
 * default run keeps a single candidate by itself; tests resolving more than one
 * candidate must share one latest completed run (R17).
 */
function insertPendingCandidate(
  sqlite: SqliteDatabase,
  chapterId: string,
  revisionId: string,
  extractionRunId: string = insertCompletedExtractionRun(sqlite, chapterId, revisionId)
): string {
  const now = nowIso()
  const candidateId = newId()
  sqlite
    .prepare<[string, string, string, string, string, number, string, string]>(
      `INSERT INTO fact_candidates (
         id, extraction_run_id, chapter_id, revision_id, kind, payload_json,
         confidence, source_quote, status, created_at
       ) VALUES (?, ?, ?, ?, 'fact', ?, ?, ?, 'pending', ?)`
    )
    .run(
      candidateId,
      extractionRunId,
      chapterId,
      revisionId,
      JSON.stringify({
        subjectId: 'entity-1',
        predicate: 'has_ability',
        objectId: null,
        value: '听见影子说话',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: REVIEW_QUOTE,
        confidence: 0.9
      }),
      0.9,
      REVIEW_QUOTE,
      now
    )
  return candidateId
}

function rawJobTarget(db: SqliteDatabase, jobId: string) {
  return db
    .prepare<[string], { target_type: string | null; target_id: string | null }>(
      'SELECT target_type, target_id FROM jobs WHERE id = ?'
    )
    .get(jobId)
}

async function waitForJob(
  repo: JobRepository,
  id: string,
  status: JobRecord['status'],
  timeoutMs = 2000
): Promise<JobRecord> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const job = repo.get(id)
    if (job?.status === status) {
      return job
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`等待任务状态超时：${status}`)
}

const TEST_CHAPTER_TIME: ChapterTime = { label: '雨夜', startTick: 10, endTick: 12 }

function insertTestEntity(
  sqlite: SqliteDatabase,
  seed: { id: string; name: string; type?: string }
): void {
  const now = nowIso()
  sqlite
    .prepare<[string, string, string, string, string]>(
      `INSERT INTO entities (id, type, name, aliases_json, status, created_at, updated_at)
       VALUES (?, ?, ?, '[]', 'active', ?, ?)`
    )
    .run(seed.id, seed.type ?? 'character', seed.name, now, now)
}

function makeFactCandidate(
  subjectId: string,
  predicate: FactPredicate,
  overrides: Partial<Omit<ExtractedFact, 'subjectId' | 'predicate'>> = {}
): ExtractionCandidate {
  return {
    kind: 'fact',
    data: {
      subjectId,
      predicate,
      objectId: null,
      value: null,
      validFromTick: null,
      validToTick: null,
      timePrecision: 'unknown',
      narrativeMode: 'reality',
      truthStatus: 'true',
      quote: '雨落在城墙上',
      confidence: 0.92,
      ...overrides
    }
  }
}

/** Marks a draft revision analysis-ready with real extracted candidates. */
function markRevisionReady(
  sqlite: SqliteDatabase,
  chapterId: string,
  revisionId: string,
  candidates: readonly ExtractionCandidate[] = [],
  chapterTime: ChapterTime = TEST_CHAPTER_TIME
): void {
  const consistency = new ConsistencyRepository(sqlite)
  const revision = sqlite
    .prepare<[string], { content_text: string }>(
      'SELECT content_text FROM chapter_revisions WHERE id = ?'
    )
    .get(revisionId)
  if (revision === undefined) {
    throw new Error('测试版本不存在')
  }
  consistency.setAnalysisStatus(chapterId, revisionId, 'running')
  const runId = consistency.startExtractionRun({
    chapterId,
    revisionId,
    model: 'analysis-model',
    promptVersionId: 'chapter.extract.v1'
  })
  consistency.completeAnalysis({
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

/** Creates a draft, marks it ready, and commits it to Canon. */
function commitChapterWithFacts(
  fixture: HandlerFixture,
  chapterId: string,
  candidates: readonly ExtractionCandidate[] = [],
  content: string = '雨落在城墙上，钟声的结尾。'
): string {
  const chapters = new ChapterRepository(fixture.activeDb)
  const draft = chapters.createDraft(
    chapterId,
    { content, summary: `摘要-${chapterId}` },
    DRAFT_META
  )
  const revisionId = draft.revision!.id
  markRevisionReady(fixture.activeDb, chapterId, revisionId, candidates)
  chapters.commit(chapterId, revisionId)
  return revisionId
}

interface FactRowSeed {
  id: string
  subjectId?: string | null
  predicate: FactPredicate
  objectId?: string | null
  value?: string | null
  assertedInChapterId: string
  sourceRevisionId?: string | null
  sourceQuote?: string | null
  status?: 'active' | 'superseded' | 'retconned'
}

/** Inserts one fact row directly (used for world facts with subject_id NULL). */
function insertFactRow(sqlite: SqliteDatabase, seed: FactRowSeed): void {
  const now = nowIso()
  const valueJson =
    seed.value === undefined || seed.value === null ? null : JSON.stringify(seed.value)
  sqlite
    .prepare<
      [
        string,
        string | null,
        string,
        string | null,
        string | null,
        string,
        string,
        string | null,
        string | null,
        string,
        string,
        string
      ]
    >(
      `INSERT INTO facts (
         id, subject_id, predicate, object_id, value_json, valid_from_tick,
         valid_to_tick, time_precision, revealed_in_chapter_id, revealed_in_order,
         asserted_in_chapter_id, source_revision_id, source_quote, narrative_mode,
         truth_status, confidence, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, NULL, NULL, 'unknown', ?, 1, ?, ?, ?, 'reality', 'true', 1, ?, ?, ?)`
    )
    .run(
      seed.id,
      seed.subjectId ?? null,
      seed.predicate,
      seed.objectId ?? null,
      valueJson,
      seed.assertedInChapterId,
      seed.assertedInChapterId,
      seed.sourceRevisionId ?? null,
      seed.sourceQuote ?? null,
      seed.status ?? 'active',
      now,
      now
    )
}

/** Seeds a canon chapter with one active ability fact for Story Doctor IPC tests. */
function seedStoryDoctorFixture(fixture: HandlerFixture, chapterId = 'c1'): string {
  fixture.seedChapter(chapterId)
  const revisionId = commitChapterWithFacts(fixture, chapterId, [], '雨夜定稿正文。')
  insertTestEntity(fixture.activeDb, { id: 'entity-hero', name: '林昼' })
  insertFactRow(fixture.activeDb, {
    id: 'fact-ability',
    subjectId: 'entity-hero',
    predicate: 'has_ability',
    value: '灵视',
    assertedInChapterId: chapterId,
    sourceRevisionId: revisionId,
    sourceQuote: '林昼拥有灵视。'
  })
  return revisionId
}

/** Persists one proposed Story Doctor run that suppresses the seeded fact. */
function seedStoryDoctorRun(fixture: HandlerFixture, message = '移除林昼的灵视'): string {
  const doctor = new StoryDoctorRepository(fixture.activeDb)
  return doctor.createRun({
    message,
    interpretation: '移除灵视设定',
    model: 'test-model',
    promptVersionId: null,
    inputTokens: 10,
    outputTokens: 5,
    proposals: [
      {
        chapterId: 'c1',
        action: 'suppress',
        factId: 'fact-ability',
        patch: null,
        assertion: null,
        reason: '林昼并未觉醒灵视',
        explanation: '作者明确本章不应出现灵视设定',
        confidence: 0.95
      }
    ]
  })
}

function factStatus(sqlite: SqliteDatabase, factId: string): string | undefined {
  return sqlite
    .prepare<[string], { status: string }>('SELECT status FROM facts WHERE id = ?')
    .get(factId)?.status
}

function overrideStatuses(sqlite: SqliteDatabase): string[] {
  return sqlite
    .prepare<[], { status: string }>('SELECT status FROM fact_overrides ORDER BY rowid')
    .all()
    .map((row) => row.status)
}

/**
 * Seeds two (or more) canon chapters where chapter one owns `has_ability 灵视`
 * and every later chapter uses it, producing rule dependency edges.
 */
function seedDependencyChapters(
  fixture: HandlerFixture,
  chapterIds: readonly string[] = ['ch1', 'ch2']
): { heroId: string; chapters: ChapterRepository; revisionIds: string[] } {
  for (const chapterId of chapterIds) {
    fixture.seedChapter(chapterId)
  }
  const heroId = 'entity-hero'
  insertTestEntity(fixture.activeDb, { id: heroId, name: '林昼' })
  const chapters = new ChapterRepository(fixture.activeDb)
  const revisionIds = chapterIds.map((chapterId, index) => {
    const candidate =
      index === 0
        ? makeFactCandidate(heroId, 'has_ability', {
            value: '灵视',
            quote: '雨落在城墙上'
          })
        : makeFactCandidate(heroId, 'uses_ability', {
            value: '灵视',
            quote: '钟声的结尾'
          })
    return commitChapterWithFacts(fixture, chapterId, [candidate], `第${index + 1}章正文。`)
  })
  return { heroId, chapters, revisionIds }
}

/** Revises chapter one to drop the ability and returns pending downstream items. */
function createPendingImpactItems(fixture: HandlerFixture): {
  heroId: string
  chapters: ChapterRepository
  revisionId: string
  items: ImpactItemView[]
} {
  const { heroId, chapters } = seedDependencyChapters(fixture, ['ch1', 'ch2', 'ch3'])
  const started = chapters.startRevision('ch1')
  const revisionId = started.revision!.id
  markRevisionReady(fixture.activeDb, 'ch1', revisionId, [])
  chapters.commit('ch1', revisionId)
  const items = new ImpactRepository(fixture.activeDb)
    .getOverview()
    .impactItems.filter((item) => item.status === 'pending')
  if (items.length < 2) {
    throw new Error('测试夹具缺少待处理影响项')
  }
  return { heroId, chapters, revisionId, items }
}

/** Dumps every application table for no-write assertions. */
function snapshotDatabase(sqlite: SqliteDatabase): Record<string, unknown[]> {
  const tables = sqlite
    .prepare<[], { name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    .all()
  const result: Record<string, unknown[]> = {}
  for (const table of tables) {
    result[table.name] = sqlite
      .prepare<[], Record<string, unknown>>(`SELECT * FROM "${table.name}"`)
      .all()
  }
  return result
}

describe('createIpcHandlers', () => {
  let fixture: HandlerFixture

  beforeEach(() => {
    fixture = createFixture()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    dispose(fixture)
  })

  function replaceFixture(options: FixtureOptions = {}): void {
    dispose(fixture)
    fixture = createFixture(options)
  }

  it('registers every contracted channel exactly once', () => {
    const channels = [...Object.values(IpcChannels)].sort()
    expect(channels).toHaveLength(107)
    expect(Object.keys(fixture.handlers).sort()).toEqual(channels)
    for (const channel of channels) {
      expect(typeof fixture.handlers[channel]).toBe('function')
    }
    expect((fixture.handlers as Record<string, unknown>)['projects:unknown']).toBeUndefined()
  })

  it('returns app info including the workspace directory', async () => {
    const result = await fixture.handlers[IpcChannels.appGetInfo](undefined)
    expect(result).toEqual({
      ok: true,
      data: {
        version: '0.1.0',
        platform: 'win32',
        workspaceDir: join(fixture.dir, 'workspace')
      }
    })
  })

  it('lists projects through the registry', async () => {
    const result = await fixture.handlers[IpcChannels.projectsList](undefined)
    expect(result).toEqual({ ok: true, data: [fixture.project, fixture.secondProject] })
    expect(fixture.registry.calls.list).toBe(1)
  })

  it('rejects an invalid input envelope with INVALID_INPUT', async () => {
    expect(await fixture.handlers[IpcChannels.projectsList]({ extra: true })).toEqual(
      INVALID_INPUT
    )
    expect(await fixture.handlers[IpcChannels.projectsOpen]({})).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.aiClearKey]({ providerId: '' })).toEqual(
      INVALID_INPUT
    )
    expect(await fixture.handlers[IpcChannels.jobsGet]({ jobId: 42 })).toEqual(INVALID_INPUT)
  })

  it('creates a project and renames it', async () => {
    const createInput: ProjectCreateInput = {
      title: '新故事',
      permissionMode: 'director',
      reviewPreset: 'standard'
    }
    const created = await fixture.handlers[IpcChannels.projectsCreate](createInput)
    expect(created).toMatchObject({ ok: true, data: { name: '新故事', status: 'active' } })
    if (!created.ok) {
      throw new Error('expected project creation to succeed')
    }
    const createdProject = created.data as ProjectSummary

    const renamed = await fixture.handlers[IpcChannels.projectsRename]({
      projectId: createdProject.id,
      name: '改名后的故事'
    })
    expect(renamed).toMatchObject({ ok: true, data: { id: createdProject.id, name: '改名后的故事' } })

    expect(
      await fixture.handlers[IpcChannels.projectsRename]({
        projectId: createdProject.id,
        name: '   '
      })
    ).toEqual(INVALID_INPUT)
  })

  it('never returns a plaintext AI key in settings responses', async () => {
    const input: AiSettingsInput = {
      provider: {
        id: 'provider-1',
        name: 'DeepSeek',
        protocol: 'openai_compatible',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: RAW_KEY,
        defaultModel: 'deepseek-chat'
      }
    }

    const saved = await fixture.handlers[IpcChannels.aiSaveSettings](input)
    expect(saved).toMatchObject({
      ok: true,
      data: { defaultProviderId: 'provider-1', providers: [{ hasKey: true }] }
    })
    expect(JSON.stringify(saved)).not.toContain(RAW_KEY)

    const settings = await fixture.handlers[IpcChannels.aiGetSettings](undefined)
    expect(settings.ok).toBe(true)
    expect(JSON.stringify(settings)).not.toContain(RAW_KEY)
    expect(JSON.stringify(settings)).not.toContain('ipc-secret')
    if (!settings.ok) {
      throw new Error('expected settings to load')
    }
    const view = settings.data as {
      providers: Array<{ hasKey: boolean; keyMask: string | null }>
    }
    expect(view.providers[0]).toMatchObject({ hasKey: true, keyMask: 'sk-…3456' })
  })

  it('adds a missing character once without replacing the existing blueprint', async () => {
    const repo = new BlueprintRepository(fixture.activeDb)
    const plan = repo.saveDraft(CHAPTER_BLUEPRINT)
    const add = fixture.handlers[IpcChannels.blueprintAddEntity]
    const actor = { name: '父亲', type: 'character' as const, summary: '失明的放映员' }
    expect(await add(actor)).toMatchObject({ ok: true, data: { entities: [actor] } })
    const id = repo.get()!.entities[0]!.id
    expect(await add({ ...actor, name: ' 父亲 ' })).toMatchObject({ ok: false })
    expect(await add({ ...actor, type: 'item', name: '铜钥匙' })).toMatchObject({ ok: true })
    expect(repo.get()!.entities.map((item) => item.id)).toContain(id)
    expect(repo.get()!.planItems).toEqual(plan.planItems)
    repo.approveAnchor(plan.anchors[0]!.id)
    repo.approve()
    expect(await add({ ...actor, name: '阿棠' })).toMatchObject({ ok: false })
  })

  it('maps BLUEPRINT_NOT_READY from the blueprint service', async () => {
    const result = await fixture.handlers[IpcChannels.blueprintApprove](undefined)
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'BLUEPRINT_NOT_READY',
        message: '请先批准全部必选锚点并生成规划'
      }
    })
  })

  it('adds, edits, moves, and deletes plan items through the blueprint channels', async () => {
    ensureApprovedBlueprint(fixture)
    const initial = await fixture.handlers[IpcChannels.blueprintGet](undefined)
    if (!initial.ok) throw new Error('expected blueprint')
    const initialView = initial.data as BlueprintView
    const volume = initialView.planItems.find((item) => item.level === 'volume')!

    const addedFirst = await fixture.handlers[IpcChannels.blueprintAddPlanItem]({
      parentId: volume.id,
      level: 'chapter',
      title: '  第一章 新章  ',
      summary: '新章摘要',
      beats: ['  节拍一  ', '节拍二']
    })
    expect(addedFirst).toMatchObject({
      ok: true,
      data: {
        approved: false,
        planItems: expect.arrayContaining([
          expect.objectContaining({
            parentId: volume.id,
            level: 'chapter',
            title: '第一章 新章',
            summary: '新章摘要',
            beats: ['节拍一', '节拍二'],
            status: 'proposed',
            order: 0
          })
        ])
      }
    })
    if (!addedFirst.ok) throw new Error('expected add to succeed')
    const firstChapter = (addedFirst.data as BlueprintView).planItems.find(
      (item) => item.title === '第一章 新章'
    )!

    const addedSecond = await fixture.handlers[IpcChannels.blueprintAddPlanItem]({
      parentId: volume.id,
      level: 'chapter',
      title: '第二章 续章'
    })
    if (!addedSecond.ok) throw new Error('expected second add to succeed')
    const secondChapter = (addedSecond.data as BlueprintView).planItems.find(
      (item) => item.title === '第二章 续章'
    )!
    expect(secondChapter).toMatchObject({ summary: '', beats: [], order: 1 })

    const moved = await fixture.handlers[IpcChannels.blueprintMovePlanItem]({
      id: secondChapter.id,
      direction: 'up'
    })
    expect(moved.ok).toBe(true)
    if (moved.ok) {
      const chapters = (moved.data as BlueprintView).planItems
        .filter((item) => item.parentId === volume.id)
        .sort((a, b) => a.order - b.order)
      expect(chapters.map((item) => item.title)).toEqual(['第二章 续章', '第一章 新章'])
    }

    const updated = await fixture.handlers[IpcChannels.blueprintUpdatePlanItem]({
      id: firstChapter.id,
      patch: { title: '第一章 修订', summary: '改后摘要', beats: ['改后节拍'], status: 'approved' }
    })
    expect(updated).toMatchObject({
      ok: true,
      data: {
        planItems: expect.arrayContaining([
          expect.objectContaining({
            id: firstChapter.id,
            title: '第一章 修订',
            summary: '改后摘要',
            beats: ['改后节拍'],
            status: 'approved'
          })
        ])
      }
    })

    const deleted = await fixture.handlers[IpcChannels.blueprintDeletePlanItem]({
      id: secondChapter.id
    })
    expect(deleted.ok).toBe(true)
    if (deleted.ok) {
      const remaining = (deleted.data as BlueprintView).planItems
      expect(remaining.find((item) => item.id === secondChapter.id)).toBeUndefined()
      expect(remaining.find((item) => item.id === firstChapter.id)?.order).toBe(0)
    }
  })

  it('validates plan structure payloads and maps repository errors', async () => {
    ensureApprovedBlueprint(fixture)
    const initial = await fixture.handlers[IpcChannels.blueprintGet](undefined)
    if (!initial.ok) throw new Error('expected blueprint')
    const volume = (initial.data as BlueprintView).planItems.find(
      (item) => item.level === 'volume'
    )!

    const manyBeats = Array.from({ length: 21 }, (_, index) => `节拍${index}`)
    const invalidAdds: unknown[] = [
      { parentId: null, level: 'volume' },
      { parentId: null, level: 'volume', title: '   ' },
      { parentId: null, level: 'volume', title: 'x'.repeat(201) },
      { parentId: null, level: 'book', title: '新卷' },
      { parentId: null, level: 'volume', title: '新卷', beats: [''] },
      { parentId: null, level: 'volume', title: '新卷', beats: ['a'.repeat(201)] },
      { parentId: null, level: 'volume', title: '新卷', beats: manyBeats },
      { parentId: null, level: 'volume', title: '新卷', extra: true }
    ]
    for (const payload of invalidAdds) {
      expect(await fixture.handlers[IpcChannels.blueprintAddPlanItem](payload)).toEqual(
        INVALID_INPUT
      )
    }
    expect(
      await fixture.handlers[IpcChannels.blueprintUpdatePlanItem]({
        id: volume.id,
        patch: { status: 'bogus' }
      })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.blueprintUpdatePlanItem]({
        id: volume.id,
        patch: { beats: ['a'.repeat(201)] }
      })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.blueprintUpdatePlanItem]({
        id: volume.id,
        patch: { beats: manyBeats }
      })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.blueprintMovePlanItem]({
        id: volume.id,
        direction: 'left'
      })
    ).toEqual(INVALID_INPUT)

    expect(
      await fixture.handlers[IpcChannels.blueprintAddPlanItem]({
        parentId: null,
        level: 'chapter',
        title: '无父章节'
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '规划层级无效' }
    })
    expect(await fixture.handlers[IpcChannels.blueprintDeletePlanItem]({ id: 'missing' })).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '规划项不存在' }
    })
    expect(
      await fixture.handlers[IpcChannels.blueprintMovePlanItem]({ id: 'missing', direction: 'down' })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '规划项不存在' }
    })

    fixture.registry.activeProject = null
    expect(
      await fixture.handlers[IpcChannels.blueprintAddPlanItem]({
        parentId: null,
        level: 'volume',
        title: '新卷'
      })
    ).toEqual(NO_ACTIVE_PROJECT)
    expect(
      await fixture.handlers[IpcChannels.blueprintDeletePlanItem]({ id: volume.id })
    ).toEqual(NO_ACTIVE_PROJECT)
    expect(
      await fixture.handlers[IpcChannels.blueprintMovePlanItem]({ id: volume.id, direction: 'up' })
    ).toEqual(NO_ACTIVE_PROJECT)
  })

  it('reparents plan nodes through IPC and validates payloads and hierarchy errors', async () => {
    ensureApprovedBlueprint(fixture)
    const initial = await fixture.handlers[IpcChannels.blueprintGet](undefined)
    if (!initial.ok) throw new Error('expected blueprint')
    const volume = (initial.data as BlueprintView).planItems.find(
      (item) => item.level === 'volume'
    )!

    const addedVolume = await fixture.handlers[IpcChannels.blueprintAddPlanItem]({
      parentId: null,
      level: 'volume',
      title: '第二卷 新篇'
    })
    if (!addedVolume.ok) throw new Error('expected volume add to succeed')
    const secondVolume = (addedVolume.data as BlueprintView).planItems.find(
      (item) => item.title === '第二卷 新篇'
    )!
    const addedChapter = await fixture.handlers[IpcChannels.blueprintAddPlanItem]({
      parentId: volume.id,
      level: 'chapter',
      title: '移动章节'
    })
    if (!addedChapter.ok) throw new Error('expected chapter add to succeed')
    const chapter = (addedChapter.data as BlueprintView).planItems.find(
      (item) => item.title === '移动章节'
    )!
    const addedArc = await fixture.handlers[IpcChannels.blueprintAddPlanItem]({
      parentId: volume.id,
      level: 'arc',
      title: '移动弧线'
    })
    if (!addedArc.ok) throw new Error('expected arc add to succeed')
    const arc = (addedArc.data as BlueprintView).planItems.find(
      (item) => item.title === '移动弧线'
    )!

    const movedChapter = await fixture.handlers[IpcChannels.blueprintReparentPlanItem]({
      id: chapter.id,
      parentId: secondVolume.id
    })
    expect(movedChapter).toMatchObject({
      ok: true,
      data: {
        planItems: expect.arrayContaining([
          expect.objectContaining({
            id: chapter.id,
            parentId: secondVolume.id,
            level: 'chapter',
            order: 0
          })
        ])
      }
    })
    const movedArc = await fixture.handlers[IpcChannels.blueprintReparentPlanItem]({
      id: arc.id,
      parentId: secondVolume.id
    })
    expect(movedArc).toMatchObject({
      ok: true,
      data: {
        planItems: expect.arrayContaining([
          expect.objectContaining({
            id: arc.id,
            parentId: secondVolume.id,
            level: 'arc',
            order: 1
          })
        ])
      }
    })

    for (const payload of [
      {},
      { id: '', parentId: volume.id },
      { id: chapter.id },
      { id: chapter.id, parentId: 42 },
      { id: chapter.id, parentId: null, extra: true }
    ]) {
      expect(await fixture.handlers[IpcChannels.blueprintReparentPlanItem](payload)).toEqual(
        INVALID_INPUT
      )
    }

    expect(
      await fixture.handlers[IpcChannels.blueprintReparentPlanItem]({
        id: volume.id,
        parentId: secondVolume.id
      })
    ).toEqual({ ok: false, error: { code: 'INVALID_INPUT', message: '规划层级无效' } })
    expect(
      await fixture.handlers[IpcChannels.blueprintReparentPlanItem]({
        id: chapter.id,
        parentId: null
      })
    ).toEqual({ ok: false, error: { code: 'INVALID_INPUT', message: '规划层级无效' } })
    expect(
      await fixture.handlers[IpcChannels.blueprintReparentPlanItem]({
        id: 'missing',
        parentId: null
      })
    ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: '规划项不存在' } })
    expect(
      await fixture.handlers[IpcChannels.blueprintReparentPlanItem]({
        id: chapter.id,
        parentId: 'missing'
      })
    ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: '父规划项不存在' } })

    fixture.registry.activeProject = null
    expect(
      await fixture.handlers[IpcChannels.blueprintReparentPlanItem]({
        id: chapter.id,
        parentId: secondVolume.id
      })
    ).toEqual(NO_ACTIVE_PROJECT)
  })

  it('reads and writes the L1 context budget through IPC with validation', async () => {
    expect(await fixture.handlers[IpcChannels.aiGetL1ContextBudget](undefined)).toEqual({
      ok: true,
      data: { budgetTokens: 16000 }
    })
    expect(
      await fixture.handlers[IpcChannels.aiSetL1ContextBudget]({ budgetTokens: 24000 })
    ).toEqual({ ok: true, data: { budgetTokens: 24000 } })
    expect(await fixture.handlers[IpcChannels.aiGetL1ContextBudget](undefined)).toEqual({
      ok: true,
      data: { budgetTokens: 24000 }
    })

    for (const payload of [
      {},
      { budgetTokens: 999 },
      { budgetTokens: 100001 },
      { budgetTokens: 1500.5 },
      { budgetTokens: '2000' },
      { budgetTokens: 2000, extra: true },
      null,
      undefined
    ]) {
      expect(await fixture.handlers[IpcChannels.aiSetL1ContextBudget](payload)).toEqual(
        INVALID_INPUT
      )
    }
    expect(await fixture.handlers[IpcChannels.aiGetL1ContextBudget]({ extra: true })).toEqual(
      INVALID_INPUT
    )
    expect(await fixture.handlers[IpcChannels.aiGetL1ContextBudget](undefined)).toEqual({
      ok: true,
      data: { budgetTokens: 24000 }
    })

    // The setting is library-level and works without an active project.
    fixture.registry.activeProject = null
    expect(await fixture.handlers[IpcChannels.aiGetL1ContextBudget](undefined)).toEqual({
      ok: true,
      data: { budgetTokens: 24000 }
    })
    expect(
      await fixture.handlers[IpcChannels.aiSetL1ContextBudget]({ budgetTokens: 1000 })
    ).toEqual({ ok: true, data: { budgetTokens: 1000 } })
  })

  it('applies an updated L1 context budget to review jobs on the open runtime', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue({ issues: [] }, { inputTokens: 10, outputTokens: 5 })
    replaceFixture({ aiSettings: new StubAiSettings(provider) })
    seedReviewDraft(fixture)

    const first = await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: 'p1' })
    if (!first.ok) throw new Error('expected review job to start')
    await waitForJob(fixture.jobRepo, (first.data as JobRecord).id, 'done')
    const firstView = await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1' })
    if (!firstView.ok) throw new Error('expected review view')
    const firstRun = (firstView.data as ChapterReviewView).runs[0]!
    expect(firstRun.contextTrim).toMatchObject({ budgetTokens: 16000, trimmed: false })

    expect(
      await fixture.handlers[IpcChannels.aiSetL1ContextBudget]({ budgetTokens: 1000 })
    ).toEqual({ ok: true, data: { budgetTokens: 1000 } })

    provider.enqueue({ issues: [] }, { inputTokens: 10, outputTokens: 5 })
    const second = await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: 'p1' })
    if (!second.ok) throw new Error('expected review job to start')
    await waitForJob(fixture.jobRepo, (second.data as JobRecord).id, 'done')
    const secondView = await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1' })
    if (!secondView.ok) throw new Error('expected review view')
    const secondRun = (secondView.data as ChapterReviewView).runs[0]!
    expect(secondRun.id).not.toBe(firstRun.id)
    expect(secondRun.contextTrim).toMatchObject({ budgetTokens: 1000 })
  })

  it('returns NO_ACTIVE_PROJECT for project-scoped channels', async () => {
    fixture.registry.activeProject = null
    expect(await fixture.handlers[IpcChannels.blueprintGet](undefined)).toEqual(NO_ACTIVE_PROJECT)
    expect(await fixture.handlers[IpcChannels.jobsGet]({ jobId: 'any' })).toEqual(NO_ACTIVE_PROJECT)
    expect(await fixture.handlers[IpcChannels.blueprintApprove](undefined)).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.chaptersList](undefined)).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.chaptersGet]({ chapterId: 'p1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'p1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: 'p1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: 'p1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(
      await fixture.handlers[IpcChannels.reviewsDismiss]({ issueId: 'i1', reason: '误报' })
    ).toEqual(NO_ACTIVE_PROJECT)
    expect(await fixture.handlers[IpcChannels.candidatesAccept]({ candidateId: 'c1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.candidatesReject]({ candidateId: 'c1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.styleGet](undefined)).toEqual(NO_ACTIVE_PROJECT)
    expect(await fixture.handlers[IpcChannels.styleSave](STYLE_INPUT)).toEqual(NO_ACTIVE_PROJECT)
    expect(await fixture.handlers[IpcChannels.reviewsInbox](undefined)).toEqual(NO_ACTIVE_PROJECT)
    expect(await fixture.handlers[IpcChannels.reviewsRunVolume]({ volumeId: 'v1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.reviewsRunBook](undefined)).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(
      await fixture.handlers[IpcChannels.reviewsInboxDismiss]({ issueId: 'i1', reason: '误报' })
    ).toEqual(NO_ACTIVE_PROJECT)
    expect(await fixture.handlers[IpcChannels.exportsSnapshot]({ format: 'markdown' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(
      await fixture.handlers[IpcChannels.chaptersRevisions]({ chapterId: 'c1' })
    ).toEqual(NO_ACTIVE_PROJECT)
    expect(
      await fixture.handlers[IpcChannels.chaptersRollback]({
        chapterId: 'c1',
        revisionId: 'rev-1'
      })
    ).toEqual(NO_ACTIVE_PROJECT)
    expect(
      await fixture.handlers[IpcChannels.storyDoctorPropose]({ message: '移除灵视' })
    ).toEqual(NO_ACTIVE_PROJECT)
    expect(await fixture.handlers[IpcChannels.storyDoctorRuns](undefined)).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.storyDoctorGet]({ runId: 'run-1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.storyDoctorApply]({ runId: 'run-1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.storyDoctorReject]({ runId: 'run-1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.storyDoctorUndo]({ runId: 'run-1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
  })

  it('recovers only the latest wizard attempt and falls back to the saved seed', async () => {
    const resume = () => fixture.handlers[IpcChannels.blueprintResume](undefined)
    const seed = '窗外的风'
    const direction = { id: 'rain', title: '雨', tone: '轻松', summary: '一场雨' }
    const intake = { premise: '雨夜', anchors: [], gaps: [], directions: [direction] }
    fixture.activeDb.prepare('UPDATE project SET seed_text=?').run(seed)
    expect(await resume()).toMatchObject({ ok: true, data: { seed, intake: null } })
    const job = fixture.jobRepo.create({ type: 'blueprint', targetType: 'intake', inputJson: JSON.stringify({ seed }) })
    fixture.jobRepo.update(job.id, { status: 'done', outputJson: JSON.stringify(intake) })
    expect(await resume()).toMatchObject({ data: { seed, intake, directionId: null } })
    const failed = fixture.jobRepo.create({ type: 'blueprint', targetType: 'generate', inputJson: JSON.stringify({ intake, direction }) })
    fixture.jobRepo.update(failed.id, { status: 'error' })
    expect(await resume()).toMatchObject({ data: { seed, intake, directionId: 'rain' } })
    fixture.jobRepo.create({ type: 'blueprint', targetType: 'intake', inputJson: 'bad' })
    expect(await resume()).toMatchObject({ data: { seed, intake: null } })
    expect(countJobs(fixture.activeDb)).toBe(3)
  })

  it('returns the empty blueprint as null for a fresh project', async () => {
    const result = await fixture.handlers[IpcChannels.blueprintGet](undefined)
    expect(result).toEqual({ ok: true, data: null })
  })

  it('gets a job record or null', async () => {
    // Build the runtime before persisting a row: a row that predates the
    // runtime belongs to a previous process and is failed during build.
    expect(await fixture.handlers[IpcChannels.jobsGet]({ jobId: 'missing' })).toEqual({
      ok: true,
      data: null
    })
    const job = fixture.jobRepo.create({ type: 'blueprint' })

    expect(await fixture.handlers[IpcChannels.jobsGet]({ jobId: job.id })).toEqual({
      ok: true,
      data: job
    })
  })

  it('cancels a job and returns the resulting record', async () => {
    // Build the runtime first so the persisted row is not treated as an orphan.
    expect(await fixture.handlers[IpcChannels.blueprintGet](undefined)).toEqual({
      ok: true,
      data: null
    })
    const job = fixture.jobRepo.create({ type: 'blueprint' })

    const result = await fixture.handlers[IpcChannels.jobsCancel]({ jobId: job.id })
    if (!result.ok) {
      throw new Error(`expected cancel to succeed: ${JSON.stringify(result.error)}`)
    }
    expect(result.data).toMatchObject({ id: job.id, status: 'cancelled' })
    expect(fixture.jobRepo.get(job.id)?.status).toBe('cancelled')
  })

  it('maps a missing job to NOT_FOUND', async () => {
    const result = await fixture.handlers[IpcChannels.jobsCancel]({ jobId: 'missing' })
    expect(result).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '任务不存在' }
    })
  })

  it('starts intake against the active project and injects its project id', async () => {
    const result = await fixture.handlers[IpcChannels.blueprintIntake]({
      seed: '雨夜，失忆少年听见影子的低语。'
    })
    if (!result.ok) {
      throw new Error(`expected intake to start: ${JSON.stringify(result.error)}`)
    }
    const job = result.data as JobRecord
    expect(job).toMatchObject({ type: 'blueprint', status: 'queued' })
    expect(JSON.parse(job.inputJson ?? 'null')).toEqual({
      seed: '雨夜，失忆少年听见影子的低语。',
      projectId: fixture.project.id
    })

    // No provider is configured in the fixture, so `aiSettings.resolve()` fails
    // inside the job; waiting for the terminal row proves the runtime wired it.
    const failed = await waitForJob(fixture.jobRepo, job.id, 'error')
    expect(failed.error).toContain('尚未配置 AI 服务商')
  })

  it('rejects blueprint starts whose projectId does not match the active project', async () => {
    const result = await fixture.handlers[IpcChannels.blueprintIntake]({
      seed: '雨夜，失忆少年听见影子的低语。',
      projectId: fixture.secondProject.id
    })
    expect(result).toEqual(PROJECT_MISMATCH)
    expect(countJobs(fixture.activeDb)).toBe(0)
  })

  it('maps unknown errors to a generic INTERNAL error without leaking details', async () => {
    fixture.registry.list = () => {
      throw new Error('boom sk-secret-stack')
    }

    const result = await fixture.handlers[IpcChannels.projectsList](undefined)
    expect(result).toEqual(INTERNAL)
    expect(JSON.stringify(result)).not.toContain('boom')
    expect(JSON.stringify(result)).not.toContain('sk-secret')
  })

  // R18/R6: rows left queued/running/paused by a previous process must not
  // dead-end navigation after a restart; runtime build fails them instead, and
  // only a job live in this process blocks.
  it.each(['queued', 'running', 'paused'] as const)(
    'fails a persisted %s job from a previous process without blocking open/close/delete',
    async (status) => {
      const orphan = fixture.jobRepo.create({ type: 'blueprint' })
      if (status === 'running') {
        fixture.jobRepo.update(orphan.id, { status: 'running', startedAt: nowIso() })
      } else if (status === 'paused') {
        fixture.jobRepo.update(orphan.id, { status: 'paused' })
      }

      const opened = await fixture.handlers[IpcChannels.projectsOpen]({
        projectId: fixture.secondProject.id
      })
      expect(opened).toEqual({ ok: true, data: fixture.secondProject })
      expect(fixture.registry.calls.open).toBe(1)

      const failed = fixture.jobRepo.get(orphan.id)
      expect(failed).toMatchObject({ status: 'error', error: ORPHANED_JOB_ERROR })
      expect(failed?.finishedAt).toEqual(expect.any(String))

      expect((await fixture.handlers[IpcChannels.projectsClose](undefined)).ok).toBe(true)
      expect(fixture.registry.calls.close).toBe(1)

      expect(
        (
          await fixture.handlers[IpcChannels.projectsDelete]({
            projectId: fixture.secondProject.id
          })
        ).ok
      ).toBe(true)
      expect(fixture.registry.calls.delete).toBe(1)
    }
  )

  it('fails persisted orphan jobs while building the runtime for the active project', async () => {
    const queued = fixture.jobRepo.create({ type: 'blueprint', inputJson: '{"seed":"q"}' })
    const running = fixture.jobRepo.create({ type: 'blueprint' })
    fixture.jobRepo.update(running.id, {
      status: 'running',
      progress: 0.3,
      startedAt: '2026-12-15T09:00:00.000Z'
    })
    const paused = fixture.jobRepo.create({ type: 'review' })
    fixture.jobRepo.update(paused.id, { status: 'paused' })
    const done = fixture.jobRepo.create({ type: 'summary' })
    fixture.jobRepo.update(done.id, { status: 'done', finishedAt: '2026-12-15T08:00:00.000Z' })

    // jobs:get builds the runtime for the active project on first use.
    const result = await fixture.handlers[IpcChannels.jobsGet]({ jobId: running.id })
    if (!result.ok) {
      throw new Error(`expected jobs:get to succeed: ${JSON.stringify(result.error)}`)
    }
    const job = result.data as JobRecord | null
    expect(job).toMatchObject({
      id: running.id,
      status: 'error',
      error: ORPHANED_JOB_ERROR,
      progress: 0.3,
      startedAt: '2026-12-15T09:00:00.000Z'
    })
    expect(job?.finishedAt).toEqual(expect.any(String))

    for (const id of [queued.id, paused.id]) {
      const failed = fixture.jobRepo.get(id)
      expect(failed).toMatchObject({ status: 'error', error: ORPHANED_JOB_ERROR })
      expect(failed?.finishedAt).toEqual(expect.any(String))
    }
    expect(fixture.jobRepo.get(queued.id)?.inputJson).toBe('{"seed":"q"}')
    expect(fixture.jobRepo.get(done.id)).toMatchObject({
      status: 'done',
      finishedAt: '2026-12-15T08:00:00.000Z'
    })
  })

  it('leaves live in-process jobs untouched by runtime-dependent APIs', async () => {
    const provider = new HangingProvider()
    replaceFixture({ aiSettings: new StubAiSettings(provider) })

    const started = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '雨夜' })
    if (!started.ok) {
      throw new Error(`expected intake to start: ${JSON.stringify(started.error)}`)
    }
    const runningJob = started.data as JobRecord
    await provider.started

    const queuedStart = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '雨夜续' })
    if (!queuedStart.ok) {
      throw new Error(`expected intake to queue: ${JSON.stringify(queuedStart.error)}`)
    }
    const queuedJob = queuedStart.data as JobRecord

    // These APIs reuse the cached runtime; live rows owned by this process
    // must never be mistaken for orphaned rows from a previous process.
    expect(await fixture.handlers[IpcChannels.blueprintGet](undefined)).toEqual({
      ok: true,
      data: null
    })
    expect(await fixture.handlers[IpcChannels.jobsGet]({ jobId: runningJob.id })).toMatchObject({
      ok: true,
      data: { id: runningJob.id, status: 'running' }
    })
    expect(await fixture.handlers[IpcChannels.jobsGet]({ jobId: queuedJob.id })).toMatchObject({
      ok: true,
      data: { id: queuedJob.id, status: 'queued' }
    })
    expect(fixture.jobRepo.get(runningJob.id)?.status).toBe('running')
    expect(fixture.jobRepo.get(queuedJob.id)?.status).toBe('queued')

    expect((await fixture.handlers[IpcChannels.jobsCancel]({ jobId: queuedJob.id })).ok).toBe(true)
    expect((await fixture.handlers[IpcChannels.jobsCancel]({ jobId: runningJob.id })).ok).toBe(true)
    await provider.settled
    await waitForJob(fixture.jobRepo, runningJob.id, 'cancelled')
    await waitForJob(fixture.jobRepo, queuedJob.id, 'cancelled')
  })

  it('blocks open/close/delete while a live job is running', async () => {
    const provider = new HangingProvider()
    replaceFixture({ aiSettings: new StubAiSettings(provider) })

    const started = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '雨夜' })
    if (!started.ok) {
      throw new Error(`expected intake to start: ${JSON.stringify(started.error)}`)
    }
    const job = started.data as JobRecord
    await provider.started

    const callsBefore = { ...fixture.registry.calls }
    expect(
      await fixture.handlers[IpcChannels.projectsOpen]({ projectId: fixture.secondProject.id })
    ).toEqual(JOB_RUNNING)
    expect(await fixture.handlers[IpcChannels.projectsClose](undefined)).toEqual(JOB_RUNNING)
    expect(
      await fixture.handlers[IpcChannels.projectsDelete]({ projectId: fixture.secondProject.id })
    ).toEqual(JOB_RUNNING)
    expect(fixture.registry.calls).toEqual(callsBefore)
    expect(fixture.registry.activeProject?.summary.id).toBe(fixture.project.id)

    expect((await fixture.handlers[IpcChannels.jobsCancel]({ jobId: job.id })).ok).toBe(true)
    await provider.settled
    await waitForJob(fixture.jobRepo, job.id, 'cancelled')
  })

  it('allows reopening the old project after cancelling a live job and switching', async () => {
    const provider = new HangingProvider()
    replaceFixture({ aiSettings: new StubAiSettings(provider) })

    const started = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '雨夜' })
    if (!started.ok) {
      throw new Error(`expected intake to start: ${JSON.stringify(started.error)}`)
    }
    const job = started.data as JobRecord
    await provider.started

    expect(
      await fixture.handlers[IpcChannels.projectsOpen]({ projectId: fixture.secondProject.id })
    ).toEqual(JOB_RUNNING)

    const cancelled = await fixture.handlers[IpcChannels.jobsCancel]({ jobId: job.id })
    expect(cancelled).toMatchObject({ ok: true, data: { id: job.id, status: 'cancelled' } })
    await provider.settled

    const switched = await fixture.handlers[IpcChannels.projectsOpen]({
      projectId: fixture.secondProject.id
    })
    expect(switched).toEqual({ ok: true, data: fixture.secondProject })
    expect(fixture.registry.activeProject?.summary.id).toBe(fixture.secondProject.id)

    const reopened = await fixture.handlers[IpcChannels.projectsOpen]({
      projectId: fixture.project.id
    })
    expect(reopened).toEqual({ ok: true, data: fixture.project })
    expect(fixture.registry.activeProject?.summary.id).toBe(fixture.project.id)
  })

  it('appends to an approved empty volume without reopening or renumbering earlier chapters', async () => {
    const append = fixture.handlers[IpcChannels.chaptersAppend]
    const input = { title: ' 第一章 ', summary: '钥匙' }
    expect(await append(input)).toMatchObject({ ok: false, error: { code: 'BLUEPRINT_NOT_READY' } })
    const repo = new BlueprintRepository(fixture.activeDb)
    const view = repo.saveDraft(CHAPTER_BLUEPRINT)
    repo.approveAnchor(view.anchors[0]!.id)
    repo.approve()
    expect(await append({ ...input, title: '  ' })).toEqual(INVALID_INPUT)
    const first = await append(input)
    expect(first).toMatchObject({ ok: true, data: [{ title: '第一章', order: 1 }] })
    const chapters = new ChapterRepository(fixture.activeDb)
    const original = chapters.list()[0]!
    expect(chapters.get(original.id).plan.summary).toBe('钥匙')
    expect(await append({ ...input, title: '第二章' })).toMatchObject({
      ok: true, data: [original, { title: '第二章', order: 2, volumeId: original.volumeId }]
    })
    expect(repo.get()?.approved).toBe(true)
    expect(chapters.materializeFromPlan()).toBe(0)
    expect(chapters.list()).toHaveLength(2)
  })

  it('materializes approved chapters lazily through chapters:list', async () => {
    fixture.seedChapterPlan('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    expect(chapterRepo.list()).toEqual([])

    const result = await fixture.handlers[IpcChannels.chaptersList](undefined)
    expect(result).toMatchObject({
      ok: true,
      data: [{ id: 'p1', status: 'planned', wordCount: 0 }]
    })
    expect(chapterRepo.list()).toHaveLength(1)
  })

  it('validates chapter input and returns ChapterView through IPC', async () => {
    fixture.seedChapter('p1')

    const result = await fixture.handlers[IpcChannels.chaptersGet]({ chapterId: 'p1' })
    expect(result).toMatchObject({ ok: true, data: { chapter: { id: 'p1' } } })

    expect(await fixture.handlers[IpcChannels.chaptersGet]({})).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.chaptersGet]({ chapterId: 'missing' })).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '章节不存在' }
    })
  })

  it('returns null analysis before a chapter has a revision', async () => {
    fixture.seedChapter('p1')

    expect(await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'p1' })).toEqual({
      ok: true,
      data: null
    })
    // An unknown chapter also has no analysis rather than a NOT_FOUND error.
    expect(await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'missing' })).toEqual({
      ok: true,
      data: null
    })
    expect(await fixture.handlers[IpcChannels.chaptersAnalysis]({})).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: '' })).toEqual(
      INVALID_INPUT
    )
    expect(
      await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'p1', extra: true })
    ).toEqual(INVALID_INPUT)
  })

  it('returns the analysis view for the current revision', async () => {
    fixture.seedChapter('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    const created = chapterRepo.createDraft(
      'p1',
      { content: '初稿正文。', summary: '初稿摘要。' },
      DRAFT_META
    )
    const revisionId = created.revision!.id

    const fresh = await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'p1' })
    expect(fresh).toEqual({
      ok: true,
      data: {
        chapterId: 'p1',
        revisionId,
        status: 'none',
        extractionRunId: null,
        candidates: { total: 0, pending: 0, accepted: 0, rejected: 0 },
        issues: [],
        chapterTime: null
      }
    })

    markAnalysisReady(fixture.activeDb, 'p1', revisionId)
    const ready = await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'p1' })
    expect(ready).toMatchObject({
      ok: true,
      data: {
        chapterId: 'p1',
        revisionId,
        status: 'ready',
        extractionRunId: expect.any(String)
      }
    })
  })

  it('recovers orphaned running analyses when the project runtime is built', async () => {
    fixture.seedChapter('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    const created = chapterRepo.createDraft(
      'p1',
      { content: '中断的分析正文。', summary: '中断的分析摘要。' },
      DRAFT_META
    )
    const revisionId = created.revision!.id
    const now = nowIso()
    fixture.activeDb
      .prepare<[string]>(
        "UPDATE chapter_revisions SET analysis_status = 'running', analysis_error = NULL WHERE id = ?"
      )
      .run(revisionId)
    fixture.activeDb
      .prepare<[string, string, string]>(
        `INSERT INTO extraction_runs (id, chapter_id, revision_id, status, started_at)
         VALUES (?, 'p1', ?, 'running', ?)`
      )
      .run(newId(), revisionId, now)

    // The first runtime-constructing call recovers the orphaned rows.
    const result = await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'p1' })
    expect(result).toMatchObject({
      ok: true,
      data: { chapterId: 'p1', revisionId, status: 'error' }
    })
    expect(
      fixture.activeDb
        .prepare<[], { status: string; error: string | null }>(
          'SELECT status, error FROM extraction_runs'
        )
        .get()
    ).toEqual({ status: 'error', error: '应用重启，分析已中断' })
    expect(
      fixture.activeDb
        .prepare<[string], { analysis_error: string | null }>(
          'SELECT analysis_error FROM chapter_revisions WHERE id = ?'
        )
        .get(revisionId)
    ).toEqual({ analysis_error: '应用重启，分析已中断' })
  })

  it('starts an analysis job and reports the resulting analysis view', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(
      {
        facts: [],
        events: [],
        knowledge: [],
        foreshadows: [],
        chapterTime: { label: null, startTick: null, endTick: null }
      },
      { inputTokens: 25, outputTokens: 5 }
    )
    replaceFixture({ aiSettings: new StubAiSettings(provider) })
    fixture.seedChapter('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    const created = chapterRepo.createDraft(
      'p1',
      { content: '初稿正文。', summary: '初稿摘要。' },
      DRAFT_META
    )
    const revisionId = created.revision!.id

    const started = await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: 'p1' })
    if (!started.ok) {
      throw new Error(`expected analysis to start: ${JSON.stringify(started.error)}`)
    }
    const job = started.data as JobRecord
    expect(job).toMatchObject({ type: 'extraction', status: 'queued' })
    // The job input carries only chapter/revision ids: no AI provider or key
    // material can cross the IPC boundary.
    expect(JSON.parse(job.inputJson ?? 'null')).toEqual({ chapterId: 'p1', revisionId })
    expect(JSON.stringify(started)).not.toContain('sk-')
    expect(rawJobTarget(fixture.activeDb, job.id)).toEqual({
      target_type: 'chapter',
      target_id: 'p1'
    })

    const done = await waitForJob(fixture.jobRepo, job.id, 'done')
    expect(JSON.parse(done.outputJson ?? 'null')).toEqual({ chapterId: 'p1', revisionId })

    const analysis = await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'p1' })
    expect(analysis).toMatchObject({
      ok: true,
      data: {
        chapterId: 'p1',
        revisionId,
        status: 'ready',
        candidates: { total: 0, pending: 0, accepted: 0, rejected: 0 }
      }
    })
    expect(fixture.usage.list(fixture.project.id)).toContainEqual(
      expect.objectContaining({
        projectId: fixture.project.id,
        feature: 'extraction',
        providerId: 'stub-provider',
        model: 'stub-model',
        inputTokens: 25
      })
    )
  })

  it('validates analysis job inputs and rejects a non-current revision', async () => {
    fixture.seedChapter('p1')

    expect(await fixture.handlers[IpcChannels.chaptersAnalyze]({})).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: '' })).toEqual(
      INVALID_INPUT
    )
    expect(
      await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: 'p1', revisionId: '' })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: 'p1', extra: true })
    ).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: 'p1' })).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '版本不存在' }
    })
    expect(await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: 'missing' })).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '章节不存在' }
    })

    const chapterRepo = new ChapterRepository(fixture.activeDb)
    chapterRepo.createDraft('p1', { content: '初稿正文。', summary: '初稿摘要。' }, DRAFT_META)
    expect(
      await fixture.handlers[IpcChannels.chaptersAnalyze]({
        chapterId: 'p1',
        revisionId: 'other-revision'
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只能分析当前草稿版本' }
    })
    expect(countJobs(fixture.activeDb)).toBe(0)
  })

  it('rejects analyzing a canon chapter through IPC', async () => {
    fixture.seedChapter('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    const draft = chapterRepo.createDraft(
      'p1',
      { content: '初稿正文。', summary: '初稿摘要。' },
      DRAFT_META
    )
    markAnalysisReady(fixture.activeDb, 'p1', draft.revision!.id)
    chapterRepo.commit('p1', draft.revision!.id)

    expect(await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: 'p1' })).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '已定稿章节不能分析' }
    })
    expect(countJobs(fixture.activeDb)).toBe(0)
  })

  it('returns a context preview with the trimmed instruction', async () => {
    fixture.seedChapter('p1')

    const result = await fixture.handlers[IpcChannels.chaptersPreviewContext]({
      chapterId: 'p1',
      instruction: '  节奏快一点  '
    })
    if (!result.ok) {
      throw new Error(`expected preview to succeed: ${JSON.stringify(result.error)}`)
    }
    const preview = result.data as ChapterContextPreview
    expect(preview.budgetTokens).toBe(12000)
    expect(preview.sections).toContainEqual(
      expect.objectContaining({ id: 'instruction', content: '节奏快一点', included: true })
    )

    // Whitespace-only instructions are trimmed away and therefore omitted.
    const blank = await fixture.handlers[IpcChannels.chaptersPreviewContext]({
      chapterId: 'p1',
      instruction: '   '
    })
    if (!blank.ok) {
      throw new Error(`expected preview to succeed: ${JSON.stringify(blank.error)}`)
    }
    expect((blank.data as ChapterContextPreview).sections.map((section) => section.id)).not.toContain(
      'instruction'
    )
  })

  it('starts a generation job with the trimmed instruction and persists the draft', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(
      { content: '第一章正文。', summary: '第一章摘要。' },
      { inputTokens: 40, outputTokens: 20 }
    )
    provider.enqueue(
      {
        facts: [],
        events: [],
        knowledge: [],
        foreshadows: [],
        chapterTime: { label: null, startTick: null, endTick: null }
      },
      { inputTokens: 25, outputTokens: 5 }
    )
    replaceFixture({ aiSettings: new StubAiSettings(provider) })
    fixture.seedChapter('p1')

    const started = await fixture.handlers[IpcChannels.chaptersGenerate]({
      chapterId: 'p1',
      instruction: '  节奏快一点  '
    })
    if (!started.ok) {
      throw new Error(`expected generation to start: ${JSON.stringify(started.error)}`)
    }
    const job = started.data as JobRecord
    expect(job).toMatchObject({ type: 'generation', status: 'queued' })
    expect(JSON.parse(job.inputJson ?? 'null')).toEqual({
      chapterId: 'p1',
      instruction: '节奏快一点'
    })
    expect(rawJobTarget(fixture.activeDb, job.id)).toEqual({
      target_type: 'chapter',
      target_id: 'p1'
    })

    const done = await waitForJob(fixture.jobRepo, job.id, 'done')
    const output = JSON.parse(done.outputJson ?? 'null') as {
      chapterId: string
      revisionId: string
    }
    expect(output.chapterId).toBe('p1')

    const view = await fixture.handlers[IpcChannels.chaptersGet]({ chapterId: 'p1' })
    expect(view).toMatchObject({
      ok: true,
      data: {
        revision: { id: output.revisionId, status: 'draft', source: 'ai' }
      }
    })
    expect(fixture.usage.list()).toContainEqual(
      expect.objectContaining({
        projectId: fixture.project.id,
        feature: 'generation',
        providerId: 'stub-provider',
        model: 'stub-model',
        inputTokens: 40
      })
    )
    expect(fixture.usage.list()).toContainEqual(
      expect.objectContaining({
        projectId: fixture.project.id,
        feature: 'extraction',
        providerId: 'stub-provider',
        model: 'stub-model',
        inputTokens: 25
      })
    )
    // The runtime wires the active project id into the chapter job service.
    expect(fixture.usage.list(fixture.project.id)).toHaveLength(2)
    expect(fixture.usage.list(fixture.secondProject.id)).toEqual([])
  })

  it('rejects generating a canon chapter through IPC', async () => {
    fixture.seedChapter('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    const draft = chapterRepo.createDraft(
      'p1',
      { content: '初稿正文。', summary: '初稿摘要。' },
      DRAFT_META
    )
    markAnalysisReady(fixture.activeDb, 'p1', draft.revision!.id)
    chapterRepo.commit('p1', draft.revision!.id)

    const result = await fixture.handlers[IpcChannels.chaptersGenerate]({ chapterId: 'p1' })
    expect(result).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '已定稿章节不能重新生成' }
    })
    expect(countJobs(fixture.activeDb)).toBe(0)
  })

  it('corrects only a ready current draft summary and guards stale edits without new jobs', async () => {
    fixture.seedChapter('p1')
    const repo = new ChapterRepository(fixture.activeDb)
    const draft = repo.createDraft('p1', { content: '阿棠开柜。', summary: '许青开柜。' }, DRAFT_META)
    const revisionId = draft.revision!.id
    const input = {
      chapterId: 'p1', revisionId, expectedContent: '阿棠开柜。',
      expectedSummary: '许青开柜。', summary: '阿棠用钥匙开柜。'
    }
    const correct = fixture.handlers[IpcChannels.chaptersUpdateSummary]
    expect(await correct(input)).toMatchObject({ ok: false })
    markAnalysisReady(fixture.activeDb, 'p1', revisionId)
    expect(await correct({ ...input, expectedContent: '旧正文' })).toMatchObject({ ok: false })
    expect(await correct({ ...input, summary: '  ' })).toMatchObject({ ok: false })
    expect(await correct(input)).toMatchObject({
      ok: true, data: { summary: input.summary, revision: { id: revisionId, analysisStatus: 'ready', content: input.expectedContent } }
    })
    expect(await correct({ ...input, summary: '晚到的版本' })).toMatchObject({ ok: false })
    expect(repo.commit('p1', revisionId).summary).toBe(input.summary)
    expect(await correct({ ...input, expectedSummary: input.summary })).toMatchObject({ ok: false })
    expect(countJobs(fixture.activeDb)).toBe(0)
  })

  it('updates and commits a draft through IPC', async () => {
    fixture.seedChapter('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    const created = chapterRepo.createDraft(
      'p1',
      { content: '初稿正文。', summary: '初稿摘要。' },
      DRAFT_META
    )
    const revisionId = created.revision!.id

    const updated = await fixture.handlers[IpcChannels.chaptersUpdateDraft]({
      chapterId: 'p1',
      revisionId,
      content: '修订后的正文。'
    })
    expect(updated).toMatchObject({
      ok: true,
      data: {
        revision: { id: revisionId, content: '修订后的正文。', status: 'draft' }
      }
    })
    // The autosave made analysis stale; commit requires a ready analysis.
    fixture.activeDb.prepare("UPDATE summaries SET content = '第二稿摘要。' WHERE status='draft' AND content=''").run()
    markAnalysisReady(fixture.activeDb, 'p1', revisionId)

    const committed = await fixture.handlers[IpcChannels.chaptersCommit]({
      chapterId: 'p1',
      revisionId
    })
    expect(committed).toMatchObject({
      ok: true,
      data: { chapter: { status: 'canon' }, revision: { id: revisionId, status: 'canon' } }
    })
  })

  it('rejects committing an empty or whitespace-only draft through IPC', async () => {
    fixture.seedChapter('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    const created = chapterRepo.createDraft(
      'p1',
      { content: '初稿正文。', summary: '初稿摘要。' },
      DRAFT_META
    )
    const revisionId = created.revision!.id

    // Editing to an empty body is allowed (it is just autosave state)...
    const emptied = await fixture.handlers[IpcChannels.chaptersUpdateDraft]({
      chapterId: 'p1',
      revisionId,
      content: '  \n '
    })
    expect(emptied).toMatchObject({
      ok: true,
      data: { revision: { id: revisionId, content: '  \n ', status: 'draft' } }
    })

    // ...but canonizing it is rejected atomically.
    expect(
      await fixture.handlers[IpcChannels.chaptersCommit]({ chapterId: 'p1', revisionId })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '正文不能为空，无法定稿' }
    })
    const view = await fixture.handlers[IpcChannels.chaptersGet]({ chapterId: 'p1' })
    expect(view).toMatchObject({ ok: true, data: { chapter: { status: 'drafting' } } })
    const ledger = fixture.activeDb
      .prepare<[], { ledger_version: number }>('SELECT ledger_version FROM project')
      .get()
    expect(ledger?.ledger_version).toBe(0)
  })

  it('enforces chapter instruction and content length limits', async () => {
    expect(
      await fixture.handlers[IpcChannels.chaptersGenerate]({
        chapterId: 'p1',
        instruction: 'x'.repeat(2001)
      })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.chaptersUpdateDraft]({
        chapterId: 'p1',
        revisionId: 'r1',
        content: 'x'.repeat(200_001)
      })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.chaptersUpdateDraft]({
        chapterId: 'p1',
        revisionId: 'r1'
      })
    ).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.chaptersCommit]({ chapterId: 'p1' })).toEqual(
      INVALID_INPUT
    )
  })

  it('validates review, dismissal, and candidate inputs', async () => {
    expect(await fixture.handlers[IpcChannels.chaptersReview]({})).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: '' })).toEqual(
      INVALID_INPUT
    )
    expect(
      await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1', extra: true })
    ).toEqual(INVALID_INPUT)

    expect(await fixture.handlers[IpcChannels.chaptersRunReview]({})).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: '' })).toEqual(
      INVALID_INPUT
    )
    expect(
      await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: 'p1', revisionId: '' })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: 'p1', extra: true })
    ).toEqual(INVALID_INPUT)

    expect(await fixture.handlers[IpcChannels.reviewsDismiss]({})).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.reviewsDismiss]({ issueId: '', reason: '误报' })).toEqual(
      INVALID_INPUT
    )
    expect(
      await fixture.handlers[IpcChannels.reviewsDismiss]({
        issueId: 'i1',
        reason: 'x'.repeat(1001)
      })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.reviewsDismiss]({
        issueId: 'i1',
        reason: '误报',
        extra: true
      })
    ).toEqual(INVALID_INPUT)

    expect(await fixture.handlers[IpcChannels.candidatesAccept]({})).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.candidatesAccept]({ candidateId: '' })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.candidatesAccept]({ candidateId: 'c1', extra: true })
    ).toEqual(INVALID_INPUT)

    expect(await fixture.handlers[IpcChannels.candidatesReject]({})).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.candidatesReject]({ candidateId: '' })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.candidatesReject]({ candidateId: 'c1', extra: true })
    ).toEqual(INVALID_INPUT)
  })

  it('returns an empty review view with usage for a chapter without revisions', async () => {
    fixture.seedChapter('p1')

    const result = await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1' })
    expect(result).toEqual({
      ok: true,
      data: {
        chapterId: 'p1',
        revisionId: null,
        runs: [],
        issues: [],
        candidates: [],
        context: null,
        usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, costEstimate: 0, byFeature: [] }
      }
    })

    expect(await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'missing' })).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '章节不存在' }
    })
  })

  it('returns stored context, runs, issues, candidates, and project usage in the review view', async () => {
    const revisionId = seedReviewDraft(fixture, JSON.stringify(CONTEXT_PREVIEW))
    const { runId, issueId } = insertReviewIssue(fixture.activeDb, {
      chapterId: 'p1',
      revisionId,
      layer: 'L1',
      severity: 'medium',
      title: '节奏偏慢'
    })
    const candidateId = insertPendingCandidate(fixture.activeDb, 'p1', revisionId)
    fixture.usage.record({
      projectId: fixture.project.id,
      feature: 'review_l1',
      inputTokens: 30,
      outputTokens: 10
    })
    // Usage is scoped to the active project only.
    fixture.usage.record({
      projectId: fixture.secondProject.id,
      feature: 'review_l1',
      inputTokens: 999,
      outputTokens: 999
    })

    const result = await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1' })
    if (!result.ok) {
      throw new Error(`expected review view: ${JSON.stringify(result.error)}`)
    }
    const view = result.data as ChapterReviewView
    expect(view).toMatchObject({
      chapterId: 'p1',
      revisionId,
      context: CONTEXT_PREVIEW,
      usage: {
        inputTokens: 30,
        outputTokens: 10,
        cachedTokens: 0,
        costEstimate: 0,
        byFeature: [{ feature: 'review_l1', inputTokens: 30, outputTokens: 10, costEstimate: 0 }]
      }
    })
    expect(view.runs.map((run) => run.id)).toContain(runId)
    expect(view.issues).toContainEqual(
      expect.objectContaining({ id: issueId, status: 'open', layer: 'L1' })
    )
    expect(view.candidates).toContainEqual(
      expect.objectContaining({ id: candidateId, status: 'pending', kind: 'fact' })
    )
  })

  it('starts a review job, completes it, and ledgers review_l1 usage', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue({ issues: [makeL1Issue()] }, { inputTokens: 60, outputTokens: 20 })
    replaceFixture({ aiSettings: new StubAiSettings(provider) })
    const revisionId = seedReviewDraft(fixture)

    const started = await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: 'p1' })
    if (!started.ok) {
      throw new Error(`expected review job to start: ${JSON.stringify(started.error)}`)
    }
    const job = started.data as JobRecord
    expect(job).toMatchObject({ type: 'review', status: 'queued' })
    expect(JSON.parse(job.inputJson ?? 'null')).toEqual({
      chapterId: 'p1',
      revisionId
    })
    expect(rawJobTarget(fixture.activeDb, job.id)).toEqual({
      target_type: 'chapter',
      target_id: 'p1'
    })

    const done = await waitForJob(fixture.jobRepo, job.id, 'done')
    const output = JSON.parse(done.outputJson ?? 'null') as {
      chapterId: string
      revisionId: string
      runId: string
    }
    expect(output).toEqual({
      chapterId: 'p1',
      revisionId,
      runId: expect.any(String)
    })
    expect(fixture.usage.list(fixture.project.id)).toContainEqual(
      expect.objectContaining({
        projectId: fixture.project.id,
        feature: 'review_l1',
        providerId: 'stub-provider',
        model: 'stub-model',
        inputTokens: 60,
        outputTokens: 20
      })
    )

    const review = await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1' })
    expect(review).toMatchObject({
      ok: true,
      data: {
        revisionId,
        runs: [{ id: output.runId, layer: 'L1', status: 'done' }],
        issues: [{ title: '节奏偏慢', status: 'open' }]
      }
    })
  })

  it('allows reviewing a canon chapter and rejects non-current or missing revisions', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue({ issues: [makeL1Issue({ anchorQuote: null })] })
    replaceFixture({ aiSettings: new StubAiSettings(provider) })
    const revisionId = seedReviewDraft(fixture)
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    markAnalysisReady(fixture.activeDb, 'p1', revisionId)
    chapterRepo.commit('p1', revisionId)

    // Canon is advisory-reviewable: L1 never mutates the ledger.
    const started = await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: 'p1' })
    if (!started.ok) {
      throw new Error(`expected canon review to start: ${JSON.stringify(started.error)}`)
    }
    const done = await waitForJob(fixture.jobRepo, (started.data as JobRecord).id, 'done')
    expect(JSON.parse(done.outputJson ?? 'null')).toMatchObject({ revisionId })
    const review = await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1' })
    expect(review).toMatchObject({
      ok: true,
      data: {
        revisionId,
        issues: [{ title: '节奏偏慢', status: 'open' }]
      }
    })

    expect(
      await fixture.handlers[IpcChannels.chaptersRunReview]({
        chapterId: 'p1',
        revisionId: 'other-revision'
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只能审阅当前版本' }
    })
    expect(countJobs(fixture.activeDb)).toBe(1)
  })

  it('rejects starting a review for a chapter without a revision', async () => {
    fixture.seedChapter('p1')

    expect(await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: 'p1' })).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '版本不存在' }
    })
    expect(countJobs(fixture.activeDb)).toBe(0)
  })

  it('dismisses an open L1 issue with a trimmed reason and returns the updated view', async () => {
    const revisionId = seedReviewDraft(fixture)
    const { issueId } = insertReviewIssue(fixture.activeDb, {
      chapterId: 'p1',
      revisionId,
      layer: 'L1',
      severity: 'high',
      title: '对白生硬'
    })

    const result = await fixture.handlers[IpcChannels.reviewsDismiss]({
      issueId,
      reason: '  已确认误报，保留原对白  '
    })
    if (!result.ok) {
      throw new Error(`expected dismissal to succeed: ${JSON.stringify(result.error)}`)
    }
    const view = result.data as ChapterReviewView
    expect(view.chapterId).toBe('p1')
    expect(view.revisionId).toBe(revisionId)
    expect(view.issues).toContainEqual(
      expect.objectContaining({
        id: issueId,
        status: 'dismissed',
        resolutionReason: '已确认误报，保留原对白'
      })
    )
  })

  it('enforces dismissal rules for empty reasons, unknown issues, and L0 blockers', async () => {
    const revisionId = seedReviewDraft(fixture)
    const { issueId: blockerId } = insertReviewIssue(fixture.activeDb, {
      chapterId: 'p1',
      revisionId,
      layer: 'L0',
      severity: 'blocker',
      title: '能力冲突'
    })

    // R16: the schema admits the whitespace reason so the service error surfaces.
    expect(
      await fixture.handlers[IpcChannels.reviewsDismiss]({
        issueId: 'missing-issue',
        reason: '   '
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '驳回理由不能为空' }
    })

    expect(
      await fixture.handlers[IpcChannels.reviewsDismiss]({
        issueId: 'missing-issue',
        reason: '误报'
      })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '问题不存在' }
    })

    expect(
      await fixture.handlers[IpcChannels.reviewsDismiss]({
        issueId: blockerId,
        reason: '例外放行'
      })
    ).toEqual({
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: 'L0 硬冲突不能驳回，请修复或标为例外'
      }
    })

    const review = await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1' })
    expect(review).toMatchObject({
      ok: true,
      data: { issues: [{ id: blockerId, status: 'open' }] }
    })
  })

  it('accepts and rejects pending candidates and returns the combined view', async () => {
    const revisionId = seedReviewDraft(fixture)
    // R17: both candidates must belong to the latest completed extraction run.
    const runId = insertCompletedExtractionRun(fixture.activeDb, 'p1', revisionId)
    const acceptId = insertPendingCandidate(fixture.activeDb, 'p1', revisionId, runId)
    const rejectId = insertPendingCandidate(fixture.activeDb, 'p1', revisionId, runId)

    const accepted = await fixture.handlers[IpcChannels.candidatesAccept]({
      candidateId: acceptId
    })
    if (!accepted.ok) {
      throw new Error(`expected accept to succeed: ${JSON.stringify(accepted.error)}`)
    }
    const acceptedView = accepted.data as ChapterReviewView
    expect(acceptedView.chapterId).toBe('p1')
    expect(acceptedView.revisionId).toBe(revisionId)
    expect(acceptedView.candidates).toContainEqual(
      expect.objectContaining({ id: acceptId, status: 'accepted' })
    )
    expect(acceptedView.candidates).toContainEqual(
      expect.objectContaining({ id: rejectId, status: 'pending' })
    )

    const rejected = await fixture.handlers[IpcChannels.candidatesReject]({
      candidateId: rejectId
    })
    if (!rejected.ok) {
      throw new Error(`expected reject to succeed: ${JSON.stringify(rejected.error)}`)
    }
    const rejectedView = rejected.data as ChapterReviewView
    expect(rejectedView.candidates).toContainEqual(
      expect.objectContaining({ id: acceptId, status: 'accepted' })
    )
    expect(rejectedView.candidates).toContainEqual(
      expect.objectContaining({ id: rejectId, status: 'rejected' })
    )
    expect(
      fixture.activeDb
        .prepare<[string], { status: string }>('SELECT status FROM fact_candidates WHERE id = ?')
        .get(rejectId)
    ).toEqual({ status: 'rejected' })
  })

  it('maps candidate resolution errors for unknown candidates and canon chapters', async () => {
    expect(
      await fixture.handlers[IpcChannels.candidatesAccept]({ candidateId: 'missing-candidate' })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '候选不存在' }
    })
    expect(
      await fixture.handlers[IpcChannels.candidatesReject]({ candidateId: 'missing-candidate' })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '候选不存在' }
    })

    const revisionId = seedReviewDraft(fixture)
    const candidateId = insertPendingCandidate(fixture.activeDb, 'p1', revisionId)
    markAnalysisReady(fixture.activeDb, 'p1', revisionId)
    new ChapterRepository(fixture.activeDb).commit('p1', revisionId)

    // R15: the scope lookup succeeds, then the repository's M5 gate fires.
    for (const channel of [
      IpcChannels.candidatesAccept,
      IpcChannels.candidatesReject
    ] as const) {
      expect(await fixture.handlers[channel]({ candidateId })).toEqual({
        ok: false,
        error: {
          code: 'INVALID_INPUT',
          message: '已定稿章节的候选暂不能处理，请在「事实」页纠正已入账事实'
        }
      })
    }
    expect(
      fixture.activeDb
        .prepare<[string], { status: string }>('SELECT status FROM fact_candidates WHERE id = ?')
        .get(candidateId)
    ).toEqual({ status: 'pending' })
  })

  it('validates M5 revision, impact, facts, and exception inputs', async () => {
    const expectInvalid = async (
      channel: IpcChannel,
      payloads: readonly unknown[]
    ): Promise<void> => {
      for (const payload of payloads) {
        expect(await fixture.handlers[channel](payload)).toEqual(INVALID_INPUT)
      }
    }

    await expectInvalid(IpcChannels.chaptersStartRevision, [
      {},
      null,
      { chapterId: '' },
      { chapterId: 'c1', extra: true }
    ])
    await expectInvalid(IpcChannels.chaptersPreviewImpact, [
      { chapterId: 'c1' },
      { chapterId: 'c1', revisionId: '' },
      { chapterId: '', revisionId: 'r1' },
      { chapterId: 'c1', revisionId: 'r1', extra: true }
    ])
    await expectInvalid(IpcChannels.chaptersFacts, [
      {},
      { chapterId: '' },
      { chapterId: 'c1', extra: true }
    ])
    await expectInvalid(IpcChannels.factsCorrect, [
      {},
      { chapterId: 'c1', action: 'suppress', factId: 'f1', reason: 'x'.repeat(1001) },
      { chapterId: 'c1', action: 'suppress', factId: 'f1', patch: { value: 'x' }, reason: 'ok' },
      { chapterId: 'c1', action: 'suppress', reason: 'ok' },
      {
        chapterId: 'c1',
        action: 'assert',
        assertion: { subjectId: 'e1', predicate: 'status' },
        factId: 'f1',
        reason: 'ok'
      },
      { chapterId: 'c1', action: 'delete', reason: 'ok' },
      { chapterId: 'c1', action: 'suppress', factId: 'f1', reason: 'ok', extra: true },
      { chapterId: '', action: 'suppress', factId: 'f1', reason: 'ok' }
    ])
    await expectInvalid(IpcChannels.consistencyOverview, [{}, { extra: true }, null, 'overview'])
    await expectInvalid(IpcChannels.impactsGenerateRepair, [
      {},
      { impactItemId: '' },
      { impactItemId: 'i1', extra: true }
    ])
    await expectInvalid(IpcChannels.impactsResolve, [
      {},
      { impactItemId: '', action: 'dismiss', reason: 'ok' },
      { impactItemId: 'i1', action: 'apply', reason: 'ok' },
      { impactItemId: 'i1', action: 'dismiss', reason: 'x'.repeat(1001) },
      { impactItemId: 'i1', action: 'dismiss' },
      { impactItemId: 'i1', action: 'dismiss', reason: 'ok', extra: true }
    ])
    await expectInvalid(IpcChannels.reviewsException, [
      {},
      { issueId: 'i1', reason: 'ok', scope: 'galaxy' },
      { issueId: 'i1', reason: 'x'.repeat(1001), scope: 'chapter' },
      { issueId: '', reason: 'ok', scope: 'chapter' },
      { reason: 'ok', scope: 'chapter' },
      { issueId: 'i1', scope: 'chapter' },
      { issueId: 'i1', reason: 'ok', scope: 'chapter', extra: true }
    ])
    await expectInvalid(IpcChannels.reviewsRevokeException, [
      {},
      { exceptionId: '' },
      { exceptionId: 'ex-1', extra: true }
    ])
  })

  it('starts a revision from a canon chapter and rejects non-canon chapters', async () => {
    fixture.seedChapter('c1')
    fixture.seedChapter('c2')
    const canonRevisionId = commitChapterWithFacts(fixture, 'c1', [], '定稿正文。')

    const result = await fixture.handlers[IpcChannels.chaptersStartRevision]({
      chapterId: 'c1'
    })
    if (!result.ok) {
      throw new Error(`expected startRevision to succeed: ${JSON.stringify(result.error)}`)
    }
    const view = result.data as ChapterView
    expect(view.chapter).toMatchObject({
      id: 'c1',
      status: 'drafting',
      canonRevisionId
    })
    expect(view.revision).toMatchObject({
      status: 'draft',
      content: '定稿正文。',
      parentRevisionId: canonRevisionId,
      rootRevisionId: canonRevisionId,
      revisionNo: 2
    })
    expect(view.revision?.id).not.toBe(canonRevisionId)

    expect(
      await fixture.handlers[IpcChannels.chaptersStartRevision]({ chapterId: 'c2' })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只有已定稿章节可以修订' }
    })
    expect(
      await fixture.handlers[IpcChannels.chaptersStartRevision]({ chapterId: 'missing' })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '章节不存在' }
    })
  })

  it('backfills rule edges on runtime build and previews impact without writes', async () => {
    const { chapters } = seedDependencyChapters(fixture, ['ch1', 'ch2'])
    fixture.activeDb
      .prepare("DELETE FROM fact_dependencies WHERE source = 'rule'")
      .run()

    const overview = await fixture.handlers[IpcChannels.consistencyOverview](undefined)
    expect(overview.ok).toBe(true)
    expect(
      fixture.activeDb
        .prepare<[], { count: number }>(
          "SELECT COUNT(*) AS count FROM fact_dependencies WHERE source = 'rule'"
        )
        .get()?.count
    ).toBe(1)

    const started = chapters.startRevision('ch1')
    const revisionId = started.revision!.id
    markRevisionReady(fixture.activeDb, 'ch1', revisionId, [])
    const before = snapshotDatabase(fixture.activeDb)

    const result = await fixture.handlers[IpcChannels.chaptersPreviewImpact]({
      chapterId: 'ch1',
      revisionId
    })
    if (!result.ok) {
      throw new Error(`expected preview to succeed: ${JSON.stringify(result.error)}`)
    }
    const preview = result.data as ImpactPreview
    expect(preview).toMatchObject({
      chapterId: 'ch1',
      revisionId,
      summary: '第1章修订：移除 1 条、变更 0 条、新增 0 条事实，影响 1 个下游章节'
    })
    expect(preview.items).toEqual([
      expect.objectContaining({
        targetChapterId: 'ch2',
        targetChapterTitle: '第2章 测试',
        targetChapterOrder: 2,
        severity: 'blocker'
      })
    ])
    expect(snapshotDatabase(fixture.activeDb)).toEqual(before)
  })

  it('returns editable canon facts including world facts', async () => {
    fixture.seedChapter('c1')
    fixture.seedChapter('c2')
    const heroId = 'entity-hero'
    insertTestEntity(fixture.activeDb, { id: heroId, name: '林昼' })
    const revisionId = commitChapterWithFacts(
      fixture,
      'c1',
      [makeFactCandidate(heroId, 'has_ability', { value: '灵视', quote: '林昼觉醒灵视。' })],
      '林昼觉醒灵视。'
    )
    insertFactRow(fixture.activeDb, {
      id: 'fact-world',
      subjectId: null,
      predicate: 'status',
      value: '大雾',
      assertedInChapterId: 'c1',
      sourceRevisionId: revisionId,
      sourceQuote: '大雾笼罩城门。'
    })

    const result = await fixture.handlers[IpcChannels.chaptersFacts]({ chapterId: 'c1' })
    if (!result.ok) {
      throw new Error(`expected facts to succeed: ${JSON.stringify(result.error)}`)
    }
    const view = result.data as ChapterFactsView
    expect(view).toMatchObject({
      chapterId: 'c1',
      canonRevisionId: revisionId,
      editable: true
    })
    expect(view.facts).toContainEqual(
      expect.objectContaining({
        id: 'fact-world',
        subjectId: '',
        subjectName: '世界',
        predicate: 'status',
        value: '大雾',
        quote: '大雾笼罩城门。'
      })
    )
    expect(view.facts).toContainEqual(
      expect.objectContaining({
        subjectId: heroId,
        subjectName: '林昼',
        predicate: 'has_ability',
        value: '灵视'
      })
    )
    expect(view.entities).toContainEqual({ id: heroId, name: '林昼', type: 'character' })

    const draft = await fixture.handlers[IpcChannels.chaptersFacts]({ chapterId: 'c2' })
    expect(draft).toMatchObject({
      ok: true,
      data: { chapterId: 'c2', canonRevisionId: null, editable: false }
    })
    expect(
      await fixture.handlers[IpcChannels.chaptersFacts]({ chapterId: 'missing' })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '章节不存在' }
    })
  })

  it('applies suppress, replace, and assert corrections through IPC', async () => {
    fixture.seedChapter('c1')
    const heroId = 'entity-hero'
    insertTestEntity(fixture.activeDb, { id: heroId, name: '林昼' })
    commitChapterWithFacts(
      fixture,
      'c1',
      [makeFactCandidate(heroId, 'has_ability', { value: '灵视', quote: '林昼觉醒灵视。' })],
      '林昼觉醒灵视。'
    )
    const factId = fixture.activeDb
      .prepare<[], { id: string }>(
        "SELECT id FROM facts WHERE asserted_in_chapter_id = 'c1' AND predicate = 'has_ability' AND status = 'active'"
      )
      .get()?.id
    if (factId === undefined) {
      throw new Error('测试夹具缺少事实')
    }

    const replaced = await fixture.handlers[IpcChannels.factsCorrect]({
      chapterId: 'c1',
      action: 'replace',
      factId,
      patch: { value: '预知' },
      reason: '统一名称'
    })
    if (!replaced.ok) {
      throw new Error(`expected replace to succeed: ${JSON.stringify(replaced.error)}`)
    }
    const replacedView = replaced.data as ChapterFactsView
    const replacedFact = replacedView.facts.find((fact) => fact.predicate === 'has_ability')
    expect(replacedFact).toMatchObject({ value: '预知' })
    expect(replacedFact?.id).not.toBe(factId)
    expect(replacedView.overrides[0]).toMatchObject({
      action: 'replace',
      reason: '统一名称',
      targetFactId: factId,
      payload: { value: '预知' },
      status: 'active'
    })

    const suppressed = await fixture.handlers[IpcChannels.factsCorrect]({
      chapterId: 'c1',
      action: 'suppress',
      factId: replacedFact!.id,
      reason: '重复事实'
    })
    if (!suppressed.ok) {
      throw new Error(`expected suppress to succeed: ${JSON.stringify(suppressed.error)}`)
    }
    const suppressedView = suppressed.data as ChapterFactsView
    expect(suppressedView.facts.some((fact) => fact.predicate === 'has_ability')).toBe(false)
    expect(suppressedView.overrides[0]).toMatchObject({
      action: 'suppress',
      reason: '重复事实',
      targetFactId: replacedFact!.id,
      payload: null
    })

    const asserted = await fixture.handlers[IpcChannels.factsCorrect]({
      chapterId: 'c1',
      action: 'assert',
      assertion: { subjectId: heroId, predicate: 'status', value: '警觉' },
      reason: '补充状态'
    })
    if (!asserted.ok) {
      throw new Error(`expected assert to succeed: ${JSON.stringify(asserted.error)}`)
    }
    const assertedView = asserted.data as ChapterFactsView
    expect(assertedView.facts).toContainEqual(
      expect.objectContaining({
        subjectId: heroId,
        subjectName: '林昼',
        predicate: 'status',
        value: '警觉'
      })
    )
    expect(assertedView.overrides[0]).toMatchObject({
      action: 'assert',
      reason: '补充状态',
      status: 'active'
    })
  })

  it('surfaces fact correction domain errors through IPC', async () => {
    fixture.seedChapter('c1')
    fixture.seedChapter('c2')
    commitChapterWithFacts(fixture, 'c1', [], '定稿正文。')

    expect(
      await fixture.handlers[IpcChannels.factsCorrect]({
        chapterId: 'c1',
        action: 'suppress',
        factId: 'missing',
        reason: '   '
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '修正理由不能为空' }
    })
    expect(
      await fixture.handlers[IpcChannels.factsCorrect]({
        chapterId: 'c2',
        action: 'suppress',
        factId: 'missing',
        reason: '测试'
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只有已定稿章节可以纠正事实' }
    })
    expect(
      await fixture.handlers[IpcChannels.factsCorrect]({
        chapterId: 'c1',
        action: 'suppress',
        factId: 'missing',
        reason: '测试'
      })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '事实不存在' }
    })
  })

  it('returns an empty consistency overview for a fresh project', async () => {
    expect(await fixture.handlers[IpcChannels.consistencyOverview](undefined)).toEqual({
      ok: true,
      data: { ledgerVersion: 0, staleChapters: [], changeSets: [], impactItems: [] }
    })
  })

  it('resolves pending impact items as dismissed or exceptions and returns the overview', async () => {
    const { items } = createPendingImpactItems(fixture)
    const overviewResult = await fixture.handlers[IpcChannels.consistencyOverview](undefined)
    if (!overviewResult.ok) {
      throw new Error(`expected overview to succeed: ${JSON.stringify(overviewResult.error)}`)
    }
    const overview = overviewResult.data as ConsistencyOverview
    expect(overview.ledgerVersion).toBeGreaterThan(0)
    expect(overview.impactItems).toHaveLength(items.length)
    expect(overview.changeSets).toContainEqual(
      expect.objectContaining({ scope: 'chapter', targetId: 'ch1', status: 'ready' })
    )
    expect(overview.staleChapters.map((chapter) => chapter.chapterId).sort()).toEqual([
      'ch2',
      'ch3'
    ])
    expect(
      overview.staleChapters.find((chapter) => chapter.chapterId === 'ch2')
    ).toMatchObject({ pendingImpacts: 1, maxSeverity: 'blocker' })

    const ch2Item = overview.impactItems.find((item) => item.targetChapterId === 'ch2')
    const ch3Item = overview.impactItems.find((item) => item.targetChapterId === 'ch3')
    if (ch2Item === undefined || ch3Item === undefined) {
      throw new Error('测试夹具缺少下游影响项')
    }

    expect(
      await fixture.handlers[IpcChannels.impactsResolve]({
        impactItemId: ch2Item.id,
        action: 'dismiss',
        reason: '   '
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '处理理由不能为空' }
    })
    expect(
      await fixture.handlers[IpcChannels.impactsResolve]({
        impactItemId: 'missing',
        action: 'dismiss',
        reason: '误报'
      })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '影响项不存在' }
    })

    const dismissed = await fixture.handlers[IpcChannels.impactsResolve]({
      impactItemId: ch2Item.id,
      action: 'dismiss',
      reason: '  误报，可忽略  '
    })
    if (!dismissed.ok) {
      throw new Error(`expected dismiss to succeed: ${JSON.stringify(dismissed.error)}`)
    }
    const dismissedOverview = dismissed.data as ConsistencyOverview
    expect(dismissedOverview.impactItems.find((item) => item.id === ch2Item.id)).toMatchObject({
      status: 'dismissed',
      resolutionReason: '误报，可忽略'
    })

    expect(
      await fixture.handlers[IpcChannels.impactsResolve]({
        impactItemId: ch2Item.id,
        action: 'exception',
        reason: '再次处理'
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只能处理待处理的影响项' }
    })

    const excepted = await fixture.handlers[IpcChannels.impactsResolve]({
      impactItemId: ch3Item.id,
      action: 'exception',
      reason: '作者例外'
    })
    if (!excepted.ok) {
      throw new Error(`expected exception to succeed: ${JSON.stringify(excepted.error)}`)
    }
    const exceptedOverview = excepted.data as ConsistencyOverview
    expect(exceptedOverview.impactItems.find((item) => item.id === ch3Item.id)).toMatchObject({
      status: 'exception',
      resolutionReason: '作者例外'
    })
  })

  it('generates a repair job that branches a draft without resolving the item', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(
      { content: '修复正文。', summary: '修复摘要。' },
      { inputTokens: 10, outputTokens: 5 }
    )
    provider.enqueue(
      {
        facts: [],
        events: [],
        knowledge: [],
        foreshadows: [],
        chapterTime: { label: null, startTick: null, endTick: null }
      },
      { inputTokens: 8, outputTokens: 4 }
    )
    replaceFixture({ aiSettings: new StubAiSettings(provider) })

    const { chapters } = seedDependencyChapters(fixture, ['ch1', 'ch2'])
    const ch2CanonRevisionId = chapters.get('ch2').chapter.canonRevisionId
    const startedRevision = chapters.startRevision('ch1')
    const revisionId = startedRevision.revision!.id
    markRevisionReady(fixture.activeDb, 'ch1', revisionId, [])
    chapters.commit('ch1', revisionId)
    const pendingItem = new ImpactRepository(fixture.activeDb)
      .getOverview()
      .impactItems.find((item) => item.targetChapterId === 'ch2' && item.status === 'pending')
    if (pendingItem === undefined) {
      throw new Error('测试夹具缺少待处理影响项')
    }

    const result = await fixture.handlers[IpcChannels.impactsGenerateRepair]({
      impactItemId: pendingItem.id
    })
    if (!result.ok) {
      throw new Error(`expected repair job to start: ${JSON.stringify(result.error)}`)
    }
    const job = result.data as JobRecord
    expect(job).toMatchObject({ type: 'impact', status: 'queued' })
    expect(rawJobTarget(fixture.activeDb, job.id)).toEqual({
      target_type: 'chapter',
      target_id: 'ch2'
    })

    const done = await waitForJob(fixture.jobRepo, job.id, 'done', 5000)
    const output = JSON.parse(done.outputJson ?? 'null') as {
      chapterId: string
      revisionId: string
      impactItemId: string
    }
    expect(output).toMatchObject({ chapterId: 'ch2', impactItemId: pendingItem.id })
    expect(typeof output.revisionId).toBe('string')

    const chapterResult = await fixture.handlers[IpcChannels.chaptersGet]({
      chapterId: 'ch2'
    })
    if (!chapterResult.ok) {
      throw new Error(`expected chapter to load: ${JSON.stringify(chapterResult.error)}`)
    }
    const chapterView = chapterResult.data as ChapterView
    expect(chapterView.chapter).toMatchObject({
      id: 'ch2',
      status: 'drafting',
      canonRevisionId: ch2CanonRevisionId
    })
    expect(chapterView.revision).toMatchObject({
      id: output.revisionId,
      status: 'draft',
      analysisStatus: 'ready',
      content: '修复正文。'
    })
    expect(
      new ImpactRepository(fixture.activeDb)
        .getOverview()
        .impactItems.find((item) => item.id === pendingItem.id)?.status
    ).toBe('pending')
    expect(fixture.usage.list()).toContainEqual(
      expect.objectContaining({
        projectId: fixture.project.id,
        feature: 'impact',
        providerId: 'stub-provider',
        inputTokens: 10
      })
    )
    expect(fixture.usage.list()).toContainEqual(
      expect.objectContaining({
        projectId: fixture.project.id,
        feature: 'extraction',
        providerId: 'stub-provider',
        inputTokens: 8
      })
    )

    expect(
      await fixture.handlers[IpcChannels.impactsGenerateRepair]({ impactItemId: 'missing' })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '影响项不存在' }
    })
    expect(
      await fixture.handlers[IpcChannels.impactsGenerateRepair]({
        impactItemId: pendingItem.id
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '目标章节已有草稿，请直接处理该草稿' }
    })
  })

  it('adds and revokes L0 exceptions and gates Canon commit on open blockers', async () => {
    fixture.seedChapter('c1')
    const chapters = new ChapterRepository(fixture.activeDb)
    const draft = chapters.createDraft(
      'c1',
      { content: '待定稿正文。', summary: '待定稿摘要。' },
      DRAFT_META
    )
    const revisionId = draft.revision!.id
    markAnalysisReady(fixture.activeDb, 'c1', revisionId)
    const { issueId } = insertReviewIssue(fixture.activeDb, {
      chapterId: 'c1',
      revisionId,
      layer: 'L0',
      severity: 'blocker',
      title: '硬冲突'
    })
    const l1 = insertReviewIssue(fixture.activeDb, {
      chapterId: 'c1',
      revisionId,
      layer: 'L1',
      severity: 'medium',
      title: '节奏偏慢'
    })

    expect(
      await fixture.handlers[IpcChannels.chaptersCommit]({ chapterId: 'c1', revisionId })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '本章存在未解决的硬冲突' }
    })

    expect(
      await fixture.handlers[IpcChannels.reviewsException]({
        issueId,
        reason: '   ',
        scope: 'chapter'
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '例外理由不能为空' }
    })
    expect(
      await fixture.handlers[IpcChannels.reviewsException]({
        issueId: l1.issueId,
        reason: '理由',
        scope: 'chapter'
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只有阻断定稿的 L0 硬冲突可以标为例外' }
    })
    expect(
      await fixture.handlers[IpcChannels.reviewsException]({
        issueId: 'missing',
        reason: '理由',
        scope: 'chapter'
      })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '问题不存在' }
    })

    const added = await fixture.handlers[IpcChannels.reviewsException]({
      issueId,
      reason: '  作者确认冲突可接受  ',
      scope: 'chapter'
    })
    if (!added.ok) {
      throw new Error(`expected exception to succeed: ${JSON.stringify(added.error)}`)
    }
    const exceptionIssue = (added.data as ChapterReviewView).issues.find(
      (issue) => issue.id === issueId
    )
    expect(exceptionIssue).toMatchObject({
      status: 'exception',
      resolutionReason: '作者确认冲突可接受',
      exceptionScope: 'chapter'
    })
    const exceptionId = exceptionIssue?.exceptionId
    if (typeof exceptionId !== 'string') {
      throw new Error('预期返回例外 id')
    }

    const committed = await fixture.handlers[IpcChannels.chaptersCommit]({
      chapterId: 'c1',
      revisionId
    })
    expect(committed).toMatchObject({
      ok: true,
      data: { chapter: { status: 'canon' }, revision: { id: revisionId, status: 'canon' } }
    })

    const revoked = await fixture.handlers[IpcChannels.reviewsRevokeException]({
      exceptionId
    })
    if (!revoked.ok) {
      throw new Error(`expected revoke to succeed: ${JSON.stringify(revoked.error)}`)
    }
    expect(
      (revoked.data as ChapterReviewView).issues.find((issue) => issue.id === issueId)
    ).toMatchObject({
      status: 'open',
      resolutionReason: null,
      exceptionId: null,
      exceptionScope: null
    })
    expect(
      await fixture.handlers[IpcChannels.reviewsRevokeException]({ exceptionId })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '例外已撤销' }
    })
    expect(
      await fixture.handlers[IpcChannels.reviewsRevokeException]({ exceptionId: 'missing' })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '例外不存在' }
    })
  })

  it('returns null for a fresh style profile and round-trips style saves', async () => {
    expect(await fixture.handlers[IpcChannels.styleGet](undefined)).toEqual({
      ok: true,
      data: null
    })

    const saved = await fixture.handlers[IpcChannels.styleSave](STYLE_INPUT)
    if (!saved.ok) {
      throw new Error(`expected style save to succeed: ${JSON.stringify(saved.error)}`)
    }
    const view = saved.data as StyleProfileView
    expect(view).toMatchObject({
      scope: 'project',
      entityId: null,
      name: '冷峻叙事',
      pov: STYLE_INPUT.pov,
      tense: STYLE_INPUT.tense,
      narrativeDistance: STYLE_INPUT.narrativeDistance,
      tone: STYLE_INPUT.tone,
      sentenceRhythm: STYLE_INPUT.sentenceRhythm,
      vocabulary: STYLE_INPUT.vocabulary,
      dialogueStyle: STYLE_INPUT.dialogueStyle,
      bannedPhrases: ['仿佛', '宛如'],
      sampleText: STYLE_INPUT.sampleText
    })
    expect(view.id).toEqual(expect.any(String))

    expect(await fixture.handlers[IpcChannels.styleGet](undefined)).toEqual({
      ok: true,
      data: view
    })

    const updated = await fixture.handlers[IpcChannels.styleSave]({
      ...STYLE_INPUT,
      name: '新文风',
      bannedPhrases: []
    })
    expect(updated).toMatchObject({
      ok: true,
      data: { id: view.id, name: '新文风', bannedPhrases: [] }
    })
  })

  it('includes the saved style profile in chapter context previews', async () => {
    fixture.seedChapter('p1')
    const saved = await fixture.handlers[IpcChannels.styleSave](STYLE_INPUT)
    if (!saved.ok) {
      throw new Error(`expected style save to succeed: ${JSON.stringify(saved.error)}`)
    }

    const preview = await fixture.handlers[IpcChannels.chaptersPreviewContext]({
      chapterId: 'p1'
    })
    if (!preview.ok) {
      throw new Error(`expected preview to succeed: ${JSON.stringify(preview.error)}`)
    }
    expect((preview.data as ChapterContextPreview).sections).toContainEqual(
      expect.objectContaining({
        id: 'style',
        label: '文风档案',
        included: true,
        content: expect.stringContaining('禁用表达：仿佛、宛如')
      })
    )
  })

  it('returns an empty inbox for a fresh project and seeded issues in the inbox', async () => {
    expect(await fixture.handlers[IpcChannels.reviewsInbox](undefined)).toEqual({
      ok: true,
      data: { issues: [], runs: [], volumes: [], staleChapterCount: 0 }
    })

    const revisionId = seedReviewDraft(fixture)
    const { issueId, runId } = insertReviewIssue(fixture.activeDb, {
      chapterId: 'p1',
      revisionId,
      layer: 'L1',
      severity: 'medium',
      title: '节奏偏慢'
    })

    const result = await fixture.handlers[IpcChannels.reviewsInbox](undefined)
    if (!result.ok) {
      throw new Error(`expected inbox to load: ${JSON.stringify(result.error)}`)
    }
    const inbox = result.data as ReviewInboxView
    expect(inbox).toMatchObject({
      runs: [],
      staleChapterCount: 0
    })
    expect(inbox.volumes).toContainEqual(
      expect.objectContaining({ title: '第一卷 雨夜启程', canonChapterCount: 0 })
    )
    expect(inbox.issues).toContainEqual(
      expect.objectContaining({
        id: issueId,
        runId,
        layer: 'L1',
        severity: 'medium',
        category: 'pacing',
        title: '节奏偏慢',
        status: 'open',
        chapterId: 'p1',
        chapterTitle: '第1章 测试',
        volumeId: null,
        volumeTitle: null
      })
    )
  })

  it('starts volume and book review jobs with the expected targets and inputs', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(
      { issues: [makeLongIssuePayload({ title: '卷级节奏偏慢' })] },
      { inputTokens: 50, outputTokens: 20 }
    )
    replaceFixture({ aiSettings: new StubAiSettings(provider) })
    const { volumeId } = seedCanonVolumeChapter(fixture)

    const startedVolume = await fixture.handlers[IpcChannels.reviewsRunVolume]({ volumeId })
    if (!startedVolume.ok) {
      throw new Error(`expected volume review to start: ${JSON.stringify(startedVolume.error)}`)
    }
    const volumeJob = startedVolume.data as JobRecord
    expect(volumeJob).toMatchObject({ type: 'review', status: 'queued' })
    expect(JSON.parse(volumeJob.inputJson ?? 'null')).toEqual({ volumeId })
    expect(rawJobTarget(fixture.activeDb, volumeJob.id)).toEqual({
      target_type: 'volume',
      target_id: volumeId
    })

    const volumeDone = await waitForJob(fixture.jobRepo, volumeJob.id, 'done')
    expect(JSON.parse(volumeDone.outputJson ?? 'null')).toEqual({
      volumeId,
      runId: expect.any(String)
    })
    const volumeInbox = await fixture.handlers[IpcChannels.reviewsInbox](undefined)
    expect(volumeInbox).toMatchObject({
      ok: true,
      data: {
        runs: [
          expect.objectContaining({
            layer: 'L2',
            scope: 'volume',
            targetId: volumeId,
            targetTitle: '第一卷 测试',
            status: 'done'
          })
        ],
        issues: expect.arrayContaining([
          expect.objectContaining({
            layer: 'L2',
            title: '卷级节奏偏慢',
            status: 'open',
            chapterId: 'c1',
            volumeId
          })
        ])
      }
    })

    provider.enqueue(
      { issues: [makeLongIssuePayload({ title: '全书节奏偏慢' })] },
      { inputTokens: 70, outputTokens: 25 }
    )
    const startedBook = await fixture.handlers[IpcChannels.reviewsRunBook](undefined)
    if (!startedBook.ok) {
      throw new Error(`expected book review to start: ${JSON.stringify(startedBook.error)}`)
    }
    const bookJob = startedBook.data as JobRecord
    expect(bookJob).toMatchObject({ type: 'review', status: 'queued' })
    expect(JSON.parse(bookJob.inputJson ?? 'null')).toEqual({})
    expect(rawJobTarget(fixture.activeDb, bookJob.id)).toEqual({
      target_type: 'project',
      target_id: fixture.project.id
    })
    const bookDone = await waitForJob(fixture.jobRepo, bookJob.id, 'done')
    expect(JSON.parse(bookDone.outputJson ?? 'null')).toEqual({
      runId: expect.any(String)
    })
  })

  it('rejects invalid long-review starts before creating a job', async () => {
    expect(
      await fixture.handlers[IpcChannels.reviewsRunVolume]({ volumeId: 'missing-volume' })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '卷不存在' }
    })
    expect(countJobs(fixture.activeDb)).toBe(0)

    insertApprovedPlanItem(fixture.activeDb, {
      id: 'vol-empty',
      level: 'volume',
      order: 1,
      title: '空卷'
    })
    new ChapterRepository(fixture.activeDb).materializeFromPlan()

    expect(
      await fixture.handlers[IpcChannels.reviewsRunVolume]({ volumeId: 'vol-empty' })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '本卷尚无已定稿章节，无法进行卷级审阅' }
    })
    expect(await fixture.handlers[IpcChannels.reviewsRunBook](undefined)).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '尚无已定稿章节，无法进行全书审阅' }
    })
    expect(countJobs(fixture.activeDb)).toBe(0)
  })

  it('dismisses open inbox issues and enforces inbox dismissal rules', async () => {
    const revisionId = seedReviewDraft(fixture)
    const open = insertReviewIssue(fixture.activeDb, {
      chapterId: 'p1',
      revisionId,
      layer: 'L1',
      severity: 'high',
      title: '对白生硬'
    })
    const blocker = insertReviewIssue(fixture.activeDb, {
      chapterId: 'p1',
      revisionId,
      layer: 'L0',
      severity: 'blocker',
      title: '硬冲突'
    })

    for (const reason of ['', '   ']) {
      expect(
        await fixture.handlers[IpcChannels.reviewsInboxDismiss]({
          issueId: open.issueId,
          reason
        })
      ).toEqual({
        ok: false,
        error: { code: 'INVALID_INPUT', message: '驳回理由不能为空' }
      })
    }

    expect(
      await fixture.handlers[IpcChannels.reviewsInboxDismiss]({
        issueId: 'missing-issue',
        reason: '误报'
      })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '问题不存在' }
    })

    expect(
      await fixture.handlers[IpcChannels.reviewsInboxDismiss]({
        issueId: blocker.issueId,
        reason: '例外放行'
      })
    ).toEqual({
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: 'L0 硬冲突不能驳回，请修复或标为例外'
      }
    })

    const dismissed = await fixture.handlers[IpcChannels.reviewsInboxDismiss]({
      issueId: open.issueId,
      reason: '  已确认误报  '
    })
    if (!dismissed.ok) {
      throw new Error(`expected inbox dismissal to succeed: ${JSON.stringify(dismissed.error)}`)
    }
    const inbox = dismissed.data as ReviewInboxView
    expect(inbox.issues).toContainEqual(
      expect.objectContaining({
        id: open.issueId,
        status: 'dismissed',
        resolutionReason: '已确认误报'
      })
    )
    expect(inbox.issues).toContainEqual(
      expect.objectContaining({ id: blocker.issueId, status: 'open' })
    )

    expect(
      await fixture.handlers[IpcChannels.reviewsInboxDismiss]({
        issueId: open.issueId,
        reason: '再次驳回'
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只能驳回未处理的问题' }
    })
  })

  it('bulk-dismisses inbox issues atomically through IPC with strict validation', async () => {
    const revisionId = seedReviewDraft(fixture)
    const first = insertReviewIssue(fixture.activeDb, {
      chapterId: 'p1',
      revisionId,
      layer: 'L1',
      severity: 'high',
      title: '批量一'
    })
    const second = insertReviewIssue(fixture.activeDb, {
      chapterId: 'p1',
      revisionId,
      layer: 'L1',
      severity: 'medium',
      title: '批量二'
    })
    const untouched = insertReviewIssue(fixture.activeDb, {
      chapterId: 'p1',
      revisionId,
      layer: 'L1',
      severity: 'low',
      title: '保持待处理'
    })
    const blocker = insertReviewIssue(fixture.activeDb, {
      chapterId: 'p1',
      revisionId,
      layer: 'L0',
      severity: 'blocker',
      title: '批量阻断'
    })

    const invalidInputs: unknown[] = [
      { issueIds: [], reason: '误报' },
      { issueIds: [first.issueId], reason: '误报', extra: true },
      { issueIds: [''], reason: '误报' },
      { issueIds: Array.from({ length: 501 }, (_, index) => `id-${index}`), reason: '误报' },
      { issueIds: [first.issueId], reason: 'x'.repeat(1001) },
      { issueIds: first.issueId, reason: '误报' },
      { reason: '误报' },
      null
    ]
    for (const input of invalidInputs) {
      expect(await fixture.handlers[IpcChannels.reviewsInboxDismissMany](input)).toEqual(
        INVALID_INPUT
      )
    }

    expect(
      await fixture.handlers[IpcChannels.reviewsInboxDismissMany]({
        issueIds: [first.issueId],
        reason: '   '
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '驳回理由不能为空' }
    })
    expect(
      await fixture.handlers[IpcChannels.reviewsInboxDismissMany]({
        issueIds: [first.issueId, 'missing-issue'],
        reason: '误报'
      })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '问题不存在' }
    })
    expect(
      await fixture.handlers[IpcChannels.reviewsInboxDismissMany]({
        issueIds: [first.issueId, blocker.issueId],
        reason: '误报'
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: 'L0 硬冲突不能驳回，请修复或标为例外' }
    })

    const before = await fixture.handlers[IpcChannels.reviewsInbox](undefined)
    if (!before.ok) throw new Error('expected inbox')
    const beforeIssues = (before.data as ReviewInboxView).issues
    expect(beforeIssues.find((issue) => issue.id === first.issueId)).toMatchObject({
      status: 'open',
      resolutionReason: null
    })
    expect(beforeIssues.find((issue) => issue.id === second.issueId)).toMatchObject({
      status: 'open'
    })

    const dismissed = await fixture.handlers[IpcChannels.reviewsInboxDismissMany]({
      issueIds: [first.issueId, second.issueId, first.issueId],
      reason: '  批量误报  '
    })
    if (!dismissed.ok) {
      throw new Error(`expected bulk dismissal to succeed: ${JSON.stringify(dismissed.error)}`)
    }
    const inbox = dismissed.data as ReviewInboxView
    expect(inbox.issues).toContainEqual(
      expect.objectContaining({
        id: first.issueId,
        status: 'dismissed',
        resolutionReason: '批量误报'
      })
    )
    expect(inbox.issues).toContainEqual(
      expect.objectContaining({
        id: second.issueId,
        status: 'dismissed',
        resolutionReason: '批量误报'
      })
    )
    expect(inbox.issues).toContainEqual(
      expect.objectContaining({ id: untouched.issueId, status: 'open' })
    )
    expect(inbox.issues).toContainEqual(
      expect.objectContaining({ id: blocker.issueId, status: 'open' })
    )

    expect(
      await fixture.handlers[IpcChannels.reviewsInboxDismissMany]({
        issueIds: [first.issueId],
        reason: '再次驳回'
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只能驳回未处理的问题' }
    })
  })

  it('exports a markdown canon snapshot and records the done export row in the library', async () => {
    fixture.seedChapter('c1')
    commitChapterWithFacts(fixture, 'c1', [], '雨夜定稿正文。')

    const result = await fixture.handlers[IpcChannels.exportsSnapshot]({ format: 'markdown' })
    if (!result.ok) {
      throw new Error(`expected export to succeed: ${JSON.stringify(result.error)}`)
    }
    const view = result.data as ExportResultView
    expect(view).toMatchObject({ format: 'markdown', status: 'done' })
    expect(view.id).toEqual(expect.any(String))
    expect(view.createdAt).toEqual(expect.any(String))
    expect(dirname(view.path)).toBe(join(fixture.project.folderPath, 'exports'))
    expect(existsSync(join(view.path, 'manifest.json'))).toBe(true)
    const manuscriptFiles = readdirSync(join(view.path, 'manuscript'))
    expect(manuscriptFiles).toHaveLength(1)
    expect(manuscriptFiles[0]).toMatch(/\.md$/)

    expect(fixture.exportRecords.list(fixture.project.id)).toContainEqual({
      id: view.id,
      projectId: fixture.project.id,
      format: 'markdown',
      path: view.path,
      status: 'done',
      error: null,
      createdAt: view.createdAt
    })
  })

  it('exports docx and epub canon snapshots through IPC', async () => {
    fixture.seedChapter('c1')
    commitChapterWithFacts(fixture, 'c1', [], '雨夜定稿正文。')

    for (const [format, bookFile] of [
      ['docx', '测试项目.docx'],
      ['epub', '测试项目.epub']
    ] as const) {
      const result = await fixture.handlers[IpcChannels.exportsSnapshot]({ format })
      if (!result.ok) {
        throw new Error(`expected export to succeed: ${JSON.stringify(result.error)}`)
      }
      const view = result.data as ExportResultView
      expect(view).toMatchObject({ format, status: 'done' })
      expect(view.id).toEqual(expect.any(String))
      expect(view.createdAt).toEqual(expect.any(String))
      expect(dirname(view.path)).toBe(join(fixture.project.folderPath, 'exports'))
      expect(existsSync(join(view.path, 'manifest.json'))).toBe(true)
      expect(existsSync(join(view.path, bookFile))).toBe(true)
      expect(
        readFileSync(join(view.path, bookFile)).subarray(0, 2).toString('latin1')
      ).toBe('PK')
      const manifest = JSON.parse(
        readFileSync(join(view.path, 'manifest.json'), 'utf8')
      ) as {
        schemaVersion: number
        projectId: string
        title: string
        format: string
        files: string[]
      }
      expect(manifest).toMatchObject({
        schemaVersion: 1,
        projectId: fixture.project.id,
        title: fixture.project.name,
        format,
        files: ['manifest.json', bookFile]
      })
      expect(fixture.exportRecords.list(fixture.project.id)).toContainEqual({
        id: view.id,
        projectId: fixture.project.id,
        format,
        path: view.path,
        status: 'done',
        error: null,
        createdAt: view.createdAt
      })
    }
  })

  it('exports pdf snapshots with custom layout options and rejects malformed layouts at the schema', async () => {
    fixture.seedChapter('c1')
    commitChapterWithFacts(fixture, 'c1', [], '雨夜定稿正文。')

    for (const payload of [
      { format: 'pdf', pdfLayout: null },
      { format: 'pdf', pdfLayout: {} },
      { format: 'pdf', pdfLayout: { bodyFontSize: 9, marginX: 64, marginY: 72 } },
      { format: 'pdf', pdfLayout: { bodyFontSize: 12, marginX: 64 } },
      { format: 'pdf', pdfLayout: { bodyFontSize: 12, marginX: 64, marginY: 72, extra: true } },
      { format: 'markdown', pdfLayout: { bodyFontSize: 12, marginX: 64, marginY: 72 } },
      { format: 'pdf', pdfLayout: { bodyFontSize: '12', marginX: 64, marginY: 72 } },
      { format: 'pdf', pdfLayout: { paper: 'A3', bodyFontSize: 12, marginX: 64, marginY: 72 } },
      { format: 'pdf', pdfLayout: { paper: 'a4', bodyFontSize: 12, marginX: 64, marginY: 72 } },
      { format: 'pdf', pdfLayout: { paper: null, bodyFontSize: 12, marginX: 64, marginY: 72 } },
      { format: 'pdf', pdfLayout: { orientation: 'horizontal', bodyFontSize: 12, marginX: 64, marginY: 72 } },
      { format: 'pdf', pdfLayout: { orientation: 'Landscape', bodyFontSize: 12, marginX: 64, marginY: 72 } },
      { format: 'pdf', pdfLayout: { orientation: null, bodyFontSize: 12, marginX: 64, marginY: 72 } }
    ]) {
      expect(await fixture.handlers[IpcChannels.exportsSnapshot](payload)).toEqual(INVALID_INPUT)
    }
    expect(fixture.exportRecords.list(fixture.project.id)).toEqual([])

    const customLayout = { orientation: 'landscape', bodyFontSize: 16, marginX: 40, marginY: 40 }
    const result = await fixture.handlers[IpcChannels.exportsSnapshot]({
      format: 'pdf',
      pdfLayout: customLayout
    })
    if (!result.ok) {
      throw new Error(`expected pdf export to succeed: ${JSON.stringify(result.error)}`)
    }
    const view = result.data as ExportResultView
    expect(view).toMatchObject({ format: 'pdf', status: 'done' })
    const manifest = JSON.parse(readFileSync(join(view.path, 'manifest.json'), 'utf8')) as {
      pdfLayout: unknown
    }
    expect(manifest.pdfLayout).toEqual({
      paper: 'A4',
      orientation: 'landscape',
      bodyFontSize: 16,
      marginX: 40,
      marginY: 40
    })
    const book = readFileSync(join(view.path, '测试项目.pdf'))
    expect(book.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')
  })

  it('exports pdf canon snapshots and enforces the consistency gate through IPC', async () => {
    fixture.seedChapter('c1')
    commitChapterWithFacts(fixture, 'c1', [], '雨夜定稿正文。')

    const pdfResult = await fixture.handlers[IpcChannels.exportsSnapshot]({ format: 'pdf' })
    if (!pdfResult.ok) {
      throw new Error(`expected pdf export to succeed: ${JSON.stringify(pdfResult.error)}`)
    }
    const pdfView = pdfResult.data as ExportResultView
    expect(pdfView).toMatchObject({ format: 'pdf', status: 'done' })
    expect(dirname(pdfView.path)).toBe(join(fixture.project.folderPath, 'exports'))
    expect(existsSync(join(pdfView.path, 'manifest.json'))).toBe(true)
    expect(existsSync(join(pdfView.path, '测试项目.pdf'))).toBe(true)
    const pdfBook = readFileSync(join(pdfView.path, '测试项目.pdf'))
    expect(pdfBook.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')
    expect(decodePdfTextForTest(pdfBook).replace(/\s+/g, '')).toContain('雨夜定稿正文。')
    const pdfManifest = JSON.parse(
      readFileSync(join(pdfView.path, 'manifest.json'), 'utf8')
    ) as {
      schemaVersion: number
      projectId: string
      title: string
      format: string
      files: string[]
    }
    expect(pdfManifest).toMatchObject({
      schemaVersion: 1,
      projectId: fixture.project.id,
      title: fixture.project.name,
      format: 'pdf',
      files: ['manifest.json', '测试项目.pdf']
    })

    const now = nowIso()
    fixture.activeDb
      .prepare(
        `INSERT INTO impact_items (
           id, change_set_id, target_type, target_id, severity, reason, status,
           created_at, updated_at
         ) VALUES (?, 'change-set-1', 'chapter', 'c1', 'blocker', '下游硬冲突', 'pending', ?, ?)`
      )
      .run(newId(), now, now)

    const gate = {
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: '存在未解决的高严重度一致性影响项，暂不能导出'
      }
    }
    expect(await fixture.handlers[IpcChannels.exportsSnapshot]({ format: 'markdown' })).toEqual(gate)
    expect(await fixture.handlers[IpcChannels.exportsSnapshot]({ format: 'pdf' })).toEqual(gate)
    const rows = fixture.exportRecords.list(fixture.project.id)
    expect(rows).toHaveLength(3)
    expect(rows.filter((row) => row.status === 'done')).toEqual([
      expect.objectContaining({
        id: pdfView.id,
        format: 'pdf',
        path: pdfView.path,
        status: 'done',
        error: null
      })
    ])
    const errorRows = rows.filter((row) => row.status === 'error')
    expect(errorRows.map((row) => row.format).sort()).toEqual(['markdown', 'pdf'])
    expect(
      errorRows.every(
        (row) =>
          row.error === '存在未解决的高严重度一致性影响项，暂不能导出' &&
          !existsSync(row.path)
      )
    ).toBe(true)
    expect(existsSync(pdfView.path)).toBe(true)
    expect(readdirSync(join(fixture.project.folderPath, 'exports'))).toEqual([
      pdfView.path.split(/[\\/]/).at(-1)
    ])
  })

  it('validates M6 style, review inbox, and export inputs', async () => {
    const expectInvalid = async (
      channel: IpcChannel,
      payloads: readonly unknown[]
    ): Promise<void> => {
      for (const payload of payloads) {
        expect(await fixture.handlers[channel](payload)).toEqual(INVALID_INPUT)
      }
    }

    await expectInvalid(IpcChannels.styleGet, [{}, { extra: true }, null, 'style'])
    await expectInvalid(IpcChannels.styleSave, [
      {},
      null,
      { ...STYLE_INPUT, extra: true },
      { ...STYLE_INPUT, name: '' },
      { ...STYLE_INPUT, name: '   ' },
      { ...STYLE_INPUT, bannedPhrases: 'not-array' },
      { ...STYLE_INPUT, bannedPhrases: [123] },
      { ...STYLE_INPUT, bannedPhrases: Array.from({ length: 51 }, () => 'x') },
      { ...STYLE_INPUT, sampleText: 'x'.repeat(4001) }
    ])
    const missingSampleText: Record<string, unknown> = { ...STYLE_INPUT }
    delete missingSampleText.sampleText
    await expectInvalid(IpcChannels.styleSave, [missingSampleText])

    await expectInvalid(IpcChannels.reviewsInbox, [{}, { extra: true }, null, 'inbox'])
    await expectInvalid(IpcChannels.reviewsRunVolume, [
      {},
      null,
      { volumeId: '' },
      { volumeId: 42 },
      { volumeId: 'v1', extra: true }
    ])
    await expectInvalid(IpcChannels.reviewsRunBook, [{}, { extra: true }, null, 'book'])
    await expectInvalid(IpcChannels.reviewsInboxDismiss, [
      {},
      null,
      { issueId: 'i1' },
      { reason: '误报' },
      { issueId: '', reason: '误报' },
      { issueId: 1, reason: '误报' },
      { issueId: 'i1', reason: 42 },
      { issueId: 'i1', reason: 'x'.repeat(1001) },
      { issueId: 'i1', reason: '误报', extra: true }
    ])
    await expectInvalid(IpcChannels.exportsSnapshot, [
      {},
      null,
      { format: '' },
      { format: 'txt' },
      { format: 42 },
      { format: 'markdown', extra: true }
    ])

    // The schema admits empty/whitespace reasons and unsupported enum formats
    // so service-level domain errors surface with their typed messages.
    for (const reason of ['', '   ']) {
      expect(
        await fixture.handlers[IpcChannels.reviewsInboxDismiss]({
          issueId: 'missing-issue',
          reason
        })
      ).toEqual({
        ok: false,
        error: { code: 'INVALID_INPUT', message: '驳回理由不能为空' }
      })
    }
    expect(await fixture.handlers[IpcChannels.exportsSnapshot]({ format: 'pdf' })).toEqual({
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: '没有可导出的已定稿章节'
      }
    })
  })

  it('validates M7 story doctor and rollback inputs strictly', async () => {
    const expectInvalid = async (
      channel: IpcChannel,
      payloads: readonly unknown[]
    ): Promise<void> => {
      for (const payload of payloads) {
        expect(await fixture.handlers[channel](payload)).toEqual(INVALID_INPUT)
      }
    }

    await expectInvalid(IpcChannels.storyDoctorPropose, [
      {},
      null,
      { message: '' },
      { message: '   ' },
      { message: 'a'.repeat(2001) },
      { message: 42 },
      { message: '移除灵视', extra: true }
    ])
    await expectInvalid(IpcChannels.storyDoctorRuns, [{}, { extra: true }, null, 'runs'])
    for (const channel of [
      IpcChannels.storyDoctorGet,
      IpcChannels.storyDoctorApply,
      IpcChannels.storyDoctorReject,
      IpcChannels.storyDoctorUndo
    ] as const) {
      await expectInvalid(channel, [
        {},
        null,
        { runId: '' },
        { runId: 42 },
        { runId: 'run-1', extra: true }
      ])
    }
    await expectInvalid(IpcChannels.chaptersRevisions, [
      {},
      null,
      { chapterId: '' },
      { chapterId: 42 },
      { chapterId: 'c1', extra: true }
    ])
    await expectInvalid(IpcChannels.chaptersRollback, [
      {},
      null,
      { chapterId: 'c1' },
      { revisionId: 'rev-1' },
      { chapterId: '', revisionId: 'rev-1' },
      { chapterId: 'c1', revisionId: '' },
      { chapterId: 'c1', revisionId: 'rev-1', extra: true }
    ])
  })

  it('rejects story doctor proposals without canon chapters before creating a job', async () => {
    const result = await fixture.handlers[IpcChannels.storyDoctorPropose]({
      message: '移除灵视'
    })
    expect(result).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '尚无已定稿章节，无法使用故事医生' }
    })
    expect(countJobs(fixture.activeDb)).toBe(0)
    const runs = fixture.activeDb
      .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM story_doctor_runs')
      .get()
    expect(runs?.count).toBe(0)
  })

  it('starts and completes a story_doctor proposal job through IPC', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(
      {
        interpretation: '移除灵视设定',
        corrections: [
          {
            action: 'suppress',
            chapterId: 'c1',
            factId: 'fact-ability',
            reason: '林昼并未觉醒灵视',
            explanation: '作者明确本章不应出现灵视设定',
            confidence: 0.95
          }
        ]
      },
      { inputTokens: 12, outputTokens: 8 }
    )
    replaceFixture({ aiSettings: new StubAiSettings(provider) })
    seedStoryDoctorFixture(fixture)

    const result = await fixture.handlers[IpcChannels.storyDoctorPropose]({
      message: '  移除林昼的灵视  '
    })
    if (!result.ok) {
      throw new Error(`expected propose to succeed: ${JSON.stringify(result.error)}`)
    }
    const job = result.data as JobRecord
    expect(job).toMatchObject({ type: 'story_doctor', status: 'queued', progress: 0 })
    expect(JSON.parse(job.inputJson ?? 'null')).toEqual({ message: '移除林昼的灵视' })

    const done = await waitForJob(fixture.jobRepo, job.id, 'done')
    const output = JSON.parse(done.outputJson ?? 'null') as { runId: string }
    expect(output.runId).toEqual(expect.any(String))

    const runs = await fixture.handlers[IpcChannels.storyDoctorRuns](undefined)
    if (!runs.ok) {
      throw new Error(`expected runs to load: ${JSON.stringify(runs.error)}`)
    }
    expect(runs.data).toEqual([
      expect.objectContaining({
        id: output.runId,
        message: '移除林昼的灵视',
        interpretation: '移除灵视设定',
        status: 'proposed',
        proposalCount: 1,
        inputTokens: 12,
        outputTokens: 8,
        resolvedAt: null
      })
    ])

    const detail = await fixture.handlers[IpcChannels.storyDoctorGet]({
      runId: output.runId
    })
    if (!detail.ok) {
      throw new Error(`expected detail to load: ${JSON.stringify(detail.error)}`)
    }
    const view = detail.data as StoryDoctorRunDetailView
    expect(view).toMatchObject({ id: output.runId, status: 'proposed', proposalCount: 1 })
    expect(view.proposals).toHaveLength(1)
    expect(view.proposals[0]).toMatchObject({
      chapterId: 'c1',
      action: 'suppress',
      targetFactId: 'fact-ability',
      targetFactLabel: '林昼 拥有能力：灵视',
      status: 'proposed'
    })
    expect(Array.isArray(view.impacts)).toBe(true)
    expect(fixture.usage.list(fixture.project.id)).toEqual([
      expect.objectContaining({
        feature: 'story_doctor',
        inputTokens: 12,
        outputTokens: 8
      })
    ])
  })

  it('lists, gets, applies, undoes, and rejects story doctor runs with typed errors', async () => {
    seedStoryDoctorFixture(fixture)
    const firstRunId = seedStoryDoctorRun(fixture, '第一次移除灵视')
    const secondRunId = seedStoryDoctorRun(fixture, '第二次移除灵视')

    const listed = await fixture.handlers[IpcChannels.storyDoctorRuns](undefined)
    if (!listed.ok) {
      throw new Error(`expected runs to load: ${JSON.stringify(listed.error)}`)
    }
    const summaries = listed.data as StoryDoctorRunSummaryView[]
    expect(summaries.map((run) => run.id)).toEqual([secondRunId, firstRunId])
    expect(
      summaries.every((run) => run.status === 'proposed' && run.proposalCount === 1)
    ).toBe(true)

    const detail = await fixture.handlers[IpcChannels.storyDoctorGet]({ runId: firstRunId })
    if (!detail.ok) {
      throw new Error(`expected detail to load: ${JSON.stringify(detail.error)}`)
    }
    const detailView = detail.data as StoryDoctorRunDetailView
    expect(detailView).toMatchObject({ id: firstRunId, status: 'proposed', proposalCount: 1 })
    expect(detailView.proposals).toHaveLength(1)
    expect(detailView.proposals[0]).toMatchObject({
      chapterId: 'c1',
      action: 'suppress',
      targetFactId: 'fact-ability',
      targetFactLabel: '林昼 拥有能力：灵视',
      status: 'proposed',
      overrideId: null,
      changeSetId: null
    })
    expect(await fixture.handlers[IpcChannels.storyDoctorGet]({ runId: 'missing-run' })).toEqual(
      { ok: false, error: { code: 'NOT_FOUND', message: '提案不存在' } }
    )

    const applied = await fixture.handlers[IpcChannels.storyDoctorApply]({
      runId: firstRunId
    })
    if (!applied.ok) {
      throw new Error(`expected apply to succeed: ${JSON.stringify(applied.error)}`)
    }
    const appliedView = applied.data as StoryDoctorRunDetailView
    expect(appliedView).toMatchObject({
      id: firstRunId,
      status: 'applied',
      impacts: [],
      resolvedAt: expect.any(String)
    })
    expect(appliedView.proposals[0]).toMatchObject({
      status: 'applied',
      overrideId: expect.any(String),
      changeSetId: expect.any(String),
      resolvedAt: expect.any(String)
    })
    expect(factStatus(fixture.activeDb, 'fact-ability')).toBe('retconned')
    expect(overrideStatuses(fixture.activeDb)).toEqual(['active'])
    expect(
      await fixture.handlers[IpcChannels.storyDoctorApply]({ runId: firstRunId })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只能应用待处理的提案' }
    })
    expect(
      await fixture.handlers[IpcChannels.storyDoctorReject]({ runId: firstRunId })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只能拒绝待处理的提案' }
    })

    const undone = await fixture.handlers[IpcChannels.storyDoctorUndo]({
      runId: firstRunId
    })
    if (!undone.ok) {
      throw new Error(`expected undo to succeed: ${JSON.stringify(undone.error)}`)
    }
    const undoneView = undone.data as StoryDoctorRunDetailView
    expect(undoneView).toMatchObject({ id: firstRunId, status: 'undone', impacts: [] })
    expect(undoneView.proposals[0]).toMatchObject({
      status: 'undone',
      overrideId: appliedView.proposals[0]!.overrideId,
      changeSetId: appliedView.proposals[0]!.changeSetId
    })
    expect(factStatus(fixture.activeDb, 'fact-ability')).toBe('active')
    expect(overrideStatuses(fixture.activeDb)).toEqual(['revoked'])
    expect(
      await fixture.handlers[IpcChannels.storyDoctorUndo]({ runId: firstRunId })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只能撤销已应用的提案' }
    })
    expect(
      await fixture.handlers[IpcChannels.storyDoctorApply]({ runId: firstRunId })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只能应用待处理的提案' }
    })
    expect(
      await fixture.handlers[IpcChannels.storyDoctorReject]({ runId: firstRunId })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只能拒绝待处理的提案' }
    })

    const rejected = await fixture.handlers[IpcChannels.storyDoctorReject]({
      runId: secondRunId
    })
    if (!rejected.ok) {
      throw new Error(`expected reject to succeed: ${JSON.stringify(rejected.error)}`)
    }
    const rejectedView = rejected.data as StoryDoctorRunDetailView
    expect(rejectedView).toMatchObject({
      id: secondRunId,
      status: 'rejected',
      impacts: [],
      resolvedAt: expect.any(String)
    })
    expect(rejectedView.proposals[0]).toMatchObject({
      status: 'rejected',
      overrideId: null,
      changeSetId: null,
      resolvedAt: expect.any(String)
    })
    expect(factStatus(fixture.activeDb, 'fact-ability')).toBe('active')
    expect(overrideStatuses(fixture.activeDb)).toEqual(['revoked'])

    for (const channel of [
      IpcChannels.storyDoctorApply,
      IpcChannels.storyDoctorReject,
      IpcChannels.storyDoctorUndo
    ] as const) {
      expect(await fixture.handlers[channel]({ runId: 'missing-run' })).toEqual({
        ok: false,
        error: { code: 'NOT_FOUND', message: '提案不存在' }
      })
    }
  })

  it('batch-applies and batch-rejects story doctor runs through the batch channel', async () => {
    seedStoryDoctorFixture(fixture)
    const firstRunId = seedStoryDoctorRun(fixture, '批量移除灵视')
    const doctor = new StoryDoctorRepository(fixture.activeDb)
    const secondRunId = doctor.createRun({
      message: '批量补充潜行状态',
      interpretation: '补充林昼的潜行状态',
      model: 'test-model',
      promptVersionId: null,
      inputTokens: 10,
      outputTokens: 5,
      proposals: [
        {
          chapterId: 'c1',
          action: 'assert',
          factId: null,
          patch: null,
          assertion: {
            subjectId: 'entity-hero',
            predicate: 'status',
            objectId: null,
            value: '潜行'
          },
          reason: '补充潜行状态',
          explanation: '作者说明林昼此时处于潜行状态',
          confidence: 0.8
        }
      ]
    })
    const thirdRunId = seedStoryDoctorRun(fixture, '批量拒绝一')
    const fourthRunId = seedStoryDoctorRun(fixture, '批量拒绝二')

    const applied = await fixture.handlers[IpcChannels.storyDoctorBatch]({
      runIds: [firstRunId, secondRunId, firstRunId],
      action: 'apply'
    })
    if (!applied.ok) {
      throw new Error(`expected batch apply to succeed: ${JSON.stringify(applied.error)}`)
    }
    const appliedSummaries = applied.data as StoryDoctorRunSummaryView[]
    expect(appliedSummaries.find((run) => run.id === firstRunId)).toMatchObject({
      status: 'applied',
      resolvedAt: expect.any(String)
    })
    expect(appliedSummaries.find((run) => run.id === secondRunId)).toMatchObject({
      status: 'applied',
      resolvedAt: expect.any(String)
    })
    expect(factStatus(fixture.activeDb, 'fact-ability')).toBe('retconned')

    const rejected = await fixture.handlers[IpcChannels.storyDoctorBatch]({
      runIds: [thirdRunId, fourthRunId],
      action: 'reject'
    })
    if (!rejected.ok) {
      throw new Error(`expected batch reject to succeed: ${JSON.stringify(rejected.error)}`)
    }
    const rejectedSummaries = rejected.data as StoryDoctorRunSummaryView[]
    expect(rejectedSummaries.find((run) => run.id === thirdRunId)?.status).toBe('rejected')
    expect(rejectedSummaries.find((run) => run.id === fourthRunId)?.status).toBe('rejected')
    expect(rejectedSummaries.find((run) => run.id === firstRunId)?.status).toBe('applied')

    expect(
      await fixture.handlers[IpcChannels.storyDoctorBatch]({
        runIds: [firstRunId, thirdRunId],
        action: 'apply'
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只能处理待处理的提案' }
    })
    expect(
      await fixture.handlers[IpcChannels.storyDoctorBatch]({
        runIds: ['missing-run'],
        action: 'reject'
      })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '提案不存在' }
    })

    for (const payload of [
      { runIds: [], action: 'apply' },
      { runIds: ['run-1'], action: 'undo' },
      { runIds: ['run-1'], action: 'apply', extra: true },
      { runIds: 'run-1', action: 'apply' }
    ]) {
      expect(await fixture.handlers[IpcChannels.storyDoctorBatch](payload)).toEqual(INVALID_INPUT)
    }

    fixture.registry.activeProject = null
    expect(
      await fixture.handlers[IpcChannels.storyDoctorBatch]({ runIds: ['run-1'], action: 'apply' })
    ).toEqual(NO_ACTIVE_PROJECT)
  })

  it('lists chapter revisions and rolls back to a superseded canon revision through IPC', async () => {
    fixture.seedChapter('c1')
    const chapters = new ChapterRepository(fixture.activeDb)
    const firstRevisionId = commitChapterWithFacts(fixture, 'c1', [], '第一章正文。')
    const started = chapters.startRevision('c1')
    const secondDraftId = started.revision!.id
    chapters.updateDraft('c1', secondDraftId, '第二版正文。')
    markAnalysisReady(fixture.activeDb, 'c1', secondDraftId)
    fixture.activeDb.prepare("UPDATE summaries SET content = '第二稿摘要。' WHERE status='draft' AND content=''").run()
    const committed = chapters.commit('c1', secondDraftId)
    const secondRevisionId = committed.revision!.id

    const listed = await fixture.handlers[IpcChannels.chaptersRevisions]({ chapterId: 'c1' })
    if (!listed.ok) {
      throw new Error(`expected revisions to load: ${JSON.stringify(listed.error)}`)
    }
    const revisions = listed.data as ChapterRevisionView[]
    expect(
      revisions.map((revision) => [revision.revisionNo, revision.status, revision.content])
    ).toEqual([
      [2, 'canon', '第二版正文。'],
      [1, 'superseded', '第一章正文。']
    ])
    expect(revisions[0]).toMatchObject({
      id: secondRevisionId,
      parentRevisionId: firstRevisionId,
      rootRevisionId: firstRevisionId
    })
    expect(
      await fixture.handlers[IpcChannels.chaptersRevisions]({ chapterId: 'missing' })
    ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: '章节不存在' } })

    fixture.seedChapter('c2')
    expect(
      await fixture.handlers[IpcChannels.chaptersRollback]({
        chapterId: 'c2',
        revisionId: 'missing-rev'
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只有已定稿章节可以回滚' }
    })
    expect(
      await fixture.handlers[IpcChannels.chaptersRollback]({
        chapterId: 'c1',
        revisionId: 'missing-rev'
      })
    ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: '版本不存在' } })
    expect(
      await fixture.handlers[IpcChannels.chaptersRollback]({
        chapterId: 'c1',
        revisionId: secondRevisionId
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '目标版本已是当前定稿' }
    })

    const rolled = await fixture.handlers[IpcChannels.chaptersRollback]({
      chapterId: 'c1',
      revisionId: firstRevisionId
    })
    if (!rolled.ok) {
      throw new Error(`expected rollback to succeed: ${JSON.stringify(rolled.error)}`)
    }
    const view = rolled.data as ChapterView
    expect(view.chapter).toMatchObject({
      id: 'c1',
      status: 'drafting',
      canonRevisionId: secondRevisionId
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
    expect(view.summary).toBe('摘要-c1')

    const after = await fixture.handlers[IpcChannels.chaptersRevisions]({ chapterId: 'c1' })
    if (!after.ok) {
      throw new Error(`expected revisions to reload: ${JSON.stringify(after.error)}`)
    }
    expect(
      (after.data as ChapterRevisionView[]).map((revision) => [
        revision.revisionNo,
        revision.status
      ])
    ).toEqual([
      [3, 'draft'],
      [2, 'canon'],
      [1, 'superseded']
    ])
  })

  it('validates M8 import and path-picker inputs strictly', async () => {
    const expectInvalid = async (
      channel: IpcChannel,
      payloads: readonly unknown[]
    ): Promise<void> => {
      for (const payload of payloads) {
        expect(await fixture.handlers[channel](payload)).toEqual(INVALID_INPUT)
      }
    }

    await expectInvalid(IpcChannels.appPickPath, [
      {},
      null,
      'file',
      { kind: '' },
      { kind: 'directory' },
      { kind: 42 },
      { kind: 'file', extra: true }
    ])
    await expectInvalid(IpcChannels.projectsImportFolder, [
      {},
      null,
      [],
      { sourcePath: '' },
      { sourcePath: '   ' },
      { sourcePath: 'a'.repeat(4097) },
      { sourcePath: 42 },
      { sourcePath: '/tmp/projects/rain', extra: true }
    ])
    await expectInvalid(IpcChannels.projectsPreviewManuscript, [
      {},
      null,
      'draft.md',
      { path: '' },
      { path: '   ' },
      { path: 'a'.repeat(4097) },
      { path: 42 },
      { path: '/tmp/manuscripts/draft.md', extra: true }
    ])
    await expectInvalid(IpcChannels.projectsImportManuscript, [
      {},
      null,
      [],
      { path: '' },
      { path: '   ' },
      { path: 'a'.repeat(4097) },
      { path: 42 },
      { path: '/tmp/manuscripts/draft.md', title: '题'.repeat(101) },
      { path: '/tmp/manuscripts/draft.md', genre: '类'.repeat(51) },
      { path: '/tmp/manuscripts/draft.md', title: 42 },
      { path: '/tmp/manuscripts/draft.md', genre: 42 },
      { path: '/tmp/manuscripts/draft.md', extra: true }
    ])
  })

  it('returns the picked path or null from app:pickPath', async () => {
    expect(await fixture.handlers[IpcChannels.appPickPath]({ kind: 'file' })).toEqual({
      ok: true,
      data: null
    })

    const seen: PickPathInput[] = []
    replaceFixture({
      pickPath: async (input) => {
        seen.push(input)
        return input.kind === 'folder' ? 'C:/writings/novel' : 'C:/writings/draft.md'
      }
    })
    expect(await fixture.handlers[IpcChannels.appPickPath]({ kind: 'folder' })).toEqual({
      ok: true,
      data: 'C:/writings/novel'
    })
    expect(await fixture.handlers[IpcChannels.appPickPath]({ kind: 'file' })).toEqual({
      ok: true,
      data: 'C:/writings/draft.md'
    })
    expect(seen).toEqual([{ kind: 'folder' }, { kind: 'file' }])
  })

  it('maps picker failures through the IPC error envelope', async () => {
    replaceFixture({
      pickPath: async () => {
        throw new AppError('INTERNAL', '无法打开文件选择器')
      }
    })
    expect(await fixture.handlers[IpcChannels.appPickPath]({ kind: 'file' })).toEqual({
      ok: false,
      error: { code: 'INTERNAL', message: '无法打开文件选择器' }
    })

    replaceFixture({
      pickPath: async () => {
        throw new Error('dialog exploded sk-secret')
      }
    })
    const result = await fixture.handlers[IpcChannels.appPickPath]({ kind: 'file' })
    expect(result).toEqual(INTERNAL)
    expect(JSON.stringify(result)).not.toContain('dialog exploded')
    expect(JSON.stringify(result)).not.toContain('sk-secret')
  })

  it('previews a manuscript file through projects:previewManuscript', async () => {
    const body = '雨夜，林昼听见影说话。'
    const manuscriptPath = join(fixture.dir, '雨夜手稿.md')
    writeFileSync(manuscriptPath, `# 第一章 雨夜\n${body}\n`, 'utf8')
    const wordCount = countCharacters(body)

    fixture.registry.activeProject = null
    const result = await fixture.handlers[IpcChannels.projectsPreviewManuscript]({
      path: `  ${manuscriptPath}  `
    })
    expect(result).toEqual({
      ok: true,
      data: {
        suggestedTitle: '雨夜手稿',
        chapters: [{ title: '第一章 雨夜', wordCount }],
        totalWords: wordCount,
        sourceKind: 'file'
      }
    })

    expect(
      await fixture.handlers[IpcChannels.projectsPreviewManuscript]({
        path: join(fixture.dir, 'missing.md')
      })
    ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: '手稿路径不存在' } })
  })

  it('imports a project folder through projects:importFolder', async () => {
    fixture.registry.activeProject = null
    const result = await fixture.handlers[IpcChannels.projectsImportFolder]({
      sourcePath: '  C:/sources/rain  '
    })
    expect(result.ok).toBe(true)
    if (!result.ok) {
      throw new Error(`expected folder import to succeed: ${JSON.stringify(result.error)}`)
    }
    expect(result.data).toEqual(
      makeSummary({
        id: 'imported-1',
        name: '导入项目1',
        folderPath: 'C:/workspace/imported-1'
      })
    )
    expect(fixture.registry.calls.importFolder).toBe(1)
    expect(fixture.registry.importedFolders).toEqual(['C:/sources/rain'])

    vi.spyOn(fixture.registry, 'importFolder').mockImplementation(() => {
      throw new AppError('NOT_FOUND', '项目文件夹不存在')
    })
    expect(
      await fixture.handlers[IpcChannels.projectsImportFolder]({
        sourcePath: 'C:/sources/missing'
      })
    ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: '项目文件夹不存在' } })
  })

  it('wires projects:importManuscript to the import service with validated input', async () => {
    const summary = makeSummary({ id: 'p-imported', name: '雨夜手稿', genre: '悬疑' })
    const importSpy = vi
      .spyOn(ManuscriptImportService.prototype, 'importManuscript')
      .mockReturnValue(summary)

    fixture.registry.activeProject = null
    expect(
      await fixture.handlers[IpcChannels.projectsImportManuscript]({
        path: '  C:/manuscripts/draft.md  ',
        title: '雨夜手稿',
        genre: '悬疑'
      })
    ).toEqual({ ok: true, data: summary })
    expect(importSpy).toHaveBeenLastCalledWith({
      path: 'C:/manuscripts/draft.md',
      title: '雨夜手稿',
      genre: '悬疑'
    })

    expect(
      await fixture.handlers[IpcChannels.projectsImportManuscript]({
        path: '/tmp/manuscripts/minimal.md'
      })
    ).toEqual({ ok: true, data: summary })
    expect(importSpy).toHaveBeenLastCalledWith({ path: '/tmp/manuscripts/minimal.md' })

    expect(
      await fixture.handlers[IpcChannels.projectsImportManuscript]({
        path: '/tmp/manuscripts/null-genre.md',
        genre: null
      })
    ).toEqual({ ok: true, data: summary })
    expect(importSpy).toHaveBeenLastCalledWith({
      path: '/tmp/manuscripts/null-genre.md',
      genre: null
    })
    expect(importSpy).toHaveBeenCalledTimes(3)
  })

  it('maps manuscript import errors from the service through IPC', async () => {
    const importSpy = vi
      .spyOn(ManuscriptImportService.prototype, 'importManuscript')
      .mockImplementation(() => {
        throw new AppError('NOT_FOUND', '手稿路径不存在')
      })
    expect(
      await fixture.handlers[IpcChannels.projectsImportManuscript]({
        path: '/tmp/manuscripts/missing.md'
      })
    ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: '手稿路径不存在' } })

    importSpy.mockImplementation(() => {
      throw new AppError('INVALID_INPUT', '手稿内容为空')
    })
    expect(
      await fixture.handlers[IpcChannels.projectsImportManuscript]({
        path: '/tmp/manuscripts/empty.md'
      })
    ).toEqual({ ok: false, error: { code: 'INVALID_INPUT', message: '手稿内容为空' } })

    importSpy.mockImplementation(() => {
      throw new Error('service exploded sk-secret')
    })
    const result = await fixture.handlers[IpcChannels.projectsImportManuscript]({
      path: '/tmp/manuscripts/boom.md'
    })
    expect(result).toEqual(INTERNAL)
    expect(JSON.stringify(result)).not.toContain('service exploded')
    expect(JSON.stringify(result)).not.toContain('sk-secret')
  })

  it('returns archive paths from app:pickPath for the archive kind', async () => {
    replaceFixture({
      pickPath: async (input) =>
        input.kind === 'archive'
          ? 'C:/archives/星海.zip'
          : input.kind === 'file'
            ? 'C:/docs/a.md'
            : null
    })
    expect(await fixture.handlers[IpcChannels.appPickPath]({ kind: 'archive' })).toEqual({
      ok: true,
      data: 'C:/archives/星海.zip'
    })
    expect(await fixture.handlers[IpcChannels.appPickPath]({ kind: 'file' })).toEqual({
      ok: true,
      data: 'C:/docs/a.md'
    })
  })

  it('exports the active project archive through projects:exportArchive', async () => {
    const result = await fixture.handlers[IpcChannels.projectsExportArchive]({
      destinationDir: '  C:/exports  '
    })
    expect(result).toEqual({
      ok: true,
      data: { path: `C:/exports/${fixture.project.id}.zip`, sizeBytes: 2048 }
    })
    expect(fixture.registry.calls.exportArchive).toBe(1)
    expect(fixture.registry.exportedArchives).toEqual([
      { projectId: fixture.project.id, destinationDir: 'C:/exports' }
    ])

    fixture.registry.activeProject = null
    expect(
      await fixture.handlers[IpcChannels.projectsExportArchive]({
        destinationDir: 'C:/exports'
      })
    ).toEqual(NO_ACTIVE_PROJECT)

    for (const payload of [
      undefined,
      {},
      { destinationDir: '' },
      { destinationDir: '   ' },
      { destinationDir: 'a'.repeat(4097) },
      { destinationDir: 42 },
      { destinationDir: 'C:/exports', extra: true }
    ]) {
      expect(await fixture.handlers[IpcChannels.projectsExportArchive](payload)).toEqual(
        INVALID_INPUT
      )
    }
  })

  it('maps archive export errors through the IPC envelope', async () => {
    vi.spyOn(fixture.registry, 'exportArchive').mockImplementation(() => {
      throw new AppError('NOT_FOUND', '导出目录不存在')
    })
    expect(
      await fixture.handlers[IpcChannels.projectsExportArchive]({ destinationDir: 'C:/nope' })
    ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: '导出目录不存在' } })

    vi.spyOn(fixture.registry, 'exportArchive').mockImplementation(() => {
      throw new Error('boom sk-secret')
    })
    const result = await fixture.handlers[IpcChannels.projectsExportArchive]({
      destinationDir: 'C:/nope'
    })
    expect(result).toEqual(INTERNAL)
    expect(JSON.stringify(result)).not.toContain('sk-secret')
  })

  it('imports a project archive through projects:importArchive without requiring an active project', async () => {
    fixture.registry.activeProject = null
    const result = await fixture.handlers[IpcChannels.projectsImportArchive]({
      path: '  C:/archives/星海.zip  '
    })
    expect(result).toEqual({
      ok: true,
      data: makeSummary({
        id: 'imported-archive-1',
        name: '导入压缩包1',
        folderPath: 'C:/workspace/imported-archive-1'
      })
    })
    expect(fixture.registry.importedArchives).toEqual(['C:/archives/星海.zip'])

    vi.spyOn(fixture.registry, 'importArchive').mockImplementation(() => {
      throw new AppError('NOT_FOUND', '项目压缩包不存在')
    })
    expect(
      await fixture.handlers[IpcChannels.projectsImportArchive]({ path: 'C:/archives/none.zip' })
    ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: '项目压缩包不存在' } })

    for (const payload of [
      undefined,
      {},
      { path: '' },
      { path: '   ' },
      { path: 'a'.repeat(4097) },
      { path: 'C:/a.zip', extra: true }
    ]) {
      expect(await fixture.handlers[IpcChannels.projectsImportArchive](payload)).toEqual(
        INVALID_INPUT
      )
    }
  })

  it('lists backups, creates manual backups, and updates retention for the active project', async () => {
    const backup = makeBackupView({ projectId: fixture.project.id })
    fixture.registry.backupViews.set(
      fixture.project.id,
      makeBackupListView({ backups: [backup], retention: 5 })
    )

    expect(await fixture.handlers[IpcChannels.backupsList](undefined)).toEqual({
      ok: true,
      data: { backups: [backup], retention: 5 }
    })
    expect(fixture.registry.calls.getBackupListView).toBe(1)

    expect(await fixture.handlers[IpcChannels.backupsCreate](undefined)).toEqual({
      ok: true,
      data: { backups: [backup], retention: 5 }
    })
    expect(fixture.registry.backupRequests).toEqual([
      { projectId: fixture.project.id, reason: 'manual' }
    ])

    expect(await fixture.handlers[IpcChannels.backupsSetRetention]({ retention: 3 })).toEqual({
      ok: true,
      data: { backups: [backup], retention: 3 }
    })
    expect(fixture.registry.calls.setBackupRetention).toBe(1)
    expect(fixture.registry.retention).toBe(3)

    for (const payload of [
      undefined,
      {},
      { retention: 0 },
      { retention: 51 },
      { retention: 2.5 },
      { retention: '3' },
      { retention: 3, extra: true }
    ]) {
      expect(await fixture.handlers[IpcChannels.backupsSetRetention](payload)).toEqual(
        INVALID_INPUT
      )
    }
  })

  it('restores a backup of the active project and refreshes the cached project runtime', async () => {
    const backup = makeBackupView({ projectId: fixture.project.id })
    fixture.registry.backupViews.set(
      fixture.project.id,
      makeBackupListView({ backups: [backup] })
    )

    // Build and cache the runtime against the original database.
    expect(await fixture.handlers[IpcChannels.blueprintGet](undefined)).toEqual({
      ok: true,
      data: null
    })

    // Seed a blueprint in the second database, then make restore swap the active db to it.
    const replacementDb = fixture.projectDbs[1]
    if (replacementDb === undefined) throw new Error('expected second project db')
    new BlueprintRepository(replacementDb).saveDraft(CHAPTER_BLUEPRINT)
    vi.spyOn(fixture.registry, 'restoreBackup').mockImplementation((backupId) => {
      fixture.registry.restoredBackupIds.push(backupId)
      fixture.registry.activeProject = { summary: fixture.project, db: replacementDb }
      return fixture.project
    })

    expect(await fixture.handlers[IpcChannels.backupsRestore]({ backupId: backup.id })).toEqual({
      ok: true,
      data: fixture.project
    })
    expect(fixture.registry.restoredBackupIds).toEqual([backup.id])

    const blueprint = await fixture.handlers[IpcChannels.blueprintGet](undefined)
    expect(blueprint.ok).toBe(true)
    if (!blueprint.ok) throw new Error('expected blueprint view')
    expect(blueprint.data).not.toBeNull()
  })

  it('scopes backup restore and delete to the active project', async () => {
    const own = makeBackupView({
      id: 'backup-1',
      projectId: fixture.project.id,
      path: 'C:/workspace/p1/backups/manual-1.db',
      fileName: 'manual-1.db'
    })
    fixture.registry.backupViews.set(
      fixture.project.id,
      makeBackupListView({ backups: [own] })
    )

    expect(
      await fixture.handlers[IpcChannels.backupsRestore]({ backupId: 'foreign-backup' })
    ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: '备份不存在' } })
    expect(fixture.registry.restoredBackupIds).toEqual([])

    expect(
      await fixture.handlers[IpcChannels.backupsDelete]({ backupId: 'foreign-backup' })
    ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: '备份不存在' } })
    expect(fixture.registry.deletedBackupIds).toEqual([])

    expect(await fixture.handlers[IpcChannels.backupsDelete]({ backupId: own.id })).toEqual({
      ok: true,
      data: { backups: [], retention: 5 }
    })
    expect(fixture.registry.deletedBackupIds).toEqual([own.id])

    for (const payload of [
      undefined,
      {},
      { backupId: '' },
      { backupId: 42 },
      { backupId: 'backup-1', extra: true }
    ]) {
      expect(await fixture.handlers[IpcChannels.backupsRestore](payload)).toEqual(INVALID_INPUT)
      expect(await fixture.handlers[IpcChannels.backupsDelete](payload)).toEqual(INVALID_INPUT)
    }
  })

  it('pins and unpins backups of the active project through the IPC envelope', async () => {
    const own = makeBackupView({ id: 'backup-1', projectId: fixture.project.id })
    fixture.registry.backupViews.set(
      fixture.project.id,
      makeBackupListView({ backups: [own], retention: 5 })
    )

    expect(
      await fixture.handlers[IpcChannels.backupsSetPinned]({ backupId: own.id, pinned: true })
    ).toEqual({
      ok: true,
      data: { backups: [{ ...own, pinned: true }], retention: 5 }
    })
    expect(fixture.registry.pinnedRequests).toEqual([{ backupId: own.id, pinned: true }])

    expect(
      await fixture.handlers[IpcChannels.backupsSetPinned]({ backupId: own.id, pinned: false })
    ).toEqual({
      ok: true,
      data: { backups: [{ ...own, pinned: false }], retention: 5 }
    })
    expect(fixture.registry.pinnedRequests).toEqual([
      { backupId: own.id, pinned: true },
      { backupId: own.id, pinned: false }
    ])

    expect(
      await fixture.handlers[IpcChannels.backupsSetPinned]({ backupId: 'foreign-backup', pinned: true })
    ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: '备份不存在' } })
    expect(fixture.registry.pinnedRequests).toHaveLength(2)

    for (const payload of [
      undefined,
      {},
      { backupId: 'backup-1' },
      { backupId: '', pinned: true },
      { backupId: 42, pinned: true },
      { backupId: 'backup-1', pinned: 'yes' },
      { backupId: 'backup-1', pinned: true, extra: true }
    ]) {
      expect(await fixture.handlers[IpcChannels.backupsSetPinned](payload)).toEqual(INVALID_INPUT)
    }
    expect(fixture.registry.pinnedRequests).toHaveLength(2)
  })

  it('exposes and updates the automatic backup settings through the IPC envelope', async () => {
    expect(await fixture.handlers[IpcChannels.backupsGetAutoBackup](undefined)).toEqual({
      ok: true,
      data: { autoBackup: true, dailyIntervalDays: 1 }
    })
    expect(
      await fixture.handlers[IpcChannels.backupsSetAutoBackup]({
        autoBackup: false,
        dailyIntervalDays: 3
      })
    ).toEqual({
      ok: true,
      data: { autoBackup: false, dailyIntervalDays: 3 }
    })
    expect(fixture.registry.autoBackup).toBe(false)
    expect(fixture.registry.dailyIntervalDays).toBe(3)
    expect(await fixture.handlers[IpcChannels.backupsGetAutoBackup](undefined)).toEqual({
      ok: true,
      data: { autoBackup: false, dailyIntervalDays: 3 }
    })
    expect(
      await fixture.handlers[IpcChannels.backupsSetAutoBackup]({
        autoBackup: true,
        dailyIntervalDays: 1
      })
    ).toEqual({
      ok: true,
      data: { autoBackup: true, dailyIntervalDays: 1 }
    })

    for (const payload of [
      undefined,
      {},
      { autoBackup: 'no', dailyIntervalDays: 1 },
      { autoBackup: 0, dailyIntervalDays: 1 },
      { autoBackup: null, dailyIntervalDays: 1 },
      { autoBackup: false },
      { autoBackup: false, dailyIntervalDays: 0 },
      { autoBackup: false, dailyIntervalDays: 31 },
      { autoBackup: false, dailyIntervalDays: 1.5 },
      { autoBackup: false, dailyIntervalDays: '3' },
      { autoBackup: false, dailyIntervalDays: null },
      { autoBackup: false, dailyIntervalDays: 2, extra: true },
      null
    ]) {
      expect(await fixture.handlers[IpcChannels.backupsSetAutoBackup](payload)).toEqual(
        INVALID_INPUT
      )
    }
    expect(await fixture.handlers[IpcChannels.backupsGetAutoBackup]({ extra: true })).toEqual(
      INVALID_INPUT
    )

    fixture.registry.activeProject = null
    expect(await fixture.handlers[IpcChannels.backupsGetAutoBackup](undefined)).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(
      await fixture.handlers[IpcChannels.backupsSetAutoBackup]({
        autoBackup: false,
        dailyIntervalDays: 2
      })
    ).toEqual(NO_ACTIVE_PROJECT)
    expect(fixture.registry.autoBackup).toBe(true)
    expect(fixture.registry.dailyIntervalDays).toBe(1)
  })

  it('lists restore audit rows for the active project through the IPC envelope', async () => {
    const audit = {
      id: 'audit-1',
      projectId: fixture.project.id,
      backupId: 'backup-1',
      backupReason: 'manual' as const,
      backupFileName: 'manual-2026-01-02.db',
      backupCreatedAt: '2026-01-02T12:00:00.000Z',
      preRestoreBackupId: 'backup-2',
      restoredAt: '2026-01-03T12:00:00.000Z'
    }
    fixture.registry.restoreAudits.set(fixture.project.id, [audit])
    fixture.registry.restoreAudits.set(fixture.secondProject.id, [
      { ...audit, id: 'audit-other', projectId: fixture.secondProject.id }
    ])

    expect(await fixture.handlers[IpcChannels.backupsListRestoreAudit](undefined)).toEqual({
      ok: true,
      data: [audit]
    })
    expect(fixture.registry.calls.listRestoreAudit).toBe(1)
    expect(await fixture.handlers[IpcChannels.backupsListRestoreAudit]({ extra: true })).toEqual(
      INVALID_INPUT
    )
    expect(fixture.registry.calls.listRestoreAudit).toBe(1)

    fixture.registry.activeProject = null
    expect(await fixture.handlers[IpcChannels.backupsListRestoreAudit](undefined)).toEqual(
      NO_ACTIVE_PROJECT
    )
  })

  it('requires an active project for backup list, create, restore, delete, and retention', async () => {
    fixture.registry.activeProject = null
    expect(await fixture.handlers[IpcChannels.backupsList](undefined)).toEqual(NO_ACTIVE_PROJECT)
    expect(await fixture.handlers[IpcChannels.backupsCreate](undefined)).toEqual(NO_ACTIVE_PROJECT)
    expect(
      await fixture.handlers[IpcChannels.backupsRestore]({ backupId: 'backup-1' })
    ).toEqual(NO_ACTIVE_PROJECT)
    expect(await fixture.handlers[IpcChannels.backupsDelete]({ backupId: 'backup-1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.backupsSetRetention]({ retention: 3 })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(
      await fixture.handlers[IpcChannels.backupsSetPinned]({ backupId: 'backup-1', pinned: true })
    ).toEqual(NO_ACTIVE_PROJECT)
  })

  it('maps backup operation errors through the IPC envelope', async () => {
    vi.spyOn(fixture.registry, 'backup').mockImplementation(() => {
      throw new AppError('INTERNAL', '备份项目数据库失败：磁盘已满')
    })
    expect(await fixture.handlers[IpcChannels.backupsCreate](undefined)).toEqual({
      ok: false,
      error: { code: 'INTERNAL', message: '备份项目数据库失败：磁盘已满' }
    })

    vi.spyOn(fixture.registry, 'setBackupRetention').mockImplementation(() => {
      throw new AppError('INVALID_INPUT', '备份保留数量必须是 1 到 50 之间的整数')
    })
    expect(await fixture.handlers[IpcChannels.backupsSetRetention]({ retention: 3 })).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '备份保留数量必须是 1 到 50 之间的整数' }
    })
  })

  describe('M11 provider lifecycle, pricing, and budget channels', () => {
    const providerA: AiSettingsInput['provider'] = {
      id: 'pa',
      name: '服务商 A',
      protocol: 'openai_compatible',
      baseUrl: 'https://a.example.com/v1',
      apiKey: RAW_KEY,
      defaultModel: 'model-a'
    }
    const providerB: AiSettingsInput['provider'] = {
      id: 'pb',
      name: '服务商 B',
      protocol: 'anthropic',
      baseUrl: 'https://b.example.com',
      apiKey: 'sk-second-secret-9999',
      defaultModel: 'model-b'
    }
    const INTAKE_AI = {
      premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
      anchors: [
        {
          title: '雨夜初遇',
          description: '少年第一次听见影子说话',
          type: 'event',
          hardness: 'must'
        }
      ],
      gaps: ['影子的真实身份'],
      directions: [
        {
          id: 'd1',
          title: '光与影的平衡',
          tone: '温暖而神秘',
          summary: '少年学会与影子共存。'
        }
      ]
    }

    it('deletes, defaults, and toggles providers through IPC without leaking keys', async () => {
      expect(
        await fixture.handlers[IpcChannels.aiSaveSettings]({ provider: providerA })
      ).toMatchObject({ ok: true, data: { defaultProviderId: 'pa' } })
      expect(
        await fixture.handlers[IpcChannels.aiSaveSettings]({
          provider: providerB,
          defaultProviderId: 'pa'
        })
      ).toMatchObject({ ok: true, data: { defaultProviderId: 'pa' } })

      const switchDefault = await fixture.handlers[IpcChannels.aiSetDefaultProvider]({
        providerId: 'pb'
      })
      expect(switchDefault).toMatchObject({ ok: true, data: { defaultProviderId: 'pb' } })
      expect(JSON.stringify(switchDefault)).not.toContain(RAW_KEY)

      const disabled = await fixture.handlers[IpcChannels.aiSetProviderEnabled]({
        providerId: 'pa',
        enabled: false
      })
      if (!disabled.ok) throw new Error('expected disable to succeed')
      const disabledView = disabled.data as AiSettingsView
      expect(disabledView.providers.find((p) => p.id === 'pa')).toMatchObject({ enabled: false })

      expect(
        await fixture.handlers[IpcChannels.aiSetDefaultProvider]({ providerId: 'pa' })
      ).toEqual({
        ok: false,
        error: { code: 'INVALID_INPUT', message: '已停用的服务商不能设为默认' }
      })
      expect(
        await fixture.handlers[IpcChannels.aiSetProviderEnabled]({
          providerId: 'pb',
          enabled: false
        })
      ).toEqual({
        ok: false,
        error: { code: 'INVALID_INPUT', message: '默认服务商不能停用，请先将其他服务商设为默认' }
      })

      const enabled = await fixture.handlers[IpcChannels.aiSetProviderEnabled]({
        providerId: 'pa',
        enabled: true
      })
      expect(enabled.ok).toBe(true)

      const deleted = await fixture.handlers[IpcChannels.aiDeleteProvider]({ providerId: 'pb' })
      if (!deleted.ok) throw new Error('expected delete to succeed')
      const deletedView = deleted.data as AiSettingsView
      expect(deletedView.defaultProviderId).toBe('pa')
      expect(deletedView.providers.map((p) => p.id)).toEqual(['pa'])
      expect(JSON.stringify(deleted)).not.toContain('sk-second-secret')

      expect(await fixture.handlers[IpcChannels.aiDeleteProvider]({ providerId: 'pb' })).toEqual({
        ok: false,
        error: { code: 'NOT_FOUND', message: 'AI 服务商不存在' }
      })
      expect(await fixture.handlers[IpcChannels.aiDeleteProvider]({ providerId: '' })).toEqual(
        INVALID_INPUT
      )
      expect(
        await fixture.handlers[IpcChannels.aiSetDefaultProvider]({ providerId: '' })
      ).toEqual(INVALID_INPUT)
      expect(
        await fixture.handlers[IpcChannels.aiSetProviderEnabled]({ providerId: 'pa' })
      ).toEqual(INVALID_INPUT)
      expect(
        await fixture.handlers[IpcChannels.aiSetProviderEnabled]({
          providerId: 'pa',
          enabled: 'yes'
        })
      ).toEqual(INVALID_INPUT)
    })

    it('saves, lists, and deletes model prices through IPC', async () => {
      expect(await fixture.handlers[IpcChannels.costGetPricing](undefined)).toEqual({
        ok: true,
        data: []
      })

      const saved = await fixture.handlers[IpcChannels.costSavePrice]({
        model: '  qwen-max  ',
        inputPerMillion: 2.4,
        outputPerMillion: 9.6
      })
      expect(saved).toEqual({
        ok: true,
        data: [
          {
            model: 'qwen-max',
            inputPerMillion: 2.4,
            outputPerMillion: 9.6,
            cachedInputPerMillion: null
          }
        ]
      })

      const savedSecond = await fixture.handlers[IpcChannels.costSavePrice]({
        model: 'deepseek-chat',
        inputPerMillion: 2,
        outputPerMillion: 8,
        cachedInputPerMillion: 1
      })
      expect(savedSecond).toEqual({
        ok: true,
        data: [
          {
            model: 'deepseek-chat',
            inputPerMillion: 2,
            outputPerMillion: 8,
            cachedInputPerMillion: 1
          },
          {
            model: 'qwen-max',
            inputPerMillion: 2.4,
            outputPerMillion: 9.6,
            cachedInputPerMillion: null
          }
        ]
      })

      expect(
        await fixture.handlers[IpcChannels.costDeletePrice]({ model: ' qwen-max ' })
      ).toEqual({
        ok: true,
        data: [
          {
            model: 'deepseek-chat',
            inputPerMillion: 2,
            outputPerMillion: 8,
            cachedInputPerMillion: 1
          }
        ]
      })
      expect(
        await fixture.handlers[IpcChannels.costDeletePrice]({ model: 'missing' })
      ).toMatchObject({ ok: true })

      expect(
        await fixture.handlers[IpcChannels.costSavePrice]({
          model: '   ',
          inputPerMillion: 1,
          outputPerMillion: 1
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await fixture.handlers[IpcChannels.costSavePrice]({
          model: 'm',
          inputPerMillion: -1,
          outputPerMillion: 1
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await fixture.handlers[IpcChannels.costSavePrice]({
          model: 'm',
          inputPerMillion: 1,
          outputPerMillion: 1,
          extra: true
        })
      ).toEqual(INVALID_INPUT)
      expect(await fixture.handlers[IpcChannels.costSavePrice](undefined)).toEqual(INVALID_INPUT)
      expect(await fixture.handlers[IpcChannels.costDeletePrice]({ model: '' })).toEqual(
        INVALID_INPUT
      )
      expect(await fixture.handlers[IpcChannels.costGetPricing]({ extra: true })).toEqual(
        INVALID_INPUT
      )
    })

    it('reads and writes the global budget and requires an active project for project budgets', async () => {
      expect(await fixture.handlers[IpcChannels.budgetGetGlobal](undefined)).toEqual({
        ok: true,
        data: { monthlyLimit: null, monthlyTokenLimit: null, enforcement: 'warn' }
      })

      expect(
        await fixture.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: 100,
          monthlyTokenLimit: 5000,
          enforcement: 'block'
        })
      ).toEqual({
        ok: true,
        data: { monthlyLimit: 100, monthlyTokenLimit: 5000, enforcement: 'block' }
      })
      expect(
        await fixture.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: -1,
          monthlyTokenLimit: null,
          enforcement: 'warn'
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await fixture.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: 100,
          monthlyTokenLimit: -1,
          enforcement: 'warn'
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await fixture.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: 100,
          monthlyTokenLimit: 1.5,
          enforcement: 'warn'
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await fixture.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: 100,
          monthlyTokenLimit: 1_000_000_001,
          enforcement: 'warn'
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await fixture.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: 100,
          enforcement: 'warn'
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await fixture.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: null,
          monthlyTokenLimit: null,
          enforcement: 'ignore'
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await fixture.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: 10,
          monthlyTokenLimit: null,
          enforcement: 'warn',
          extra: true
        })
      ).toEqual(INVALID_INPUT)

      const overview = await fixture.handlers[IpcChannels.budgetGetOverview](undefined)
      expect(overview).toMatchObject({
        ok: true,
        data: {
          currency: 'CNY',
          projectSpent: 0,
          globalSpent: 0,
          projectLimitOverride: null,
          globalMonthlyLimit: 100,
          effectiveLimit: 100,
          tokensUsed: 0,
          projectTokenLimitOverride: null,
          globalMonthlyTokenLimit: 5000,
          effectiveTokenLimit: 5000,
          enforcement: 'block',
          overBudget: false,
          overTokenLimit: false,
          unpricedCalls: 0,
          byFeature: []
        }
      })
      if (!overview.ok) throw new Error('expected overview')
      expect((overview.data as { month: string }).month).toMatch(/^\d{4}-\d{2}$/)

      const saved = await fixture.handlers[IpcChannels.budgetSaveProject]({
        monthlyLimit: 50,
        monthlyTokenLimit: 2000
      })
      expect(saved).toMatchObject({
        ok: true,
        data: {
          projectLimitOverride: 50,
          projectTokenLimitOverride: 2000,
          globalMonthlyLimit: 100,
          effectiveLimit: 50,
          globalMonthlyTokenLimit: 5000,
          effectiveTokenLimit: 2000,
          overBudget: false,
          overTokenLimit: false
        }
      })
      const partial = await fixture.handlers[IpcChannels.budgetSaveProject]({
        monthlyLimit: null,
        monthlyTokenLimit: 4000
      })
      expect(partial).toMatchObject({
        ok: true,
        data: {
          projectLimitOverride: null,
          projectTokenLimitOverride: 4000,
          effectiveLimit: 100,
          effectiveTokenLimit: 4000
        }
      })
      const cleared = await fixture.handlers[IpcChannels.budgetSaveProject]({
        monthlyLimit: null,
        monthlyTokenLimit: null
      })
      expect(cleared).toMatchObject({
        ok: true,
        data: {
          projectLimitOverride: null,
          projectTokenLimitOverride: null,
          effectiveLimit: 100,
          effectiveTokenLimit: 5000
        }
      })
      expect(
        await fixture.handlers[IpcChannels.budgetSaveProject]({
          monthlyLimit: -5,
          monthlyTokenLimit: null
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await fixture.handlers[IpcChannels.budgetSaveProject]({
          monthlyLimit: 50,
          monthlyTokenLimit: 2.5
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await fixture.handlers[IpcChannels.budgetSaveProject]({ monthlyLimit: 50 })
      ).toEqual(INVALID_INPUT)
      expect(await fixture.handlers[IpcChannels.budgetSaveProject]({ extra: true })).toEqual(
        INVALID_INPUT
      )

      fixture.registry.activeProject = null
      expect(await fixture.handlers[IpcChannels.budgetGetOverview](undefined)).toEqual(
        NO_ACTIVE_PROJECT
      )
      expect(
        await fixture.handlers[IpcChannels.budgetSaveProject]({
          monthlyLimit: 10,
          monthlyTokenLimit: null
        })
      ).toEqual(NO_ACTIVE_PROJECT)
    })

    it('aggregates priced and unpriced usage in the budget overview', async () => {
      await fixture.handlers[IpcChannels.costSavePrice]({
        model: 'deepseek-chat',
        inputPerMillion: 2,
        outputPerMillion: 8,
        cachedInputPerMillion: 1
      })
      await fixture.handlers[IpcChannels.budgetSetGlobal]({
        monthlyLimit: 5,
        monthlyTokenLimit: null,
        enforcement: 'block'
      })
      fixture.usage.record({
        projectId: fixture.project.id,
        feature: 'generation',
        model: 'deepseek-chat',
        inputTokens: 1_000_000,
        outputTokens: 500_000,
        cachedTokens: 200_000
      })
      fixture.usage.record({
        projectId: fixture.project.id,
        feature: 'review_l1',
        model: 'unknown-model',
        inputTokens: 1000,
        outputTokens: 500
      })

      const result = await fixture.handlers[IpcChannels.budgetGetOverview](undefined)
      expect(result).toMatchObject({
        ok: true,
        data: {
          projectSpent: 5.8,
          globalSpent: 5.8,
          effectiveLimit: 5,
          tokensUsed: 1_501_500,
          effectiveTokenLimit: null,
          overBudget: true,
          overTokenLimit: false,
          unpricedCalls: 1,
          byFeature: [
            {
              feature: 'generation',
              inputTokens: 1_000_000,
              outputTokens: 500_000,
              cachedTokens: 200_000,
              costEstimate: 5.8
            },
            {
              feature: 'review_l1',
              inputTokens: 1000,
              outputTokens: 500,
              cachedTokens: 0,
              costEstimate: 0
            }
          ]
        }
      })
    })

    it('blocks AI jobs with BUDGET_EXCEEDED before calling the provider in block mode', async () => {
      const provider = new FakeAiProvider()
      replaceFixture({ aiSettings: new StubAiSettings(provider) })
      await fixture.handlers[IpcChannels.budgetSetGlobal]({
        monthlyLimit: 0,
        monthlyTokenLimit: null,
        enforcement: 'block'
      })

      const started = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '雨夜' })
      if (!started.ok) throw new Error('expected intake job to start')
      const job = started.data as JobRecord
      const failed = await waitForJob(fixture.jobRepo, job.id, 'error')
      expect(failed.error).toBe('本月 AI 预算已用尽（已用 ¥0.00 / 预算 ¥0.00），本次调用已阻止')
      expect(provider.calls).toHaveLength(0)
      expect(fixture.usage.list(fixture.project.id)).toEqual([])
    })

    it('blocks AI jobs with the BUDGET_EXCEEDED token message before calling the provider', async () => {
      const provider = new FakeAiProvider()
      replaceFixture({ aiSettings: new StubAiSettings(provider) })
      fixture.usage.record({
        projectId: fixture.project.id,
        feature: 'generation',
        inputTokens: 600,
        outputTokens: 400
      })
      await fixture.handlers[IpcChannels.budgetSetGlobal]({
        monthlyLimit: null,
        monthlyTokenLimit: 1000,
        enforcement: 'block'
      })

      const started = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '雨夜' })
      if (!started.ok) throw new Error('expected intake job to start')
      const job = started.data as JobRecord
      const failed = await waitForJob(fixture.jobRepo, job.id, 'error')
      expect(failed.error).toBe('本月 AI Token 已用尽（已用 1000 / 上限 1000 tokens），本次调用已阻止')
      expect(provider.calls).toHaveLength(0)
      expect(fixture.usage.list(fixture.project.id)).toHaveLength(1)

      // Warn mode allows the call through.
      await fixture.handlers[IpcChannels.budgetSetGlobal]({
        monthlyLimit: null,
        monthlyTokenLimit: 1000,
        enforcement: 'warn'
      })
      provider.enqueue({
        premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
        anchors: [
          {
            title: '雨夜初遇',
            description: '少年第一次听见影子说话',
            type: 'event',
            hardness: 'must'
          }
        ],
        gaps: ['影子的真实身份'],
        directions: [
          { id: 'd1', title: '光与影的平衡', tone: '温暖而神秘', summary: '少年学会与影子共存。' }
        ]
      } as never)
      const allowedStart = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '雨夜' })
      if (!allowedStart.ok) throw new Error('expected intake job to start')
      expect(
        (await waitForJob(fixture.jobRepo, (allowedStart.data as JobRecord).id, 'done')).status
      ).toBe('done')
      expect(provider.calls).toHaveLength(1)
    })

    it('allows AI calls over budget in warn mode and records priced usage', async () => {
      const provider = new FakeAiProvider()
      provider.enqueue(INTAKE_AI, { inputTokens: 1_000_000, outputTokens: 500_000, cachedTokens: 200_000 })
      replaceFixture({ aiSettings: new StubAiSettings(provider) })
      await fixture.handlers[IpcChannels.costSavePrice]({
        model: 'stub-model',
        inputPerMillion: 2,
        outputPerMillion: 8,
        cachedInputPerMillion: 1
      })
      await fixture.handlers[IpcChannels.budgetSetGlobal]({
        monthlyLimit: 1,
        monthlyTokenLimit: null,
        enforcement: 'warn'
      })

      const started = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '雨夜' })
      if (!started.ok) throw new Error('expected intake job to start')
      const done = await waitForJob(fixture.jobRepo, (started.data as JobRecord).id, 'done')
      expect(done.status).toBe('done')
      expect(provider.calls).toHaveLength(1)

      const overview = await fixture.handlers[IpcChannels.budgetGetOverview](undefined)
      expect(overview).toMatchObject({
        ok: true,
        data: { projectSpent: 5.8, enforcement: 'warn', overBudget: true, unpricedCalls: 0 }
      })
    })

    it('lets a project override lift a blocked budget', async () => {
      const provider = new FakeAiProvider()
      provider.enqueue(INTAKE_AI)
      replaceFixture({ aiSettings: new StubAiSettings(provider) })
      await fixture.handlers[IpcChannels.budgetSetGlobal]({
        monthlyLimit: 0,
        monthlyTokenLimit: null,
        enforcement: 'block'
      })
      const saved = await fixture.handlers[IpcChannels.budgetSaveProject]({
        monthlyLimit: 100,
        monthlyTokenLimit: null
      })
      expect(saved).toMatchObject({
        ok: true,
        data: { effectiveLimit: 100, overBudget: false }
      })

      const started = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '雨夜' })
      if (!started.ok) throw new Error('expected intake job to start')
      const done = await waitForJob(fixture.jobRepo, (started.data as JobRecord).id, 'done')
      expect(done.status).toBe('done')
      expect(provider.calls).toHaveLength(1)
    })
  })

  describe('M12 feature model routing channels', () => {
    const INTAKE_AI = {
      premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
      anchors: [
        {
          title: '雨夜初遇',
          description: '少年第一次听见影子说话',
          type: 'event',
          hardness: 'must'
        }
      ],
      gaps: ['影子的真实身份'],
      directions: [
        {
          id: 'd1',
          title: '光与影的平衡',
          tone: '温暖而神秘',
          summary: '少年学会与影子共存。'
        }
      ]
    }
    const providerA = {
      id: 'pa',
      name: '路由服务',
      protocol: 'openai_compatible' as const,
      baseUrl: 'https://a.example.com/v1',
      apiKey: RAW_KEY,
      defaultModel: 'default-model'
    }

    it('lists, sets, clears, and validates per-feature model overrides through IPC', async () => {
      const initial = await fixture.handlers[IpcChannels.aiGetFeatureModels](undefined)
      expect(initial).toEqual({
        ok: true,
        data: AI_ROUTING_FEATURES.map((feature) => ({ feature, model: null }))
      })

      expect(
        await fixture.handlers[IpcChannels.aiSetFeatureModel]({
          feature: 'blueprint',
          model: '  bp-model  '
        })
      ).toEqual({
        ok: true,
        data: AI_ROUTING_FEATURES.map((feature) => ({
          feature,
          model: feature === 'blueprint' ? 'bp-model' : null
        }))
      })

      expect(
        await fixture.handlers[IpcChannels.aiSetFeatureModel]({
          feature: 'generation',
          model: 'gen-model'
        })
      ).toMatchObject({ ok: true })
      const expectedWith = (
        overrides: Partial<Record<(typeof AI_ROUTING_FEATURES)[number], string>>
      ): Array<{ feature: string; model: string | null }> =>
        AI_ROUTING_FEATURES.map((feature) => ({
          feature,
          model: overrides[feature] ?? null
        }))

      const both = await fixture.handlers[IpcChannels.aiGetFeatureModels](undefined)
      expect(both).toEqual({
        ok: true,
        data: expectedWith({ blueprint: 'bp-model', generation: 'gen-model' })
      })

      expect(
        await fixture.handlers[IpcChannels.aiSetFeatureModel]({
          feature: 'blueprint',
          model: null
        })
      ).toEqual({
        ok: true,
        data: expectedWith({ generation: 'gen-model' })
      })

      const invalidInputs: unknown[] = [
        { feature: 'plan', model: 'm' },
        { feature: 'unknown', model: null },
        { feature: 'blueprint', model: '   ' },
        { feature: 'blueprint', model: 'x'.repeat(101) },
        { feature: 'blueprint' },
        { model: 'm' },
        { feature: 'blueprint', model: 'm', extra: true },
        null,
        undefined
      ]
      for (const input of invalidInputs) {
        expect(await fixture.handlers[IpcChannels.aiSetFeatureModel](input)).toEqual(
          INVALID_INPUT
        )
      }
      expect(
        await fixture.handlers[IpcChannels.aiGetFeatureModels]({ extra: true })
      ).toEqual(INVALID_INPUT)
      expect(
        await fixture.handlers[IpcChannels.aiGetFeatureModels](undefined)
      ).toEqual({
        ok: true,
        data: expectedWith({ generation: 'gen-model' })
      })
    })

    it('routes AI jobs to the override model, falls back after clearing, and keeps budget blocking', async () => {
      const provider = new FakeAiProvider()
      replaceFixture({ providerFactory: () => provider })
      expect(
        await fixture.handlers[IpcChannels.aiSaveSettings]({ provider: providerA })
      ).toMatchObject({ ok: true, data: { defaultProviderId: 'pa' } })
      expect(
        await fixture.handlers[IpcChannels.aiSetFeatureModel]({
          feature: 'blueprint',
          model: 'bp-model'
        })
      ).toMatchObject({ ok: true })

      provider.enqueue(INTAKE_AI, { inputTokens: 10, outputTokens: 5 })
      const firstStart = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '雨夜' })
      if (!firstStart.ok) throw new Error('expected intake job to start')
      await waitForJob(fixture.jobRepo, (firstStart.data as JobRecord).id, 'done')
      expect(provider.calls).toHaveLength(1)
      expect(provider.calls[0]?.model).toBe('bp-model')
      expect(fixture.usage.list(fixture.project.id)).toContainEqual(
        expect.objectContaining({ feature: 'blueprint', model: 'bp-model', providerId: 'pa' })
      )

      await fixture.handlers[IpcChannels.aiSetFeatureModel]({
        feature: 'blueprint',
        model: null
      })
      provider.enqueue(INTAKE_AI, { inputTokens: 10, outputTokens: 5 })
      const secondStart = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '雨夜续' })
      if (!secondStart.ok) throw new Error('expected intake job to start')
      await waitForJob(fixture.jobRepo, (secondStart.data as JobRecord).id, 'done')
      expect(provider.calls).toHaveLength(2)
      expect(provider.calls[1]?.model).toBe('default-model')
      expect(fixture.usage.list(fixture.project.id)).toContainEqual(
        expect.objectContaining({
          feature: 'blueprint',
          model: 'default-model',
          providerId: 'pa'
        })
      )

      // Budget blocking still applies to the feature-routed provider.
      await fixture.handlers[IpcChannels.aiSetFeatureModel]({
        feature: 'blueprint',
        model: 'bp-model'
      })
      await fixture.handlers[IpcChannels.budgetSetGlobal]({
        monthlyLimit: 0,
        monthlyTokenLimit: null,
        enforcement: 'block'
      })
      const blockedStart = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '雨夜' })
      if (!blockedStart.ok) throw new Error('expected intake job to start')
      const blocked = await waitForJob(
        fixture.jobRepo,
        (blockedStart.data as JobRecord).id,
        'error'
      )
      expect(blocked.error).toBe('本月 AI 预算已用尽（已用 ¥0.00 / 预算 ¥0.00），本次调用已阻止')
      expect(provider.calls).toHaveLength(2)
    })
  })

  it('exposes and updates the project provider selection through the IPC envelope', async () => {
    const providerA = {
      id: 'p1',
      name: '服务一',
      protocol: 'openai_compatible' as const,
      baseUrl: 'https://a.example.com/v1',
      apiKey: RAW_KEY,
      defaultModel: 'model-p1'
    }
    const providerB = {
      ...providerA,
      id: 'p2',
      name: '服务二',
      apiKey: 'sk-222222222222',
      defaultModel: 'model-p2'
    }

    expect(await fixture.handlers[IpcChannels.aiGetProjectProvider](undefined)).toEqual({
      ok: true,
      data: { projectProviderId: null, effectiveProviderId: null }
    })
    expect(
      await fixture.handlers[IpcChannels.aiSaveSettings]({
        provider: providerA,
        defaultProviderId: 'p1'
      })
    ).toMatchObject({ ok: true })
    expect(
      await fixture.handlers[IpcChannels.aiSaveSettings]({
        provider: providerB,
        defaultProviderId: 'p1'
      })
    ).toMatchObject({ ok: true })
    expect(await fixture.handlers[IpcChannels.aiGetProjectProvider](undefined)).toEqual({
      ok: true,
      data: { projectProviderId: null, effectiveProviderId: 'p1' }
    })

    expect(
      await fixture.handlers[IpcChannels.aiSetProjectProvider]({ providerId: '  p2  ' })
    ).toEqual({
      ok: true,
      data: { projectProviderId: 'p2', effectiveProviderId: 'p2' }
    })
    expect(await fixture.handlers[IpcChannels.aiGetProjectProvider](undefined)).toEqual({
      ok: true,
      data: { projectProviderId: 'p2', effectiveProviderId: 'p2' }
    })
    expect(
      await fixture.handlers[IpcChannels.aiSetProjectProvider]({ providerId: null })
    ).toEqual({
      ok: true,
      data: { projectProviderId: null, effectiveProviderId: 'p1' }
    })
    expect(
      await fixture.handlers[IpcChannels.aiSetProjectProvider]({ providerId: 'missing' })
    ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: 'AI 服务商不存在' } })

    for (const payload of [
      undefined,
      {},
      { providerId: '' },
      { providerId: '   ' },
      { providerId: 42 },
      { providerId: 'x'.repeat(101) },
      { providerId: null, extra: true },
      null
    ]) {
      expect(await fixture.handlers[IpcChannels.aiSetProjectProvider](payload)).toEqual(
        INVALID_INPUT
      )
    }
    expect(await fixture.handlers[IpcChannels.aiGetProjectProvider]({ extra: true })).toEqual(
      INVALID_INPUT
    )

    fixture.registry.activeProject = null
    expect(await fixture.handlers[IpcChannels.aiGetProjectProvider](undefined)).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(
      await fixture.handlers[IpcChannels.aiSetProjectProvider]({ providerId: 'p1' })
    ).toEqual(NO_ACTIVE_PROJECT)
  })

  it('persists and reads the default PDF layout preference through the IPC envelope', async () => {
    expect(await fixture.handlers[IpcChannels.exportsGetPdfLayout](undefined)).toEqual({
      ok: true,
      data: { paper: 'A4', orientation: 'portrait', bodyFontSize: 12, marginX: 64, marginY: 72 }
    })
    const saved = {
      paper: 'A5',
      orientation: 'landscape',
      bodyFontSize: 16,
      marginX: 40,
      marginY: 40
    }
    expect(await fixture.handlers[IpcChannels.exportsSetPdfLayout](saved)).toEqual({
      ok: true,
      data: saved
    })
    expect(await fixture.handlers[IpcChannels.exportsGetPdfLayout](undefined)).toEqual({
      ok: true,
      data: saved
    })

    for (const payload of [
      undefined,
      {},
      { bodyFontSize: 9, marginX: 64, marginY: 72 },
      { bodyFontSize: 19, marginX: 64, marginY: 72 },
      { bodyFontSize: 12, marginX: 39, marginY: 72 },
      { bodyFontSize: 12, marginX: 64, marginY: 121 },
      { bodyFontSize: 12.5, marginX: 64, marginY: 72 },
      { bodyFontSize: '12', marginX: 64, marginY: 72 },
      { bodyFontSize: 12, marginX: 64 },
      { bodyFontSize: 12, marginX: 64, marginY: 72, extra: true },
      { paper: 'A3', bodyFontSize: 12, marginX: 64, marginY: 72 },
      { paper: 'a4', bodyFontSize: 12, marginX: 64, marginY: 72 },
      { paper: null, bodyFontSize: 12, marginX: 64, marginY: 72 },
      { orientation: 'horizontal', bodyFontSize: 12, marginX: 64, marginY: 72 },
      { orientation: 'Landscape', bodyFontSize: 12, marginX: 64, marginY: 72 },
      { orientation: null, bodyFontSize: 12, marginX: 64, marginY: 72 },
      null
    ]) {
      expect(await fixture.handlers[IpcChannels.exportsSetPdfLayout](payload)).toEqual(
        INVALID_INPUT
      )
    }
    expect(await fixture.handlers[IpcChannels.exportsGetPdfLayout]({ extra: true })).toEqual(
      INVALID_INPUT
    )
    expect(await fixture.handlers[IpcChannels.exportsGetPdfLayout](undefined)).toEqual({
      ok: true,
      data: saved
    })

    // The preference is library-wide and needs no active project.
    fixture.registry.activeProject = null
    expect(await fixture.handlers[IpcChannels.exportsGetPdfLayout](undefined)).toEqual({
      ok: true,
      data: saved
    })
    expect(
      await fixture.handlers[IpcChannels.exportsSetPdfLayout]({
        bodyFontSize: 12,
        marginX: 64,
        marginY: 72
      })
    ).toEqual({
      ok: true,
      data: { paper: 'A4', orientation: 'portrait', bodyFontSize: 12, marginX: 64, marginY: 72 }
    })
  })

  describe('M15 project feature model override channels', () => {
    const INTAKE_AI = {
      premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
      anchors: [
        {
          title: '雨夜初遇',
          description: '少年第一次听见影子说话',
          type: 'event',
          hardness: 'must'
        }
      ],
      gaps: ['影子的真实身份'],
      directions: [
        {
          id: 'd1',
          title: '光与影的平衡',
          tone: '温暖而神秘',
          summary: '少年学会与影子共存。'
        }
      ]
    }
    const providerA = {
      id: 'pa',
      name: '项目路由服务',
      protocol: 'openai_compatible' as const,
      baseUrl: 'https://a.example.com/v1',
      apiKey: RAW_KEY,
      defaultModel: 'default-model'
    }
    const expectedRows = (
      overrides: Partial<Record<(typeof AI_ROUTING_FEATURES)[number], { globalModel?: string | null; projectModel?: string | null }>> = {}
    ): ProjectFeatureModelView[] =>
      AI_ROUTING_FEATURES.map((feature) => ({
        feature,
        globalModel: overrides[feature]?.globalModel ?? null,
        projectModel: overrides[feature]?.projectModel ?? null
      }))

    it('lists, sets, clears, validates, and gates project feature overrides', async () => {
      expect(await fixture.handlers[IpcChannels.aiGetProjectFeatureModels](undefined)).toEqual({
        ok: true,
        data: expectedRows()
      })

      await fixture.handlers[IpcChannels.aiSetFeatureModel]({
        feature: 'blueprint',
        model: 'global-bp'
      })
      expect(await fixture.handlers[IpcChannels.aiGetProjectFeatureModels](undefined)).toEqual({
        ok: true,
        data: expectedRows({ blueprint: { globalModel: 'global-bp' } })
      })

      expect(
        await fixture.handlers[IpcChannels.aiSetProjectFeatureModel]({
          feature: 'blueprint',
          model: '  project-bp  '
        })
      ).toEqual({
        ok: true,
        data: expectedRows({
          blueprint: { globalModel: 'global-bp', projectModel: 'project-bp' }
        })
      })

      expect(
        await fixture.handlers[IpcChannels.aiSetProjectFeatureModel]({
          feature: 'generation',
          model: 'project-gen'
        })
      ).toEqual({
        ok: true,
        data: expectedRows({
          blueprint: { globalModel: 'global-bp', projectModel: 'project-bp' },
          generation: { projectModel: 'project-gen' }
        })
      })

      expect(
        await fixture.handlers[IpcChannels.aiSetProjectFeatureModel]({
          feature: 'blueprint',
          model: null
        })
      ).toEqual({
        ok: true,
        data: expectedRows({
          blueprint: { globalModel: 'global-bp' },
          generation: { projectModel: 'project-gen' }
        })
      })

      for (const input of [
        { feature: 'plan', model: 'm' },
        { feature: 'blueprint', model: '   ' },
        { feature: 'blueprint', model: 'x'.repeat(101) },
        { feature: 'blueprint' },
        { feature: 'blueprint', model: 'm', extra: true },
        null
      ]) {
        expect(await fixture.handlers[IpcChannels.aiSetProjectFeatureModel](input)).toEqual(
          INVALID_INPUT
        )
      }
      expect(
        await fixture.handlers[IpcChannels.aiGetProjectFeatureModels]({ extra: true })
      ).toEqual(INVALID_INPUT)

      fixture.registry.activeProject = null
      expect(
        await fixture.handlers[IpcChannels.aiGetProjectFeatureModels](undefined)
      ).toEqual(NO_ACTIVE_PROJECT)
      expect(
        await fixture.handlers[IpcChannels.aiSetProjectFeatureModel]({
          feature: 'blueprint',
          model: 'm'
        })
      ).toEqual(NO_ACTIVE_PROJECT)
    })

    it('exposes and updates the AI retry policy through the IPC envelope', async () => {
      expect(await fixture.handlers[IpcChannels.aiGetRetryPolicy](undefined)).toEqual({
        ok: true,
        data: { maxRetries: 0 }
      })
      expect(await fixture.handlers[IpcChannels.aiSetRetryPolicy]({ maxRetries: 3 })).toEqual({
        ok: true,
        data: { maxRetries: 3 }
      })
      expect(await fixture.handlers[IpcChannels.aiGetRetryPolicy](undefined)).toEqual({
        ok: true,
        data: { maxRetries: 3 }
      })
      for (const payload of [
        undefined,
        {},
        { maxRetries: -1 },
        { maxRetries: 6 },
        { maxRetries: 1.5 },
        { maxRetries: '2' },
        { maxRetries: 2, extra: true },
        null
      ]) {
        expect(await fixture.handlers[IpcChannels.aiSetRetryPolicy](payload)).toEqual(INVALID_INPUT)
      }
      expect(await fixture.handlers[IpcChannels.aiGetRetryPolicy]({ extra: true })).toEqual(
        INVALID_INPUT
      )
      expect(await fixture.handlers[IpcChannels.aiGetRetryPolicy](undefined)).toEqual({
        ok: true,
        data: { maxRetries: 3 }
      })
    })

    it('routes AI jobs by project override first, then global override, then provider default while keeping budget blocking', async () => {
      const provider = new FakeAiProvider()
      replaceFixture({ providerFactory: () => provider })
      await fixture.handlers[IpcChannels.aiSaveSettings]({ provider: providerA })
      await fixture.handlers[IpcChannels.aiSetFeatureModel]({
        feature: 'blueprint',
        model: 'global-bp'
      })
      await fixture.handlers[IpcChannels.aiSetProjectFeatureModel]({
        feature: 'blueprint',
        model: 'project-bp'
      })

      const runIntake = async (seed: string): Promise<void> => {
        provider.enqueue(INTAKE_AI, { inputTokens: 10, outputTokens: 5 })
        const started = await fixture.handlers[IpcChannels.blueprintIntake]({ seed })
        if (!started.ok) throw new Error('expected intake job to start')
        await waitForJob(fixture.jobRepo, (started.data as JobRecord).id, 'done')
      }

      await runIntake('项目覆盖')
      expect(provider.calls.map((call) => call.model)).toEqual(['project-bp'])
      expect(fixture.usage.list(fixture.project.id)).toContainEqual(
        expect.objectContaining({ feature: 'blueprint', model: 'project-bp' })
      )

      await fixture.handlers[IpcChannels.aiSetProjectFeatureModel]({
        feature: 'blueprint',
        model: null
      })
      await runIntake('全局覆盖')
      expect(provider.calls.map((call) => call.model)).toEqual(['project-bp', 'global-bp'])
      expect(fixture.usage.list(fixture.project.id)).toContainEqual(
        expect.objectContaining({ feature: 'blueprint', model: 'global-bp' })
      )

      await fixture.handlers[IpcChannels.aiSetFeatureModel]({
        feature: 'blueprint',
        model: null
      })
      await runIntake('默认模型')
      expect(provider.calls.map((call) => call.model)).toEqual([
        'project-bp',
        'global-bp',
        'default-model'
      ])

      // Budget blocking still applies to the project-routed provider.
      await fixture.handlers[IpcChannels.aiSetProjectFeatureModel]({
        feature: 'blueprint',
        model: 'project-bp-blocked'
      })
      await fixture.handlers[IpcChannels.budgetSetGlobal]({
        monthlyLimit: 0,
        monthlyTokenLimit: null,
        enforcement: 'block'
      })
      const blockedStart = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '阻断' })
      if (!blockedStart.ok) throw new Error('expected intake job to start')
      const blocked = await waitForJob(
        fixture.jobRepo,
        (blockedStart.data as JobRecord).id,
        'error'
      )
      expect(blocked.error).toBe('本月 AI 预算已用尽（已用 ¥0.00 / 预算 ¥0.00），本次调用已阻止')
      expect(provider.calls).toHaveLength(3)
    })
  })

})