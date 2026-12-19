/**
 * IPC contract shared by the main process, preload bridge, and renderer.
 *
 * Every renderer -> main call is a channel in `IpcChannels`; `IpcContract` gives
 * the expected input/output types. The compile-time assertions below keep the
 * runtime channel map and the contract type from drifting apart.
 */

import type {
  AnchorHardness,
  ConsistencyExceptionScope,
  PlanItemStatus,
  PlanLevel
} from './enums'
import type {
  AiConnectionTestResult,
  AiFeatureModelView,
  AiProviderIdInput,
  AiSetProviderEnabledInput,
  AiSettingsInput,
  AiSettingsView,
  AnchorWindow,
  AppInfo,
  BackupListView,
  BlueprintDirection,
  BlueprintResume,
  BlueprintIntake,
  BlueprintView,
  BudgetActivity,
  BudgetOverviewView,
  ChapterAnalysisView,
  ChapterGenerateInput,
  ChapterContextPreview,
  ChapterFactsView,
  ChapterListItem,
  ChapterReviewView,
  ChapterRevisionView,
  ChapterUpdateSummaryInput,
  ChapterView,
  ConsistencyOverview,
  DeleteModelPriceInput,
  DismissInboxManyInput,
  ExportArchiveInput,
  ExportResultView,
  FactCorrectionRequest,
  GlobalBudgetInput,
  GlobalBudgetView,
  ImpactPreview,
  ImportArchiveInput,
  ImportFolderInput,
  ImportManuscriptInput,
  JobRecord,
  ManuscriptPreviewView,
  ModelPriceView,
  PickPathInput,
  PdfLayoutOptions,
  ProjectFeatureModelView,
  ProjectProviderView,
  SetProjectProviderInput,
  ProjectArchiveView,
  ProjectCreateInput,
  ProjectSummary,
  ReviewInboxView,
  SaveModelPriceInput,
  SaveProjectBudgetInput,
  AiRetryPolicyView,
  L1ContextBudgetView,
  SetAiFeatureModelInput,
  SetAiRetryPolicyInput,
  SetL1ContextBudgetInput,
  BackupAutoBackupView,
  ExportSnapshotInput,
  RestoreAuditView,
  SetBackupAutoBackupInput,
  SetBackupPinnedInput,
  SetBackupRetentionInput,
  StoryDoctorBatchInput,
  StoryDoctorRunDetailView,
  StoryDoctorRunSummaryView,
  StyleProfileInput,
  StyleProfileView
} from './types'

export type IpcResult<T> =
  { ok: true; data: T } | { ok: false; error: { code: string; message: string } }

/** Request/response shape for a single IPC channel. */
export interface IpcMethod<Input = unknown, Output = unknown> {
  input: Input
  output: Output
}

// A running generation past this point has persisted the editable draft.
export const DRAFT_SAVED_PROGRESS = 0.6

export const IpcChannels = {
  appGetInfo: 'app:getInfo',
  appPickPath: 'app:pickPath',
  projectsList: 'projects:list',
  projectsCreate: 'projects:create',
  projectsOpen: 'projects:open',
  projectsClose: 'projects:close',
  projectsDelete: 'projects:delete',
  projectsRename: 'projects:rename',
  projectsImportFolder: 'projects:importFolder',
  projectsPreviewManuscript: 'projects:previewManuscript',
  projectsImportManuscript: 'projects:importManuscript',
  projectsExportArchive: 'projects:exportArchive',
  projectsImportArchive: 'projects:importArchive',
  backupsList: 'backups:list',
  backupsCreate: 'backups:create',
  backupsRestore: 'backups:restore',
  backupsDelete: 'backups:delete',
  backupsSetRetention: 'backups:setRetention',
  backupsSetPinned: 'backups:setPinned',
  backupsGetAutoBackup: 'backups:getAutoBackup',
  backupsSetAutoBackup: 'backups:setAutoBackup',
  backupsListRestoreAudit: 'backups:listRestoreAudit',
  aiGetSettings: 'ai:getSettings',
  aiSaveSettings: 'ai:saveSettings',
  aiClearKey: 'ai:clearKey',
  aiTestConnection: 'ai:testConnection',
  aiDeleteProvider: 'ai:deleteProvider',
  aiSetDefaultProvider: 'ai:setDefaultProvider',
  aiSetProviderEnabled: 'ai:setProviderEnabled',
  aiGetFeatureModels: 'ai:getFeatureModels',
  aiSetFeatureModel: 'ai:setFeatureModel',
  aiGetRetryPolicy: 'ai:getRetryPolicy',
  aiSetRetryPolicy: 'ai:setRetryPolicy',
  aiGetL1ContextBudget: 'ai:getL1ContextBudget',
  aiSetL1ContextBudget: 'ai:setL1ContextBudget',
  aiGetProjectFeatureModels: 'ai:getProjectFeatureModels',
  aiSetProjectFeatureModel: 'ai:setProjectFeatureModel',
  aiGetProjectProvider: 'ai:getProjectProvider',
  aiSetProjectProvider: 'ai:setProjectProvider',
  costGetPricing: 'cost:getPricing',
  costSavePrice: 'cost:savePrice',
  costDeletePrice: 'cost:deletePrice',
  budgetGetGlobal: 'budget:getGlobal',
  budgetSetGlobal: 'budget:setGlobal',
  budgetActivity: 'budget:activity',
  budgetGetOverview: 'budget:getOverview',
  budgetSaveProject: 'budget:saveProject',
  styleGet: 'style:get',
  styleSave: 'style:save',
  blueprintIntake: 'blueprint:intake',
  blueprintGenerate: 'blueprint:generate',
  blueprintResume: 'blueprint:resume',
  blueprintGet: 'blueprint:get',
  blueprintApproveAnchor: 'blueprint:approveAnchor',
  blueprintUpdateAnchor: 'blueprint:updateAnchor',
  blueprintAddEntity: 'blueprint:addEntity',
  blueprintUpdateEntity: 'blueprint:updateEntity',
  blueprintUpdateBibleEntry: 'blueprint:updateBibleEntry',
  blueprintUpdatePlanItem: 'blueprint:updatePlanItem',
  blueprintAddPlanItem: 'blueprint:addPlanItem',
  blueprintDeletePlanItem: 'blueprint:deletePlanItem',
  blueprintMovePlanItem: 'blueprint:movePlanItem',
  blueprintReparentPlanItem: 'blueprint:reparentPlanItem',
  blueprintApprove: 'blueprint:approve',
  chaptersList: 'chapters:list',
  chaptersAppend: 'chapters:append',
  chaptersGet: 'chapters:get',
  chaptersPreviewContext: 'chapters:previewContext',
  chaptersGenerate: 'chapters:generate',
  chaptersUpdateSummary: 'chapters:updateSummary',
  chaptersUpdateDraft: 'chapters:updateDraft',
  chaptersCommit: 'chapters:commit',
  chaptersAnalysis: 'chapters:analysis',
  chaptersAnalyze: 'chapters:analyze',
  chaptersReview: 'chapters:review',
  chaptersRunReview: 'chapters:runReview',
  chaptersStartRevision: 'chapters:startRevision',
  chaptersPreviewImpact: 'chapters:previewImpact',
  chaptersFacts: 'chapters:facts',
  chaptersRevisions: 'chapters:revisions',
  chaptersRollback: 'chapters:rollback',
  factsCorrect: 'facts:correct',
  consistencyOverview: 'consistency:overview',
  impactsGenerateRepair: 'impacts:generateRepair',
  impactsResolve: 'impacts:resolve',
  reviewsDismiss: 'reviews:dismiss',
  reviewsException: 'reviews:exception',
  reviewsRevokeException: 'reviews:revokeException',
  reviewsInbox: 'reviews:inbox',
  reviewsRunVolume: 'reviews:runVolume',
  reviewsRunBook: 'reviews:runBook',
  reviewsInboxDismiss: 'reviews:inboxDismiss',
  reviewsInboxDismissMany: 'reviews:inboxDismissMany',
  candidatesAccept: 'candidates:accept',
  candidatesReject: 'candidates:reject',
  exportsSnapshot: 'exports:snapshot',
  exportsGetPdfLayout: 'exports:getPdfLayout',
  exportsSetPdfLayout: 'exports:setPdfLayout',
  jobsGet: 'jobs:get',
  jobsCancel: 'jobs:cancel',
  storyDoctorPropose: 'storyDoctor:propose',
  storyDoctorRuns: 'storyDoctor:runs',
  storyDoctorGet: 'storyDoctor:get',
  storyDoctorApply: 'storyDoctor:apply',
  storyDoctorReject: 'storyDoctor:reject',
  storyDoctorUndo: 'storyDoctor:undo',
  storyDoctorBatch: 'storyDoctor:batch'
} as const

export type IpcContract = {
  [IpcChannels.appGetInfo]: IpcMethod<void, AppInfo>
  [IpcChannels.appPickPath]: IpcMethod<PickPathInput, string | null>
  [IpcChannels.projectsList]: IpcMethod<void, ProjectSummary[]>
  [IpcChannels.projectsCreate]: IpcMethod<ProjectCreateInput, ProjectSummary>
  [IpcChannels.projectsOpen]: IpcMethod<{ projectId: string }, ProjectSummary>
  [IpcChannels.projectsClose]: IpcMethod<void, void>
  [IpcChannels.projectsDelete]: IpcMethod<{ projectId: string }, void>
  [IpcChannels.projectsRename]: IpcMethod<{ projectId: string; name: string }, ProjectSummary>
  [IpcChannels.projectsImportFolder]: IpcMethod<ImportFolderInput, ProjectSummary>
  [IpcChannels.projectsPreviewManuscript]: IpcMethod<{ path: string }, ManuscriptPreviewView>
  [IpcChannels.projectsImportManuscript]: IpcMethod<ImportManuscriptInput, ProjectSummary>
  [IpcChannels.projectsExportArchive]: IpcMethod<ExportArchiveInput, ProjectArchiveView>
  [IpcChannels.projectsImportArchive]: IpcMethod<ImportArchiveInput, ProjectSummary>
  [IpcChannels.backupsList]: IpcMethod<void, BackupListView>
  [IpcChannels.backupsCreate]: IpcMethod<void, BackupListView>
  [IpcChannels.backupsRestore]: IpcMethod<{ backupId: string }, ProjectSummary>
  [IpcChannels.backupsDelete]: IpcMethod<{ backupId: string }, BackupListView>
  [IpcChannels.backupsSetRetention]: IpcMethod<SetBackupRetentionInput, BackupListView>
  [IpcChannels.backupsSetPinned]: IpcMethod<SetBackupPinnedInput, BackupListView>
  [IpcChannels.backupsGetAutoBackup]: IpcMethod<void, BackupAutoBackupView>
  [IpcChannels.backupsSetAutoBackup]: IpcMethod<SetBackupAutoBackupInput, BackupAutoBackupView>
  [IpcChannels.backupsListRestoreAudit]: IpcMethod<void, RestoreAuditView[]>
  [IpcChannels.aiGetSettings]: IpcMethod<void, AiSettingsView>
  [IpcChannels.aiSaveSettings]: IpcMethod<AiSettingsInput, AiSettingsView>
  [IpcChannels.aiClearKey]: IpcMethod<{ providerId: string }, AiSettingsView>
  [IpcChannels.aiTestConnection]: IpcMethod<
    { providerId: string; mode?: 'generation' | 'structured' },
    AiConnectionTestResult
  >
  [IpcChannels.aiDeleteProvider]: IpcMethod<AiProviderIdInput, AiSettingsView>
  [IpcChannels.aiSetDefaultProvider]: IpcMethod<AiProviderIdInput, AiSettingsView>
  [IpcChannels.aiSetProviderEnabled]: IpcMethod<AiSetProviderEnabledInput, AiSettingsView>
  [IpcChannels.aiGetFeatureModels]: IpcMethod<void, AiFeatureModelView[]>
  [IpcChannels.aiSetFeatureModel]: IpcMethod<SetAiFeatureModelInput, AiFeatureModelView[]>
  [IpcChannels.aiGetProjectFeatureModels]: IpcMethod<void, ProjectFeatureModelView[]>
  [IpcChannels.aiSetProjectFeatureModel]: IpcMethod<
    SetAiFeatureModelInput,
    ProjectFeatureModelView[]
  >
  [IpcChannels.aiGetProjectProvider]: IpcMethod<void, ProjectProviderView>
  [IpcChannels.aiSetProjectProvider]: IpcMethod<SetProjectProviderInput, ProjectProviderView>
  [IpcChannels.aiGetRetryPolicy]: IpcMethod<void, AiRetryPolicyView>
  [IpcChannels.aiSetRetryPolicy]: IpcMethod<SetAiRetryPolicyInput, AiRetryPolicyView>
  [IpcChannels.aiGetL1ContextBudget]: IpcMethod<void, L1ContextBudgetView>
  [IpcChannels.aiSetL1ContextBudget]: IpcMethod<SetL1ContextBudgetInput, L1ContextBudgetView>
  [IpcChannels.costGetPricing]: IpcMethod<void, ModelPriceView[]>
  [IpcChannels.costSavePrice]: IpcMethod<SaveModelPriceInput, ModelPriceView[]>
  [IpcChannels.costDeletePrice]: IpcMethod<DeleteModelPriceInput, ModelPriceView[]>
  [IpcChannels.budgetGetGlobal]: IpcMethod<void, GlobalBudgetView>
  [IpcChannels.budgetSetGlobal]: IpcMethod<GlobalBudgetInput, GlobalBudgetView>
  [IpcChannels.budgetActivity]: IpcMethod<{ scope: 'library' | 'project' }, BudgetActivity>
  [IpcChannels.budgetGetOverview]: IpcMethod<void, BudgetOverviewView>
  [IpcChannels.budgetSaveProject]: IpcMethod<SaveProjectBudgetInput, BudgetOverviewView>
  [IpcChannels.styleGet]: IpcMethod<void, StyleProfileView | null>
  [IpcChannels.styleSave]: IpcMethod<StyleProfileInput, StyleProfileView>
  [IpcChannels.blueprintIntake]: IpcMethod<{ seed: string; projectId?: string }, JobRecord>
  [IpcChannels.blueprintGenerate]: IpcMethod<
    { intake: BlueprintIntake; direction: BlueprintDirection; projectId?: string },
    JobRecord
  >
  [IpcChannels.blueprintResume]: IpcMethod<void, BlueprintResume>
  [IpcChannels.blueprintGet]: IpcMethod<void, BlueprintView | null>
  [IpcChannels.blueprintApproveAnchor]: IpcMethod<{ anchorId: string }, BlueprintView>
  [IpcChannels.blueprintUpdateAnchor]: IpcMethod<
    { id: string; patch: AnchorWindow & { title?: string; description?: string; hardness?: AnchorHardness } },
    BlueprintView
  >
  [IpcChannels.blueprintAddEntity]: IpcMethod<
    { type: 'character' | 'item'; name: string; summary: string },
    BlueprintView
  >
  [IpcChannels.blueprintUpdateEntity]: IpcMethod<
    { id: string; patch: { name?: string; summary?: string } },
    BlueprintView
  >
  [IpcChannels.blueprintUpdateBibleEntry]: IpcMethod<
    { id: string; patch: { title?: string; content?: string } },
    BlueprintView
  >
  [IpcChannels.blueprintUpdatePlanItem]: IpcMethod<
    {
      id: string
      patch: { title?: string; summary?: string; beats?: string[]; status?: PlanItemStatus }
    },
    BlueprintView
  >
  [IpcChannels.blueprintAddPlanItem]: IpcMethod<
    {
      parentId: string | null
      level: PlanLevel
      title: string
      summary?: string
      beats?: string[]
    },
    BlueprintView
  >
  [IpcChannels.blueprintDeletePlanItem]: IpcMethod<{ id: string }, BlueprintView>
  [IpcChannels.blueprintMovePlanItem]: IpcMethod<
    { id: string; direction: 'up' | 'down' },
    BlueprintView
  >
  [IpcChannels.blueprintReparentPlanItem]: IpcMethod<
    { id: string; parentId: string | null },
    BlueprintView
  >
  [IpcChannels.blueprintApprove]: IpcMethod<void, BlueprintView>
  [IpcChannels.chaptersList]: IpcMethod<void, ChapterListItem[]>
  [IpcChannels.chaptersAppend]: IpcMethod<{ title: string; summary: string }, ChapterListItem[]>
  [IpcChannels.chaptersGet]: IpcMethod<{ chapterId: string }, ChapterView>
  [IpcChannels.chaptersPreviewContext]: IpcMethod<
    { chapterId: string; instruction?: string },
    ChapterContextPreview
  >
  [IpcChannels.chaptersGenerate]: IpcMethod<ChapterGenerateInput, JobRecord>
  [IpcChannels.chaptersUpdateSummary]: IpcMethod<ChapterUpdateSummaryInput, ChapterView>
  [IpcChannels.chaptersUpdateDraft]: IpcMethod<
    { chapterId: string; revisionId: string; content: string },
    ChapterView
  >
  [IpcChannels.chaptersCommit]: IpcMethod<{ chapterId: string; revisionId: string }, ChapterView>
  [IpcChannels.chaptersAnalysis]: IpcMethod<{ chapterId: string }, ChapterAnalysisView | null>
  [IpcChannels.chaptersAnalyze]: IpcMethod<{ chapterId: string; revisionId?: string }, JobRecord>
  [IpcChannels.chaptersReview]: IpcMethod<{ chapterId: string }, ChapterReviewView>
  [IpcChannels.chaptersRunReview]: IpcMethod<
    { chapterId: string; revisionId?: string },
    JobRecord
  >
  [IpcChannels.chaptersStartRevision]: IpcMethod<{ chapterId: string }, ChapterView>
  [IpcChannels.chaptersPreviewImpact]: IpcMethod<
    { chapterId: string; revisionId: string },
    ImpactPreview
  >
  [IpcChannels.chaptersFacts]: IpcMethod<{ chapterId: string }, ChapterFactsView>
  [IpcChannels.chaptersRevisions]: IpcMethod<{ chapterId: string }, ChapterRevisionView[]>
  [IpcChannels.chaptersRollback]: IpcMethod<
    { chapterId: string; revisionId: string },
    ChapterView
  >
  [IpcChannels.factsCorrect]: IpcMethod<FactCorrectionRequest, ChapterFactsView>
  [IpcChannels.consistencyOverview]: IpcMethod<void, ConsistencyOverview>
  [IpcChannels.impactsGenerateRepair]: IpcMethod<{ impactItemId: string }, JobRecord>
  [IpcChannels.impactsResolve]: IpcMethod<
    { impactItemId: string; action: 'dismiss' | 'exception'; reason: string },
    ConsistencyOverview
  >
  [IpcChannels.reviewsDismiss]: IpcMethod<{ issueId: string; reason: string }, ChapterReviewView>
  [IpcChannels.reviewsException]: IpcMethod<
    { issueId: string; reason: string; scope: ConsistencyExceptionScope },
    ChapterReviewView
  >
  [IpcChannels.reviewsRevokeException]: IpcMethod<{ exceptionId: string }, ChapterReviewView>
  [IpcChannels.reviewsInbox]: IpcMethod<void, ReviewInboxView>
  [IpcChannels.reviewsRunVolume]: IpcMethod<{ volumeId: string }, JobRecord>
  [IpcChannels.reviewsRunBook]: IpcMethod<void, JobRecord>
  [IpcChannels.reviewsInboxDismiss]: IpcMethod<
    { issueId: string; reason: string },
    ReviewInboxView
  >
  [IpcChannels.reviewsInboxDismissMany]: IpcMethod<DismissInboxManyInput, ReviewInboxView>
  [IpcChannels.candidatesAccept]: IpcMethod<{ candidateId: string }, ChapterReviewView>
  [IpcChannels.candidatesReject]: IpcMethod<{ candidateId: string }, ChapterReviewView>
  [IpcChannels.exportsSnapshot]: IpcMethod<ExportSnapshotInput, ExportResultView>
  [IpcChannels.exportsGetPdfLayout]: IpcMethod<void, PdfLayoutOptions>
  [IpcChannels.exportsSetPdfLayout]: IpcMethod<PdfLayoutOptions, PdfLayoutOptions>
  [IpcChannels.jobsGet]: IpcMethod<{ jobId: string }, JobRecord | null>
  [IpcChannels.jobsCancel]: IpcMethod<{ jobId: string }, JobRecord>
  [IpcChannels.storyDoctorPropose]: IpcMethod<{ message: string }, JobRecord>
  [IpcChannels.storyDoctorRuns]: IpcMethod<void, StoryDoctorRunSummaryView[]>
  [IpcChannels.storyDoctorGet]: IpcMethod<{ runId: string }, StoryDoctorRunDetailView>
  [IpcChannels.storyDoctorApply]: IpcMethod<{ runId: string }, StoryDoctorRunDetailView>
  [IpcChannels.storyDoctorReject]: IpcMethod<{ runId: string }, StoryDoctorRunDetailView>
  [IpcChannels.storyDoctorUndo]: IpcMethod<{ runId: string }, StoryDoctorRunDetailView>
  [IpcChannels.storyDoctorBatch]: IpcMethod<
    StoryDoctorBatchInput,
    StoryDoctorRunSummaryView[]
  >
}

export type IpcChannel = keyof IpcContract
export type IpcInput<K extends IpcChannel> = IpcContract[K]['input']
export type IpcOutput<K extends IpcChannel> = IpcContract[K]['output']

/**
 * Task 2 follow-up: prove at compile time that every `IpcChannels` value is a
 * key of `IpcContract` and every contract key is one of the channel values.
 * Either direction drifting makes one of the `extends` checks false, and the
 * `AssertTrue` constraint then fails the build.
 */
type IpcChannelValue = (typeof IpcChannels)[keyof typeof IpcChannels]
type AssertTrue<T extends true> = T
export type IpcChannelContractAlignment = AssertTrue<
  [IpcChannelValue] extends [keyof IpcContract]
    ? [keyof IpcContract] extends [IpcChannelValue]
      ? true
      : false
    : false
>
