import {
  AiFeatureModelViewSchema,
  AiProviderIdInputSchema,
  SetAiFeatureModelInputSchema,
  AiSetProviderEnabledInputSchema,
  AiSettingsInputSchema,
  AiSettingsViewSchema,
  AnchorHardnessSchema,
  BackupListViewSchema,
  AppError,
  BlueprintDirectionSchema,
  BlueprintIntakeSchema,
  BlueprintViewSchema,
  BudgetOverviewViewSchema,
  ChapterAnalysisViewSchema,
  ChapterContextPreviewSchema,
  ChapterFactsViewSchema,
  ChapterListItemSchema,
  ChapterReviewViewSchema,
  ChapterRevisionViewSchema,
  ChapterViewSchema,
  ConsistencyExceptionScopeSchema,
  ConsistencyOverviewSchema,
  DeleteModelPriceInputSchema,
  DismissInboxManyInputSchema,
  ExportArchiveInputSchema,
  ExportResultViewSchema,
  ExportSnapshotInputSchema,
  PdfLayoutOptionsSchema,
  FactCorrectionRequestSchema,
  BudgetActivitySchema,
  GlobalBudgetInputSchema,
  GlobalBudgetViewSchema,
  ImpactPreviewSchema,
  ImportArchiveInputSchema,
  ImportFolderInputSchema,
  ImportManuscriptInputSchema,
  IpcChannels,
  JobRecordSchema,
  ManuscriptPreviewViewSchema,
  ModelPriceViewSchema,
  PLAN_ITEM_STATUSES,
  PLAN_LEVELS,
  PickPathInputSchema,
  ProjectArchiveViewSchema,
  ProjectCreateInputSchema,
  ProjectFeatureModelViewSchema,
  ProjectProviderViewSchema,
  SetProjectProviderInputSchema,
  ProjectSummarySchema,
  ReviewInboxViewSchema,
  SaveModelPriceInputSchema,
  SaveProjectBudgetInputSchema,
  AiRetryPolicyViewSchema,
  SetAiRetryPolicyInputSchema,
  L1ContextBudgetViewSchema,
  SetL1ContextBudgetInputSchema,
  RestoreAuditViewSchema,
  BackupAutoBackupViewSchema,
  SetBackupAutoBackupInputSchema,
  SetBackupPinnedInputSchema,
  SetBackupRetentionInputSchema,
  StoryDoctorBatchInputSchema,
  StoryDoctorRunDetailViewSchema,
  StoryDoctorRunSummaryViewSchema,
  StyleProfileInputSchema,
  StyleProfileViewSchema,
  type AiConnectionTestResult,
  type AiFeatureModelView,
  type AiRetryPolicyView,
  type L1ContextBudgetView,
  type SetL1ContextBudgetInput,
  type AiRoutingFeature,
  type AiSettingsInput,
  type AiSettingsView,
  type AppInfo,
  type BackupListView,
  type RestoreAuditView,
  type BackupReason,
  type BlueprintView,
  type BudgetOverviewView,
  type ChapterAnalysisView,
  type ChapterContextPreview,
  type ChapterFactsView,
  type ChapterListItem,
  type ChapterReviewView,
  type ChapterRevisionView,
  type ChapterView,
  type ConsistencyOverview,
  type ExportResultView,
  type GlobalBudgetView,
  type ImpactPreview,
  type IpcChannel,
  type IpcResult,
  type JobRecord,
  type ModelPriceView,
  type PickPathInput,
  type ProjectArchiveView,
  type ProjectCreateInput,
  type ProjectFeatureModelView,
  type ProjectProviderView,
  type SetProjectProviderInput,
  type ProjectSummary,
  type ReviewInboxView,
  type StoryDoctorRunDetailView,
  type StoryDoctorRunSummaryView,
  type SetAiFeatureModelInput,
  type SetAiRetryPolicyInput,
  type StyleProfileView
} from '@novel-studio/core'
import { z, ZodError } from 'zod'
import type { BudgetService } from '../ai/budget'
import { guardAiProvider } from '../ai/budgetGuard'
import { retryAiProvider } from '../ai/retry'
import type { PricingService } from '../ai/pricing'
import type { AiResolvedProvider } from '../ai/types'
import type { UsageRepository } from '../ai/usage'
import type { SqliteDatabase } from '../db/sqlite'
import { JobRunner } from '../jobs/jobRunner'
import { ChapterRepository } from '../repositories/chapterRepository'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import type { ExportRecordRepository } from '../repositories/exportRecordRepository'
import { ExportRepository } from '../repositories/exportRepository'
import { FactOverrideRepository } from '../repositories/factOverrideRepository'
import { ImpactRepository } from '../repositories/impactRepository'
import { ReviewInboxRepository } from '../repositories/reviewInboxRepository'
import { StoryDoctorRepository } from '../repositories/storyDoctorRepository'
import { StyleProfileRepository } from '../repositories/styleProfileRepository'
import { BlueprintJobService } from '../services/blueprintJobService'
import { ChapterAnalysisJobService } from '../services/chapterAnalysisJobService'
import { ChapterAnalysisService } from '../services/chapterAnalysisService'
import { ChapterContextService } from '../services/chapterContext'
import { ChapterFactsService } from '../services/chapterFactsService'
import { ChapterJobService } from '../services/chapterJobService'
import { ChapterReviewJobService } from '../services/chapterReviewJobService'
import { ChapterReviewService } from '../services/chapterReviewService'
import { ChapterService } from '../services/chapterService'
import { ExportService } from '../services/exportService'
import { ExtractionService } from '../services/extractionService'
import { ImpactRepairJobService } from '../services/impactRepairJobService'
import { ImpactService } from '../services/impactService'
import { LongReviewJobService } from '../services/longReviewJobService'
import { LongReviewService } from '../services/longReviewService'
import { ManuscriptImportService } from '../services/manuscriptImportService'
import { StoryDoctorJobService } from '../services/storyDoctorJobService'
import { StoryDoctorService } from '../services/storyDoctorService'
import type { TrueTypeFont } from '../services/truetypeFont'

/** Structural faces of the services so tests can supply fakes. */
export interface ProjectRegistryLike {
  list(): ProjectSummary[]
  create(input: ProjectCreateInput): ProjectSummary
  open(projectId: string): ProjectSummary
  close(): void
  delete(projectId: string): void
  rename(projectId: string, name: string): ProjectSummary
  importFolder(sourcePath: string): ProjectSummary
  syncProjectSummary(projectId: string): ProjectSummary
  discardNewProject(projectId: string): void
  getActive(): { summary: ProjectSummary; db: SqliteDatabase } | null
  exportArchive(projectId: string, destinationDir: string): ProjectArchiveView
  importArchive(archivePath: string): ProjectSummary
  getBackupListView(projectId: string): BackupListView
  backup(projectId: string, reason: BackupReason): string
  restoreBackup(backupId: string): ProjectSummary
  deleteBackup(backupId: string): void
  setBackupRetention(retention: number): number
  setBackupPinned(backupId: string, pinned: boolean): void
  getBackupAutoBackup(): boolean
  setBackupAutoBackup(enabled: boolean): boolean
  getBackupDailyIntervalDays(): number
  setBackupDailyIntervalDays(days: number): number
  listRestoreAudit(projectId: string): RestoreAuditView[]
}

export interface AiSettingsLike {
  getView(): Promise<AiSettingsView>
  save(input: AiSettingsInput): Promise<AiSettingsView>
  clearKey(providerId: string): Promise<AiSettingsView>
  testConnection(providerId: string): Promise<AiConnectionTestResult>
  deleteProvider(providerId: string): Promise<AiSettingsView>
  setDefaultProvider(providerId: string): Promise<AiSettingsView>
  setProviderEnabled(providerId: string, enabled: boolean): Promise<AiSettingsView>
  getFeatureModels(): Promise<AiFeatureModelView[]>
  setFeatureModel(input: SetAiFeatureModelInput): Promise<AiFeatureModelView[]>
  getProjectFeatureModels(projectDb: SqliteDatabase): Promise<ProjectFeatureModelView[]>
  setProjectFeatureModel(
    projectDb: SqliteDatabase,
    input: SetAiFeatureModelInput
  ): Promise<ProjectFeatureModelView[]>
  getProjectProvider(projectDb: SqliteDatabase): Promise<ProjectProviderView>
  setProjectProvider(
    projectDb: SqliteDatabase,
    input: SetProjectProviderInput
  ): Promise<ProjectProviderView>
  getRetryPolicy(): AiRetryPolicyView
  setRetryPolicy(input: SetAiRetryPolicyInput): AiRetryPolicyView
  getMaxRetries(): number
  getL1ContextBudget(): L1ContextBudgetView
  setL1ContextBudget(input: SetL1ContextBudgetInput): L1ContextBudgetView
  getL1ContextBudgetTokens(): number
  resolve(providerId?: string, modelOverride?: string): Promise<AiResolvedProvider>
  resolveForFeature(
    feature: AiRoutingFeature,
    projectDb?: SqliteDatabase
  ): Promise<AiResolvedProvider>
}

export interface IpcHandlerDeps {
  /** Identity returned by `app:getInfo` (main injects Electron/process values). */
  appInfo: AppInfo
  registry: ProjectRegistryLike
  aiSettings: AiSettingsLike
  usage: UsageRepository
  /** Model price tiers used to estimate CNY spend on the usage ledger. */
  pricing: PricingService
  /** Global/project monthly budget rules enforced before AI calls. */
  budget: BudgetService
  /** Library-level export ledger shared across projects. */
  exportRecords: ExportRecordRepository
  /** Native folder/file picker injected by the main process. */
  pickPath: (input: PickPathInput) => Promise<string | null>
  /** Optional PDF font loader (tests inject a synthetic font; production discovers system fonts). */
  loadPdfFont?: () => TrueTypeFont
}

export type IpcHandler = (input: unknown) => Promise<IpcResult<unknown>>
export type IpcHandlers = Record<IpcChannel, IpcHandler>

const NO_ACTIVE_PROJECT_MESSAGE = '请先打开一个项目'
const JOB_RUNNING_MESSAGE = '当前有生成任务，请先取消或等待'
const INVALID_INPUT_MESSAGE = '输入参数无效'
const INTERNAL_MESSAGE = '发生内部错误，请稍后重试'
const PROJECT_MISMATCH_MESSAGE = '项目不匹配，请重新打开项目'

// ---------------------------------------------------------------------------
// Input schemas
// ---------------------------------------------------------------------------

const VoidInput = z.undefined()
const ProjectIdInput = z.object({ projectId: z.string().min(1) }).strict()
const ProjectRenameInput = z
  .object({ projectId: z.string().min(1), name: z.string().trim().min(1) })
  .strict()
const ProviderIdInput = z.object({ providerId: z.string().min(1) }).strict()
const IntakeInput = z
  .object({ seed: z.string().trim().min(1), projectId: z.string().min(1).optional() })
  .strict()
const GenerateInput = z
  .object({
    intake: BlueprintIntakeSchema,
    direction: BlueprintDirectionSchema,
    projectId: z.string().min(1).optional()
  })
  .strict()
const AnchorIdInput = z.object({ anchorId: z.string().min(1) }).strict()
const AnchorPatchSchema = z
  .object({
    title: z.string().min(1).optional(),
    description: z.string().optional(),
    hardness: AnchorHardnessSchema.optional(),
    targetChapterStart: z.number().int().positive().nullable().optional(),
    targetChapterEnd: z.number().int().positive().nullable().optional()
  })
  .strict()
const EntityPatchSchema = z
  .object({ name: z.string().min(1).optional(), summary: z.string().optional() })
  .strict()
const BibleEntryPatchSchema = z
  .object({ title: z.string().min(1).optional(), content: z.string().optional() })
  .strict()
const PlanItemBeatsSchema = z.array(z.string().trim().min(1).max(200)).max(20)
const PlanItemPatchSchema = z
  .object({
    title: z.string().min(1).optional(),
    summary: z.string().optional(),
    beats: PlanItemBeatsSchema.optional(),
    status: z.enum(PLAN_ITEM_STATUSES).optional()
  })
  .strict()
const AddPlanItemInput = z
  .object({
    parentId: z.string().min(1).nullable(),
    level: z.enum(PLAN_LEVELS),
    title: z.string().trim().min(1).max(200),
    summary: z.string().max(2000).optional(),
    beats: PlanItemBeatsSchema.optional()
  })
  .strict()
const DeletePlanItemInput = z.object({ id: z.string().min(1) }).strict()
const MovePlanItemInput = z
  .object({ id: z.string().min(1), direction: z.enum(['up', 'down']) })
  .strict()
const ReparentPlanItemInput = z
  .object({ id: z.string().min(1), parentId: z.string().min(1).nullable() })
  .strict()
const UpdateAnchorInput = z
  .object({ id: z.string().min(1), patch: AnchorPatchSchema })
  .strict()
const UpdateEntityInput = z
  .object({ id: z.string().min(1), patch: EntityPatchSchema })
  .strict()
const UpdateBibleEntryInput = z
  .object({ id: z.string().min(1), patch: BibleEntryPatchSchema })
  .strict()
const UpdatePlanItemInput = z
  .object({ id: z.string().min(1), patch: PlanItemPatchSchema })
  .strict()
const JobIdInput = z.object({ jobId: z.string().min(1) }).strict()

/** Optional author instruction: trimmed, bounded, and omitted when empty. */
const InstructionInput = z
  .string()
  .trim()
  .max(2000)
  .optional()
  .transform((value) => (value === undefined || value === '' ? undefined : value))
const ChapterIdInput = z.object({ chapterId: z.string().min(1) }).strict()
const ChapterInstructionInput = z
  .object({ chapterId: z.string().min(1), instruction: InstructionInput })
  .strict()
const ChapterUpdateDraftInput = z
  .object({
    chapterId: z.string().min(1),
    revisionId: z.string().min(1),
    content: z.string().max(200_000)
  })
  .strict()
const ChapterCommitInput = z
  .object({ chapterId: z.string().min(1), revisionId: z.string().min(1) })
  .strict()
const ChapterAnalyzeInput = z
  .object({ chapterId: z.string().min(1), revisionId: z.string().min(1).optional() })
  .strict()
const ChapterReviewInput = z.object({ chapterId: z.string().min(1) }).strict()
const ChapterRunReviewInput = z
  .object({ chapterId: z.string().min(1), revisionId: z.string().min(1).optional() })
  .strict()
const ChapterPreviewImpactInput = z
  .object({ chapterId: z.string().min(1), revisionId: z.string().min(1) })
  .strict()
const ImpactItemIdInput = z.object({ impactItemId: z.string().min(1) }).strict()
// R16: deliberately no trim/min so the service's empty-reason error surfaces.
const ResolveImpactInput = z
  .object({
    impactItemId: z.string().min(1),
    action: z.enum(['dismiss', 'exception']),
    reason: z.string().max(1000)
  })
  .strict()
// R16: deliberately no trim/min so the service's empty-reason error surfaces.
const ReviewExceptionInput = z
  .object({
    issueId: z.string().min(1),
    reason: z.string().max(1000),
    scope: ConsistencyExceptionScopeSchema
  })
  .strict()
const ExceptionIdInput = z.object({ exceptionId: z.string().min(1) }).strict()
// R16: deliberately no trim/min so the service's empty-reason error surfaces.
const DismissReviewInput = z
  .object({ issueId: z.string().min(1), reason: z.string().max(1000) })
  .strict()
// R16: deliberately no trim/min so the service's empty-reason error surfaces.
const DismissInboxIssueInput = z
  .object({ issueId: z.string().min(1), reason: z.string().max(1000) })
  .strict()
const VolumeReviewInput = z.object({ volumeId: z.string().min(1) }).strict()
// All enum values are admitted so unsupported formats reach the service's
// typed error instead of being flattened into a generic input error.
const CandidateIdInput = z.object({ candidateId: z.string().min(1) }).strict()
const StoryDoctorProposeInput = z
  .object({ message: z.string().trim().min(1).max(2000) })
  .strict()
const StoryDoctorRunInput = z.object({ runId: z.string().min(1) }).strict()
const ChapterRollbackInput = z
  .object({ chapterId: z.string().min(1), revisionId: z.string().min(1) })
  .strict()
const PreviewManuscriptInput = z
  .object({ path: z.string().trim().min(1).max(4096) })
  .strict()
const BackupIdInput = z.object({ backupId: z.string().min(1) }).strict()

// ---------------------------------------------------------------------------
// Output schemas (the response side of the main boundary)
// ---------------------------------------------------------------------------

const AppInfoSchema: z.ZodType<AppInfo> = z
  .object({
    version: z.string().min(1),
    platform: z.string().min(1),
    workspaceDir: z.string().min(1)
  })
  .strict()
const ProjectListSchema: z.ZodType<ProjectSummary[]> = z.array(ProjectSummarySchema)
const ConnectionResultSchema: z.ZodType<AiConnectionTestResult> = z
  .object({ ok: z.boolean(), message: z.string() })
  .strict()
const NullableBlueprintSchema: z.ZodType<BlueprintView | null> = BlueprintViewSchema.nullable()
const ChapterListOutput: z.ZodType<ChapterListItem[]> = z.array(ChapterListItemSchema)
const ChapterViewOutput: z.ZodType<ChapterView> = ChapterViewSchema
const ChapterRevisionListOutput: z.ZodType<ChapterRevisionView[]> = z.array(
  ChapterRevisionViewSchema
)
const ChapterContextPreviewOutput: z.ZodType<ChapterContextPreview> =
  ChapterContextPreviewSchema
const NullableChapterAnalysisOutput: z.ZodType<ChapterAnalysisView | null> =
  ChapterAnalysisViewSchema.nullable()
const ChapterReviewViewOutput: z.ZodType<ChapterReviewView> = ChapterReviewViewSchema
const ChapterFactsViewOutput: z.ZodType<ChapterFactsView> = ChapterFactsViewSchema
const ImpactPreviewOutput: z.ZodType<ImpactPreview> = ImpactPreviewSchema
const ConsistencyOverviewOutput: z.ZodType<ConsistencyOverview> = ConsistencyOverviewSchema
const NullableStyleProfileOutput: z.ZodType<StyleProfileView | null> =
  StyleProfileViewSchema.nullable()
const StyleProfileOutput: z.ZodType<StyleProfileView> = StyleProfileViewSchema
const ReviewInboxOutput: z.ZodType<ReviewInboxView> = ReviewInboxViewSchema
const ExportResultOutput: z.ZodType<ExportResultView> = ExportResultViewSchema
const NullableJobSchema: z.ZodType<JobRecord | null> = JobRecordSchema.nullable()
const StoryDoctorRunListOutput: z.ZodType<StoryDoctorRunSummaryView[]> = z.array(
  StoryDoctorRunSummaryViewSchema
)
const StoryDoctorRunDetailOutput: z.ZodType<StoryDoctorRunDetailView> =
  StoryDoctorRunDetailViewSchema
const NullablePickPathOutput: z.ZodType<string | null> = z.string().nullable()
const BackupListViewOutput: z.ZodType<BackupListView> = BackupListViewSchema
const ProjectArchiveViewOutput: z.ZodType<ProjectArchiveView> = ProjectArchiveViewSchema
const ModelPriceListOutput: z.ZodType<ModelPriceView[]> = z.array(ModelPriceViewSchema)
const FeatureModelListOutput: z.ZodType<AiFeatureModelView[]> = z.array(AiFeatureModelViewSchema)
const ProjectFeatureModelListOutput: z.ZodType<ProjectFeatureModelView[]> = z.array(
  ProjectFeatureModelViewSchema
)
const GlobalBudgetViewOutput: z.ZodType<GlobalBudgetView> = GlobalBudgetViewSchema
const BudgetOverviewViewOutput: z.ZodType<BudgetOverviewView> = BudgetOverviewViewSchema
const VoidOutput = z.void()

// ---------------------------------------------------------------------------
// Result envelope helpers
// ---------------------------------------------------------------------------

function failure(code: string, message: string): IpcResult<never> {
  return { ok: false, error: { code, message } }
}

/**
 * Maps service errors onto the wire envelope. `AppError` keeps its typed code
 * and Chinese message; raw Zod failures become `INVALID_INPUT`; everything else
 * becomes a generic `INTERNAL` error so stacks, SQL text, and secret material
 * never cross the IPC boundary.
 */
function mapError(error: unknown): IpcResult<never> {
  if (error instanceof AppError) {
    return failure(error.code, error.message)
  }
  if (error instanceof ZodError) {
    return failure('INVALID_INPUT', INVALID_INPUT_MESSAGE)
  }
  return failure('INTERNAL', INTERNAL_MESSAGE)
}

/**
 * Wraps a handler: validates the raw IPC payload, runs the service call,
 * validates the response, and always resolves to an `IpcResult` envelope.
 */
function handle<I, O>(
  inputSchema: z.ZodType<I>,
  outputSchema: z.ZodType<O> | null,
  run: (input: I) => O | Promise<O>
): IpcHandler {
  return async (raw) => {
    let input: I
    try {
      input = inputSchema.parse(raw)
    } catch {
      return failure('INVALID_INPUT', INVALID_INPUT_MESSAGE)
    }

    let output: O
    try {
      output = await run(input)
    } catch (error) {
      return mapError(error)
    }

    if (outputSchema !== null) {
      try {
        output = outputSchema.parse(output)
      } catch {
        return failure('INTERNAL', INTERNAL_MESSAGE)
      }
    }

    return { ok: true, data: output }
  }
}

// ---------------------------------------------------------------------------
// Handler factory
// ---------------------------------------------------------------------------

interface ProjectRuntime {
  projectId: string
  repo: BlueprintRepository
  consistency: ConsistencyRepository
  impact: ImpactRepository
  factOverrides: FactOverrideRepository
  jobs: JobRunner
  blueprintJobs: BlueprintJobService
  chapterService: ChapterService
  chapterJobs: ChapterJobService
  analysis: ChapterAnalysisService
  analysisJobs: ChapterAnalysisJobService
  chapterFacts: ChapterFactsService
  impactService: ImpactService
  impactJobs: ImpactRepairJobService
  review: ChapterReviewService
  reviewJobs: ChapterReviewJobService
  styleProfiles: StyleProfileRepository
  longReviews: LongReviewService
  longReviewJobs: LongReviewJobService
  exportsService: ExportService
  doctorRepo: StoryDoctorRepository
  doctorService: StoryDoctorService
  doctorJobs: StoryDoctorJobService
}

/**
 * Creates the complete typed handler map. The library-level services come from
 * `deps`; per-project `BlueprintRepository`/`JobRunner`/`BlueprintJobService`
 * runtimes are built lazily for the active project and cached by project id.
 */
export function createIpcHandlers(deps: IpcHandlerDeps): IpcHandlers {
  let runtime: ProjectRuntime | null = null
  const manuscriptImport = new ManuscriptImportService({ registry: deps.registry })

  function discardRuntime(): void {
    runtime = null
  }

  function getRuntime(): ProjectRuntime {
    const active = deps.registry.getActive()
    if (active === null) {
      discardRuntime()
      throw new AppError('NO_ACTIVE_PROJECT', NO_ACTIVE_PROJECT_MESSAGE)
    }
    if (runtime !== null && runtime.projectId === active.summary.id) {
      return runtime
    }

    const repo = new BlueprintRepository(active.db)
    const chapters = new ChapterRepository(active.db)
    const consistency = new ConsistencyRepository(active.db)
    const impact = new ImpactRepository(active.db)
    const factOverrides = new FactOverrideRepository(active.db)
    const styleProfiles = new StyleProfileRepository(active.db)
    const inbox = new ReviewInboxRepository(active.db)
    // Backfill rule-derived dependency edges for existing projects before any
    // service reads them; revision commits and fact corrections keep them fresh.
    impact.rebuildRuleDependencies()
    // R17: a runtime is only built when no live job exists in this process, so
    // a persisted `running` analysis belongs to a previous process. Fail it
    // instead of leaving Canon commit permanently blocked.
    consistency.recoverInterruptedAnalyses()
    const jobs = new JobRunner(active.db)
    // R6: the runtime is only built when no live job exists in this process, so
    // persisted `queued`/`running`/`paused` rows belong to a previous process.
    jobs.failOrphaned()
    const activeDb = active.db
    const activeProjectId = active.summary.id
    // Every AI job call resolves its feature-specific model, passes through the
    // budget guard on each attempt, and retries transient failures according to
    // the stored retry policy, so routing, budgets, and retries compose.
    const resolveAi = async (feature: AiRoutingFeature): Promise<AiResolvedProvider> => {
      const resolved = await deps.aiSettings.resolveForFeature(feature, activeDb)
      const guarded = guardAiProvider(resolved.provider, deps.budget, activeDb, activeProjectId, feature, resolved.providerId)
      return {
        ...resolved,
        provider: retryAiProvider(guarded, () => deps.aiSettings.getMaxRetries())
      }
    }
    const blueprintJobs = new BlueprintJobService({
      repo,
      jobs,
      usage: deps.usage,
      resolveAi
    })
    const chapterContext = new ChapterContextService({
      blueprint: repo,
      chapters,
      consistency,
      styleProfiles
    })
    const chapterService = new ChapterService({
      chapters,
      consistency,
      context: chapterContext
    })
    const analysis = new ChapterAnalysisService({
      chapters,
      consistency,
      extraction: new ExtractionService({ blueprints: repo }),
      blueprints: repo,
      factOverrides
    })
    const chapterJobs = new ChapterJobService({
      projectId: active.summary.id,
      chapters: chapterService,
      analysis,
      jobs,
      usage: deps.usage,
      resolveAi
    })
    const analysisJobs = new ChapterAnalysisJobService({
      projectId: active.summary.id,
      analysis,
      chapters: chapterService,
      jobs,
      usage: deps.usage,
      resolveAi
    })
    const chapterFacts = new ChapterFactsService({ chapters, overrides: factOverrides })
    const impactService = new ImpactService({ chapters, impact })
    const impactJobs = new ImpactRepairJobService({
      projectId: active.summary.id,
      impact,
      chapters,
      context: chapterContext,
      analysis,
      jobs,
      usage: deps.usage,
      resolveAi
    })
    const review = new ChapterReviewService({
      projectId: active.summary.id,
      chapters,
      blueprints: repo,
      consistency,
      usage: deps.usage,
      styleProfiles,
      getL1ContextBudgetTokens: () => deps.aiSettings.getL1ContextBudgetTokens()
    })
    const reviewJobs = new ChapterReviewJobService({
      projectId: active.summary.id,
      review,
      chapters: chapterService,
      jobs,
      usage: deps.usage,
      resolveAi
    })
    const longReviews = new LongReviewService({
      projectId: active.summary.id,
      chapters,
      blueprints: repo,
      consistency,
      inbox
    })
    const longReviewJobs = new LongReviewJobService({
      projectId: active.summary.id,
      reviews: longReviews,
      jobs,
      usage: deps.usage,
      resolveAi
    })
    const exportsService = new ExportService({
      projectId: active.summary.id,
      projectFolder: active.summary.folderPath,
      exports: deps.exportRecords,
      repository: new ExportRepository(active.db),
      impact,
      ...(deps.loadPdfFont === undefined ? {} : { loadPdfFont: deps.loadPdfFont })
    })
    const doctorRepo = new StoryDoctorRepository(active.db)
    const doctorService = new StoryDoctorService({
      projectId: active.summary.id,
      chapters,
      doctor: doctorRepo,
      facts: factOverrides
    })
    const doctorJobs = new StoryDoctorJobService({
      projectId: active.summary.id,
      doctorService,
      jobs,
      usage: deps.usage,
      resolveAi
    })
    runtime = {
      projectId: active.summary.id,
      repo,
      consistency,
      impact,
      factOverrides,
      jobs,
      blueprintJobs,
      chapterService,
      chapterJobs,
      analysis,
      analysisJobs,
      chapterFacts,
      impactService,
      impactJobs,
      review,
      reviewJobs,
      styleProfiles,
      longReviews,
      longReviewJobs,
      exportsService,
      doctorRepo,
      doctorService,
      doctorJobs
    }
    return runtime
  }

  /**
   * R17/R18: only a job live in this process pins the active project. The
   * runner ignores persisted `queued`/`running` rows left by a previous
   * process, so a restart mid-job cannot dead-end close/switch/delete.
   */
  function hasActiveJob(): boolean {
    if (deps.registry.getActive() === null) {
      return false
    }
    return getRuntime().jobs.hasLiveActive()
  }

  function assertNoActiveJob(): void {
    if (hasActiveJob()) {
      throw new AppError('JOB_RUNNING', JOB_RUNNING_MESSAGE)
    }
  }

  function assertProjectMatch(inputProjectId: string | undefined, projectId: string): void {
    if (inputProjectId !== undefined && inputProjectId !== projectId) {
      throw new AppError('INVALID_INPUT', PROJECT_MISMATCH_MESSAGE)
    }
  }

  function requireActiveProject(): { summary: ProjectSummary; db: SqliteDatabase } {
    const active = deps.registry.getActive()
    if (active === null) {
      discardRuntime()
      throw new AppError('NO_ACTIVE_PROJECT', NO_ACTIVE_PROJECT_MESSAGE)
    }
    return active
  }

  return {
    [IpcChannels.appGetInfo]: handle(VoidInput, AppInfoSchema, () => deps.appInfo),

    [IpcChannels.appPickPath]: handle(
      PickPathInputSchema,
      NullablePickPathOutput,
      (input) => deps.pickPath(input)
    ),

    [IpcChannels.projectsList]: handle(VoidInput, ProjectListSchema, () =>
      deps.registry.list()
    ),

    [IpcChannels.projectsCreate]: handle(
      ProjectCreateInputSchema,
      ProjectSummarySchema,
      (input) => deps.registry.create(input)
    ),

    [IpcChannels.projectsOpen]: handle(
      ProjectIdInput,
      ProjectSummarySchema,
      (input) => {
        assertNoActiveJob()
        const summary = deps.registry.open(input.projectId)
        discardRuntime()
        return summary
      }
    ),

    [IpcChannels.projectsClose]: handle(VoidInput, VoidOutput, () => {
      assertNoActiveJob()
      deps.registry.close()
      discardRuntime()
    }),

    [IpcChannels.projectsDelete]: handle(ProjectIdInput, VoidOutput, (input) => {
      assertNoActiveJob()
      deps.registry.delete(input.projectId)
      discardRuntime()
    }),

    [IpcChannels.projectsRename]: handle(
      ProjectRenameInput,
      ProjectSummarySchema,
      (input) => deps.registry.rename(input.projectId, input.name)
    ),

    [IpcChannels.projectsImportFolder]: handle(
      ImportFolderInputSchema,
      ProjectSummarySchema,
      (input) => deps.registry.importFolder(input.sourcePath)
    ),

    [IpcChannels.projectsPreviewManuscript]: handle(
      PreviewManuscriptInput,
      ManuscriptPreviewViewSchema,
      (input) => manuscriptImport.previewManuscript(input.path)
    ),

    [IpcChannels.projectsImportManuscript]: handle(
      ImportManuscriptInputSchema,
      ProjectSummarySchema,
      (input) => manuscriptImport.importManuscript(input)
    ),

    [IpcChannels.projectsExportArchive]: handle(
      ExportArchiveInputSchema,
      ProjectArchiveViewOutput,
      (input) => {
        const active = requireActiveProject()
        return deps.registry.exportArchive(active.summary.id, input.destinationDir)
      }
    ),

    [IpcChannels.projectsImportArchive]: handle(
      ImportArchiveInputSchema,
      ProjectSummarySchema,
      (input) => deps.registry.importArchive(input.path)
    ),

    [IpcChannels.backupsList]: handle(VoidInput, BackupListViewOutput, () => {
      const active = requireActiveProject()
      return deps.registry.getBackupListView(active.summary.id)
    }),

    [IpcChannels.backupsCreate]: handle(VoidInput, BackupListViewOutput, () => {
      const active = requireActiveProject()
      deps.registry.backup(active.summary.id, 'manual')
      return deps.registry.getBackupListView(active.summary.id)
    }),

    [IpcChannels.backupsRestore]: handle(
      BackupIdInput,
      ProjectSummarySchema,
      (input) => {
        const active = requireActiveProject()
        assertNoActiveJob()
        const backups = deps.registry.getBackupListView(active.summary.id).backups
        if (!backups.some((backup) => backup.id === input.backupId)) {
          throw new AppError('NOT_FOUND', '备份不存在')
        }
        const summary = deps.registry.restoreBackup(input.backupId)
        discardRuntime()
        return summary
      }
    ),

    [IpcChannels.backupsDelete]: handle(BackupIdInput, BackupListViewOutput, (input) => {
      const active = requireActiveProject()
      const backups = deps.registry.getBackupListView(active.summary.id).backups
      if (!backups.some((backup) => backup.id === input.backupId)) {
        throw new AppError('NOT_FOUND', '备份不存在')
      }
      deps.registry.deleteBackup(input.backupId)
      return deps.registry.getBackupListView(active.summary.id)
    }),

    [IpcChannels.backupsSetRetention]: handle(
      SetBackupRetentionInputSchema,
      BackupListViewOutput,
      (input) => {
        const active = requireActiveProject()
        deps.registry.setBackupRetention(input.retention)
        return deps.registry.getBackupListView(active.summary.id)
      }
    ),

    [IpcChannels.backupsSetPinned]: handle(
      SetBackupPinnedInputSchema,
      BackupListViewOutput,
      (input) => {
        const active = requireActiveProject()
        const backups = deps.registry.getBackupListView(active.summary.id).backups
        if (!backups.some((backup) => backup.id === input.backupId)) {
          throw new AppError('NOT_FOUND', '备份不存在')
        }
        deps.registry.setBackupPinned(input.backupId, input.pinned)
        return deps.registry.getBackupListView(active.summary.id)
      }
    ),

    [IpcChannels.backupsGetAutoBackup]: handle(
      VoidInput,
      BackupAutoBackupViewSchema,
      () => {
        requireActiveProject()
        return {
          autoBackup: deps.registry.getBackupAutoBackup(),
          dailyIntervalDays: deps.registry.getBackupDailyIntervalDays()
        }
      }
    ),

    [IpcChannels.backupsSetAutoBackup]: handle(
      SetBackupAutoBackupInputSchema,
      BackupAutoBackupViewSchema,
      (input) => {
        requireActiveProject()
        return {
          autoBackup: deps.registry.setBackupAutoBackup(input.autoBackup),
          dailyIntervalDays: deps.registry.setBackupDailyIntervalDays(input.dailyIntervalDays)
        }
      }
    ),

    [IpcChannels.backupsListRestoreAudit]: handle(
      VoidInput,
      z.array(RestoreAuditViewSchema),
      () => {
        const active = requireActiveProject()
        return deps.registry.listRestoreAudit(active.summary.id)
      }
    ),

    [IpcChannels.aiGetSettings]: handle(VoidInput, AiSettingsViewSchema, () =>
      deps.aiSettings.getView()
    ),

    [IpcChannels.aiSaveSettings]: handle(
      AiSettingsInputSchema,
      AiSettingsViewSchema,
      (input) => deps.aiSettings.save(input)
    ),

    [IpcChannels.aiClearKey]: handle(ProviderIdInput, AiSettingsViewSchema, (input) =>
      deps.aiSettings.clearKey(input.providerId)
    ),

    [IpcChannels.aiTestConnection]: handle(
      ProviderIdInput.extend({ mode: z.enum(['generation', 'structured']).optional() }),
      ConnectionResultSchema,
      async (input) => {
        if (!input.mode) return deps.aiSettings.testConnection(input.providerId)
        const resolved = await deps.aiSettings.resolve(input.providerId)
        const provider = guardAiProvider(resolved.provider, deps.budget, null, null, 'other', resolved.providerId)
        const structured = input.mode === 'structured'
        const label = structured ? '结构化输出' : '文本生成'
        const schema = z.object({ ok: z.literal(true) }).strict()
        try {
          const result = await provider.generateObject({
            probe: input.mode, model: resolved.model, schema, system: '连接测试',
            prompt: structured ? '请只返回 {"ok":true}' : '请只回复 OK',
            maxTokens: 64, signal: AbortSignal.timeout(20_000)
          })
          const ok = schema.safeParse(result.object).success
          return { ok, message: ok ? label + '可用' : label + '未通过验证' }
        } catch (error) {
          if (error instanceof AppError && error.code === 'BUDGET_EXCEEDED') throw error
          return { ok: false, message: label + '测试失败，请核对模型、权限和协议支持。' }
        }
      }
    ),

    [IpcChannels.aiDeleteProvider]: handle(
      AiProviderIdInputSchema,
      AiSettingsViewSchema,
      (input) => deps.aiSettings.deleteProvider(input.providerId)
    ),

    [IpcChannels.aiSetDefaultProvider]: handle(
      AiProviderIdInputSchema,
      AiSettingsViewSchema,
      (input) => deps.aiSettings.setDefaultProvider(input.providerId)
    ),

    [IpcChannels.aiSetProviderEnabled]: handle(
      AiSetProviderEnabledInputSchema,
      AiSettingsViewSchema,
      (input) => deps.aiSettings.setProviderEnabled(input.providerId, input.enabled)
    ),

    [IpcChannels.aiGetFeatureModels]: handle(VoidInput, FeatureModelListOutput, () =>
      deps.aiSettings.getFeatureModels()
    ),

    [IpcChannels.aiSetFeatureModel]: handle(
      SetAiFeatureModelInputSchema,
      FeatureModelListOutput,
      (input) => deps.aiSettings.setFeatureModel(input)
    ),

    [IpcChannels.aiGetProjectFeatureModels]: handle(
      VoidInput,
      ProjectFeatureModelListOutput,
      () => {
        const active = requireActiveProject()
        return deps.aiSettings.getProjectFeatureModels(active.db)
      }
    ),

    [IpcChannels.aiSetProjectFeatureModel]: handle(
      SetAiFeatureModelInputSchema,
      ProjectFeatureModelListOutput,
      (input) => {
        const active = requireActiveProject()
        return deps.aiSettings.setProjectFeatureModel(active.db, input)
      }
    ),

    [IpcChannels.aiGetProjectProvider]: handle(
      VoidInput,
      ProjectProviderViewSchema,
      () => {
        const active = requireActiveProject()
        return deps.aiSettings.getProjectProvider(active.db)
      }
    ),

    [IpcChannels.aiSetProjectProvider]: handle(
      SetProjectProviderInputSchema,
      ProjectProviderViewSchema,
      (input) => {
        const active = requireActiveProject()
        return deps.aiSettings.setProjectProvider(active.db, input)
      }
    ),

    [IpcChannels.aiGetRetryPolicy]: handle(VoidInput, AiRetryPolicyViewSchema, () =>
      deps.aiSettings.getRetryPolicy()
    ),

    [IpcChannels.aiSetRetryPolicy]: handle(
      SetAiRetryPolicyInputSchema,
      AiRetryPolicyViewSchema,
      (input) => deps.aiSettings.setRetryPolicy(input)
    ),

    [IpcChannels.aiGetL1ContextBudget]: handle(VoidInput, L1ContextBudgetViewSchema, () =>
      deps.aiSettings.getL1ContextBudget()
    ),

    [IpcChannels.aiSetL1ContextBudget]: handle(
      SetL1ContextBudgetInputSchema,
      L1ContextBudgetViewSchema,
      (input) => deps.aiSettings.setL1ContextBudget(input)
    ),

    [IpcChannels.costGetPricing]: handle(VoidInput, ModelPriceListOutput, () =>
      deps.pricing.list()
    ),

    [IpcChannels.costSavePrice]: handle(
      SaveModelPriceInputSchema,
      ModelPriceListOutput,
      (input) => deps.pricing.save(input)
    ),

    [IpcChannels.costDeletePrice]: handle(
      DeleteModelPriceInputSchema,
      ModelPriceListOutput,
      (input) => deps.pricing.delete(input.model)
    ),

    [IpcChannels.budgetActivity]: handle(
      z.object({ scope: z.enum(['project', 'library']) }).strict(),
      BudgetActivitySchema,
      (input) => deps.budget.activity(input.scope === 'project' ? requireActiveProject().summary.id : undefined)
    ),

    [IpcChannels.budgetGetGlobal]: handle(VoidInput, GlobalBudgetViewOutput, () =>
      deps.budget.getGlobal()
    ),

    [IpcChannels.budgetSetGlobal]: handle(
      GlobalBudgetInputSchema,
      GlobalBudgetViewOutput,
      (input) => deps.budget.setGlobal(input)
    ),

    [IpcChannels.budgetGetOverview]: handle(VoidInput, BudgetOverviewViewOutput, () => {
      const active = requireActiveProject()
      return deps.budget.getOverview(active.db, active.summary.id)
    }),

    [IpcChannels.budgetSaveProject]: handle(
      SaveProjectBudgetInputSchema,
      BudgetOverviewViewOutput,
      (input) => {
        const active = requireActiveProject()
        deps.budget.setProjectOverride(active.db, input.monthlyLimit, input.monthlyTokenLimit)
        return deps.budget.getOverview(active.db, active.summary.id)
      }
    ),

    [IpcChannels.styleGet]: handle(VoidInput, NullableStyleProfileOutput, () =>
      getRuntime().styleProfiles.get()
    ),

    [IpcChannels.styleSave]: handle(StyleProfileInputSchema, StyleProfileOutput, (input) =>
      getRuntime().styleProfiles.save(input)
    ),

    [IpcChannels.blueprintIntake]: handle(IntakeInput, JobRecordSchema, (input) => {
      const project = getRuntime()
      assertProjectMatch(input.projectId, project.projectId)
      return project.blueprintJobs.startIntake({
        seed: input.seed,
        projectId: project.projectId
      })
    }),

    [IpcChannels.blueprintGenerate]: handle(GenerateInput, JobRecordSchema, (input) => {
      const project = getRuntime()
      assertProjectMatch(input.projectId, project.projectId)
      return project.blueprintJobs.startGenerate({
        intake: input.intake,
        direction: input.direction,
        projectId: project.projectId
      })
    }),

    [IpcChannels.blueprintResume]: handle(
      VoidInput,
      z.object({
        seed: z.string(), attemptId: z.string().nullable(),
        intake: BlueprintIntakeSchema.nullable(), directionId: z.string().nullable()
      }).strict(),
      () => getRuntime().repo.resume()
    ),

    [IpcChannels.blueprintGet]: handle(VoidInput, NullableBlueprintSchema, () =>
      getRuntime().repo.get()
    ),

    [IpcChannels.blueprintApproveAnchor]: handle(
      AnchorIdInput,
      BlueprintViewSchema,
      (input) => getRuntime().repo.approveAnchor(input.anchorId)
    ),

    [IpcChannels.blueprintUpdateAnchor]: handle(
      UpdateAnchorInput,
      BlueprintViewSchema,
      (input) => getRuntime().repo.updateAnchor(input.id, input.patch)
    ),

    [IpcChannels.blueprintAddEntity]: handle(
      z.object({
        type: z.enum(['character', 'item']),
        name: z.string().trim().min(1).max(100),
        summary: z.string().trim().max(2000)
      }).strict(),
      BlueprintViewSchema,
      (input) => getRuntime().repo.addEntity(input)
    ),

    [IpcChannels.blueprintUpdateEntity]: handle(
      UpdateEntityInput,
      BlueprintViewSchema,
      (input) => getRuntime().repo.updateEntity(input.id, input.patch)
    ),

    [IpcChannels.blueprintUpdateBibleEntry]: handle(
      UpdateBibleEntryInput,
      BlueprintViewSchema,
      (input) => getRuntime().repo.updateBibleEntry(input.id, input.patch)
    ),

    [IpcChannels.blueprintUpdatePlanItem]: handle(
      UpdatePlanItemInput,
      BlueprintViewSchema,
      (input) => getRuntime().repo.updatePlanItem(input.id, input.patch)
    ),

    [IpcChannels.blueprintAddPlanItem]: handle(
      AddPlanItemInput,
      BlueprintViewSchema,
      (input) => getRuntime().repo.addPlanItem(input)
    ),

    [IpcChannels.blueprintDeletePlanItem]: handle(
      DeletePlanItemInput,
      BlueprintViewSchema,
      (input) => getRuntime().repo.deletePlanItem(input.id)
    ),

    [IpcChannels.blueprintMovePlanItem]: handle(
      MovePlanItemInput,
      BlueprintViewSchema,
      (input) => getRuntime().repo.movePlanItem(input.id, input.direction)
    ),

    [IpcChannels.blueprintReparentPlanItem]: handle(
      ReparentPlanItemInput,
      BlueprintViewSchema,
      (input) => getRuntime().repo.reparentPlanItem(input.id, input.parentId)
    ),

    [IpcChannels.blueprintApprove]: handle(VoidInput, BlueprintViewSchema, () =>
      getRuntime().repo.approve()
    ),

    [IpcChannels.chaptersAppend]: handle(
      z.object({ title: z.string().trim().min(1).max(200), summary: z.string().trim().max(2000) }).strict(),
      ChapterListOutput,
      ({ title, summary }) => {
        assertNoActiveJob()
        const { repo, chapterService } = getRuntime()
        if (!repo.get()?.approved) throw new AppError('BLUEPRINT_NOT_READY', '请先批准蓝图')
        return chapterService.append(title, summary)
      }
    ),

    [IpcChannels.chaptersList]: handle(VoidInput, ChapterListOutput, () =>
      getRuntime().chapterService.list()
    ),

    [IpcChannels.chaptersGet]: handle(ChapterIdInput, ChapterViewOutput, (input) =>
      getRuntime().chapterService.get(input.chapterId)
    ),

    [IpcChannels.chaptersPreviewContext]: handle(
      ChapterInstructionInput,
      ChapterContextPreviewOutput,
      (input) => getRuntime().chapterService.previewContext(input.chapterId, input.instruction)
    ),

    [IpcChannels.chaptersGenerate]: handle(
      ChapterInstructionInput.extend({ regenerateRevisionId: z.string().min(1).optional() }),
      JobRecordSchema,
      (input) => getRuntime().chapterJobs.startGenerate(input)
    ),

    [IpcChannels.chaptersUpdateSummary]: handle(
      ChapterCommitInput.extend({
        expectedContent: z.string().max(200_000),
        expectedSummary: z.string(),
        summary: z.string().trim().min(1).max(4000)
      }),
      ChapterViewOutput,
      (input) => getRuntime().chapterService.updateSummary(input)
    ),

    [IpcChannels.chaptersUpdateDraft]: handle(
      ChapterUpdateDraftInput,
      ChapterViewOutput,
      (input) => getRuntime().chapterService.updateDraft(input)
    ),

    [IpcChannels.chaptersCommit]: handle(ChapterCommitInput, ChapterViewOutput, (input) =>
      getRuntime().chapterService.commit(input)
    ),

    [IpcChannels.chaptersAnalysis]: handle(ChapterIdInput, NullableChapterAnalysisOutput, (input) =>
      getRuntime().analysis.getAnalysis(input.chapterId)
    ),

    [IpcChannels.chaptersAnalyze]: handle(ChapterAnalyzeInput, JobRecordSchema, (input) =>
      getRuntime().analysisJobs.startAnalyze(input)
    ),

    [IpcChannels.chaptersReview]: handle(
      ChapterReviewInput,
      ChapterReviewViewOutput,
      (input) => getRuntime().review.getView(input.chapterId)
    ),

    [IpcChannels.chaptersRunReview]: handle(
      ChapterRunReviewInput,
      JobRecordSchema,
      (input) => getRuntime().reviewJobs.startReview(input)
    ),

    [IpcChannels.chaptersStartRevision]: handle(
      ChapterIdInput,
      ChapterViewOutput,
      (input) => getRuntime().chapterService.startRevision(input.chapterId)
    ),

    [IpcChannels.chaptersPreviewImpact]: handle(
      ChapterPreviewImpactInput,
      ImpactPreviewOutput,
      (input) => getRuntime().impactService.previewImpact(input.chapterId, input.revisionId)
    ),

    [IpcChannels.chaptersFacts]: handle(
      ChapterReviewInput,
      ChapterFactsViewOutput,
      (input) => getRuntime().chapterFacts.getFacts(input.chapterId)
    ),

    [IpcChannels.chaptersRevisions]: handle(
      ChapterIdInput,
      ChapterRevisionListOutput,
      (input) => getRuntime().chapterService.listRevisions(input.chapterId)
    ),

    [IpcChannels.chaptersRollback]: handle(
      ChapterRollbackInput,
      ChapterViewOutput,
      (input) =>
        getRuntime().chapterService.rollbackToRevision(input.chapterId, input.revisionId)
    ),

    [IpcChannels.factsCorrect]: handle(
      FactCorrectionRequestSchema,
      ChapterFactsViewOutput,
      (input) => getRuntime().chapterFacts.correct(input)
    ),

    [IpcChannels.consistencyOverview]: handle(VoidInput, ConsistencyOverviewOutput, () =>
      getRuntime().impactService.getOverview()
    ),

    [IpcChannels.impactsGenerateRepair]: handle(
      ImpactItemIdInput,
      JobRecordSchema,
      (input) => getRuntime().impactJobs.startRepair(input.impactItemId)
    ),

    [IpcChannels.impactsResolve]: handle(
      ResolveImpactInput,
      ConsistencyOverviewOutput,
      (input) =>
        getRuntime().impactService.resolveImpact(input.impactItemId, input.action, input.reason)
    ),

    [IpcChannels.reviewsDismiss]: handle(
      DismissReviewInput,
      ChapterReviewViewOutput,
      (input) => getRuntime().review.dismissIssue(input.issueId, input.reason)
    ),

    [IpcChannels.reviewsException]: handle(
      ReviewExceptionInput,
      ChapterReviewViewOutput,
      (input) => getRuntime().review.addException(input.issueId, input.reason, input.scope)
    ),

    [IpcChannels.reviewsRevokeException]: handle(
      ExceptionIdInput,
      ChapterReviewViewOutput,
      (input) => getRuntime().review.revokeException(input.exceptionId)
    ),

    [IpcChannels.reviewsInbox]: handle(VoidInput, ReviewInboxOutput, () =>
      getRuntime().longReviews.getInbox()
    ),

    [IpcChannels.reviewsRunVolume]: handle(VolumeReviewInput, JobRecordSchema, (input) =>
      getRuntime().longReviewJobs.startVolumeReview(input)
    ),

    [IpcChannels.reviewsRunBook]: handle(VoidInput, JobRecordSchema, () =>
      getRuntime().longReviewJobs.startBookReview()
    ),

    [IpcChannels.reviewsInboxDismiss]: handle(
      DismissInboxIssueInput,
      ReviewInboxOutput,
      (input) => getRuntime().longReviews.dismissIssue(input.issueId, input.reason)
    ),

    [IpcChannels.reviewsInboxDismissMany]: handle(
      DismissInboxManyInputSchema,
      ReviewInboxOutput,
      (input) => getRuntime().longReviews.dismissIssues(input.issueIds, input.reason)
    ),

    [IpcChannels.candidatesAccept]: handle(
      CandidateIdInput,
      ChapterReviewViewOutput,
      (input) => {
        const project = getRuntime()
        // R15: resolve the owning chapter before flipping the candidate so the
        // response is the same combined view the panel already renders.
        const scope = project.consistency.getCandidateScope(input.candidateId)
        project.consistency.acceptCandidate(input.candidateId)
        return project.review.getView(scope.chapterId)
      }
    ),

    [IpcChannels.candidatesReject]: handle(
      CandidateIdInput,
      ChapterReviewViewOutput,
      (input) => {
        const project = getRuntime()
        const scope = project.consistency.getCandidateScope(input.candidateId)
        project.consistency.rejectCandidate(input.candidateId)
        return project.review.getView(scope.chapterId)
      }
    ),

    [IpcChannels.exportsSnapshot]: handle(
      ExportSnapshotInputSchema,
      ExportResultOutput,
      (input) => getRuntime().exportsService.exportSnapshot(input)
    ),

    [IpcChannels.exportsGetPdfLayout]: handle(
      VoidInput,
      PdfLayoutOptionsSchema,
      () => deps.exportRecords.getPdfLayout()
    ),

    [IpcChannels.exportsSetPdfLayout]: handle(
      PdfLayoutOptionsSchema,
      PdfLayoutOptionsSchema,
      (input) => deps.exportRecords.savePdfLayout(input)
    ),

    [IpcChannels.jobsGet]: handle(JobIdInput, NullableJobSchema, (input) =>
      getRuntime().jobs.get(input.jobId)
    ),

    [IpcChannels.jobsCancel]: handle(JobIdInput, JobRecordSchema, (input) =>
      getRuntime().jobs.cancel(input.jobId)
    ),

    [IpcChannels.storyDoctorPropose]: handle(
      StoryDoctorProposeInput,
      JobRecordSchema,
      (input) => getRuntime().doctorJobs.startProposal(input)
    ),

    [IpcChannels.storyDoctorRuns]: handle(VoidInput, StoryDoctorRunListOutput, () =>
      getRuntime().doctorService.listRuns()
    ),

    [IpcChannels.storyDoctorGet]: handle(
      StoryDoctorRunInput,
      StoryDoctorRunDetailOutput,
      (input) => getRuntime().doctorService.getRun(input.runId)
    ),

    [IpcChannels.storyDoctorApply]: handle(
      StoryDoctorRunInput,
      StoryDoctorRunDetailOutput,
      (input) => getRuntime().doctorService.applyRun(input.runId)
    ),

    [IpcChannels.storyDoctorReject]: handle(
      StoryDoctorRunInput,
      StoryDoctorRunDetailOutput,
      (input) => getRuntime().doctorService.rejectRun(input.runId)
    ),

    [IpcChannels.storyDoctorUndo]: handle(
      StoryDoctorRunInput,
      StoryDoctorRunDetailOutput,
      (input) => getRuntime().doctorService.undoRun(input.runId)
    ),

    [IpcChannels.storyDoctorBatch]: handle(
      StoryDoctorBatchInputSchema,
      StoryDoctorRunListOutput,
      (input) => getRuntime().doctorService.batch(input)
    )
  }
}
