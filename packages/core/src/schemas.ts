import { z } from 'zod'
import {
  AI_PROTOCOLS,
  AI_ROUTING_FEATURES,
  ANALYSIS_STATUSES,
  BACKUP_REASONS,
  BUDGET_ENFORCEMENTS,
  ANCHOR_HARDNESSES,
  ANCHOR_STATUSES,
  ANCHOR_TYPES,
  BIBLE_ENTRY_STATUSES,
  CANDIDATE_KINDS,
  CANDIDATE_STATUSES,
  CHANGE_SET_SCOPES,
  CHANGE_SET_STATUSES,
  CHAPTER_CONSISTENCY_STATUSES,
  CHAPTER_NARRATOR_TYPES,
  CHAPTER_REVISION_SOURCES,
  CHAPTER_REVISION_STATUSES,
  CHAPTER_STATUSES,
  CONSISTENCY_EXCEPTION_SCOPES,
  CONSISTENCY_EXCEPTION_TARGET_TYPES,
  DRAFT_BIBLE_KINDS,
  ENTITY_STATUSES,
  ENTITY_TYPES,
  EXPORT_FORMATS,
  PDF_ORIENTATIONS,
  PDF_PAPERS,
  EXPORT_RECORD_STATUSES,
  FACT_DEPENDENCY_RELATIONS,
  FACT_DEPENDENCY_SOURCES,
  FACT_DEPENDENCY_STATUSES,
  FACT_OVERRIDE_ACTIONS,
  FACT_OVERRIDE_SCOPES,
  FACT_OVERRIDE_STATUSES,
  FACT_PREDICATES,
  FORESHADOW_ACTIONS,
  IMPACT_EVIDENCE_TYPES,
  IMPACT_SEVERITIES,
  IMPACT_STATUSES,
  IMPACT_TARGET_TYPES,
  JOB_STATUSES,
  KNOWLEDGE_STATUSES,
  L0_CATEGORIES,
  L0_SEVERITIES,
  L1_CATEGORIES,
  L1_SEVERITIES,
  NARRATIVE_MODES,
  PERMISSION_MODES,
  PLAN_ITEM_STATUSES,
  PLAN_LEVELS,
  PROJECT_STATUSES,
  REVIEW_ISSUE_CATEGORIES,
  REVIEW_ISSUE_LAYERS,
  REVIEW_ISSUE_SEVERITIES,
  REVIEW_ISSUE_STATUSES,
  REVIEW_LAYERS,
  REVIEW_PRESETS,
  REVIEW_RUN_STATUSES,
  REVIEW_SCOPES,
  STORY_DOCTOR_BATCH_ACTIONS,
  STORY_DOCTOR_CORRECTION_STATUSES,
  STORY_DOCTOR_RUN_STATUSES,
  STYLE_PROFILE_SCOPES,
  SUMMARY_STATUSES,
  TRUTH_STATUSES,
  USAGE_FEATURES,
  type FactOverrideAction
} from './enums'
import type {
  AiFeatureModelView,
  AiProviderIdInput,
  AiProviderInput,
  AiProviderView,
  AiSetProviderEnabledInput,
  AiSettingsInput,
  AiSettingsView,
  BudgetFeatureCost,
  BudgetActivity,
  BudgetOverviewView,
  DeleteModelPriceInput,
  DismissInboxManyInput,
  GlobalBudgetInput,
  GlobalBudgetView,
  ModelPriceView,
  ProjectFeatureModelView,
  ProjectProviderView,
  SetProjectProviderInput,
  SaveModelPriceInput,
  SaveProjectBudgetInput,
  AiRetryPolicyView,
  L1ContextBudgetView,
  SetAiFeatureModelInput,
  SetAiRetryPolicyInput,
  SetL1ContextBudgetInput,
  AnchorRow,
  BackupListView,
  BackupView,
  BibleEntryRow,
  BlueprintDraft,
  BlueprintIntake,
  BlueprintView,
  CandidateView,
  ChangeSetView,
  ChapterAnalysisView,
  ChapterContextPreview,
  ChapterContextSection,
  ChapterDetail,
  ChapterDraft,
  ChapterExtraction,
  ChapterFactView,
  ChapterFactsView,
  ChapterListItem,
  ChapterPlan,
  ChapterReviewView,
  ChapterRevisionView,
  ChapterTime,
  ChapterView,
  ConsistencyOverview,
  DraftAnchor,
  DraftBibleEntry,
  DraftEntity,
  DraftPlanItem,
  EntityRow,
  ExtractedEvent,
  ExtractedFact,
  ExtractedForeshadow,
  ExtractedKnowledge,
  ExtractionCandidate,
  ExportArchiveInput,
  ExportRecordView,
  ExportResultView,
  FactCorrectionRequest,
  FactOverridePayload,
  FactOverrideView,
  ImpactEvidenceView,
  ImpactItemView,
  ImpactPreview,
  ImpactPreviewEvidence,
  ImpactPreviewItem,
  ImportArchiveInput,
  ImportFolderInput,
  ImportManuscriptInput,
  JobRecord,
  L0Issue,
  L1IssuePayload,
  L1Review,
  L2Review,
  L3Review,
  LongReviewIssuePayload,
  ManuscriptChapterPreview,
  ManuscriptPreviewView,
  PickPathInput,
  PlanItemRow,
  ProjectArchiveView,
  ProjectCreateInput,
  ProjectManifest,
  ProjectReviewIssueView,
  ProjectReviewRunView,
  ProjectSummary,
  ReviewInboxView,
  ReviewInboxVolumeView,
  ReviewIssueView,
  L1ContextTrimDropped,
  L1ContextTrimDroppedItems,
  L1ContextTrimView,
  ReviewRunView,
  BackupAutoBackupView,
  ExportSnapshotInput,
  PdfLayoutOptions,
  RestoreAuditView,
  SetBackupAutoBackupInput,
  SetBackupPinnedInput,
  SetBackupRetentionInput,
  StaleChapterView,
  StoryContract,
  StoryDoctorAiCorrection,
  StoryDoctorAiResult,
  StoryDoctorProposalView,
  StoryDoctorBatchInput,
  StoryDoctorRunDetailView,
  StoryDoctorRunSummaryView,
  StyleProfileInput,
  StyleProfileView,
  UsageFeatureSummary,
  UsageSummary
} from './types'

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const PermissionModeSchema = z.enum(PERMISSION_MODES)
export const ReviewPresetSchema = z.enum(REVIEW_PRESETS)
export const EntityTypeSchema = z.enum(ENTITY_TYPES)
export const EntityStatusSchema = z.enum(ENTITY_STATUSES)
export const AnchorTypeSchema = z.enum(ANCHOR_TYPES)
export const AnchorHardnessSchema = z.enum(ANCHOR_HARDNESSES)
export const AnchorStatusSchema = z.enum(ANCHOR_STATUSES)
export const PlanLevelSchema = z.enum(PLAN_LEVELS)
export const PlanItemStatusSchema = z.enum(PLAN_ITEM_STATUSES)
export const DraftBibleKindSchema = z.enum(DRAFT_BIBLE_KINDS)
export const BibleEntryStatusSchema = z.enum(BIBLE_ENTRY_STATUSES)
export const ProjectStatusSchema = z.enum(PROJECT_STATUSES)
export const JobStatusSchema = z.enum(JOB_STATUSES)
export const ChapterStatusSchema = z.enum(CHAPTER_STATUSES)
export const ChapterRevisionStatusSchema = z.enum(CHAPTER_REVISION_STATUSES)
export const ChapterRevisionSourceSchema = z.enum(CHAPTER_REVISION_SOURCES)
export const ChapterConsistencyStatusSchema = z.enum(CHAPTER_CONSISTENCY_STATUSES)
export const ChapterNarratorTypeSchema = z.enum(CHAPTER_NARRATOR_TYPES)
export const SummaryStatusSchema = z.enum(SUMMARY_STATUSES)
export const AiProtocolSchema = z.enum(AI_PROTOCOLS)
export const AnalysisStatusSchema = z.enum(ANALYSIS_STATUSES)
export const FactPredicateSchema = z.enum(FACT_PREDICATES)
export const NarrativeModeSchema = z.enum(NARRATIVE_MODES)
export const TruthStatusSchema = z.enum(TRUTH_STATUSES)
export const KnowledgeStatusSchema = z.enum(KNOWLEDGE_STATUSES)
export const ForeshadowActionSchema = z.enum(FORESHADOW_ACTIONS)
export const L0CategorySchema = z.enum(L0_CATEGORIES)
export const L0SeveritySchema = z.enum(L0_SEVERITIES)
export const ReviewLayerSchema = z.enum(REVIEW_LAYERS)
export const ReviewIssueLayerSchema = z.enum(REVIEW_ISSUE_LAYERS)
export const ReviewRunStatusSchema = z.enum(REVIEW_RUN_STATUSES)
export const ReviewScopeSchema = z.enum(REVIEW_SCOPES)
export const StyleProfileScopeSchema = z.enum(STYLE_PROFILE_SCOPES)
export const ExportFormatSchema = z.enum(EXPORT_FORMATS)
export const ExportRecordStatusSchema = z.enum(EXPORT_RECORD_STATUSES)
export const ReviewIssueSeveritySchema = z.enum(REVIEW_ISSUE_SEVERITIES)
export const ReviewIssueCategorySchema = z.enum(REVIEW_ISSUE_CATEGORIES)
export const ReviewIssueStatusSchema = z.enum(REVIEW_ISSUE_STATUSES)
export const L1SeveritySchema = z.enum(L1_SEVERITIES)
export const L1CategorySchema = z.enum(L1_CATEGORIES)
export const CandidateKindSchema = z.enum(CANDIDATE_KINDS)
export const CandidateStatusSchema = z.enum(CANDIDATE_STATUSES)
export const UsageFeatureSchema = z.enum(USAGE_FEATURES)
export const ChangeSetScopeSchema = z.enum(CHANGE_SET_SCOPES)
export const ChangeSetStatusSchema = z.enum(CHANGE_SET_STATUSES)
export const ImpactTargetTypeSchema = z.enum(IMPACT_TARGET_TYPES)
export const ImpactSeveritySchema = z.enum(IMPACT_SEVERITIES)
export const ImpactStatusSchema = z.enum(IMPACT_STATUSES)
export const ImpactEvidenceTypeSchema = z.enum(IMPACT_EVIDENCE_TYPES)
export const FactDependencyRelationSchema = z.enum(FACT_DEPENDENCY_RELATIONS)
export const FactDependencySourceSchema = z.enum(FACT_DEPENDENCY_SOURCES)
export const FactDependencyStatusSchema = z.enum(FACT_DEPENDENCY_STATUSES)
export const FactOverrideActionSchema = z.enum(FACT_OVERRIDE_ACTIONS)
export const FactOverrideScopeSchema = z.enum(FACT_OVERRIDE_SCOPES)
export const FactOverrideStatusSchema = z.enum(FACT_OVERRIDE_STATUSES)
export const ConsistencyExceptionTargetTypeSchema = z.enum(CONSISTENCY_EXCEPTION_TARGET_TYPES)
export const ConsistencyExceptionScopeSchema = z.enum(CONSISTENCY_EXCEPTION_SCOPES)
export const StoryDoctorRunStatusSchema = z.enum(STORY_DOCTOR_RUN_STATUSES)
export const StoryDoctorCorrectionStatusSchema = z.enum(STORY_DOCTOR_CORRECTION_STATUSES)

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export const ProjectCreateInputSchema: z.ZodType<ProjectCreateInput> = z
  .object({
    title: z.string().trim().min(1),
    genre: z.string().trim().min(1).optional(),
    targetLength: z.number().int().positive().optional(),
    permissionMode: PermissionModeSchema,
    reviewPreset: ReviewPresetSchema
  })
  .strict()

export const ProjectSummarySchema: z.ZodType<ProjectSummary> = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    genre: z.string().nullable(),
    status: ProjectStatusSchema,
    folderPath: z.string().min(1),
    wordCount: z.number().int().nonnegative(),
    chapterCount: z.number().int().nonnegative(),
    canonChapterCount: z.number().int().nonnegative().optional(),
    canonWordCount: z.number().int().nonnegative().optional(),
    lastOpenedAt: z.string().nullable(),
    createdAt: z.string(),
    pinned: z.boolean()
  })
  .strict()

export const ProjectManifestSchema: z.ZodType<ProjectManifest> = z
  .object({
    schemaVersion: z.number().int().nonnegative(),
    projectId: z.string().min(1),
    title: z.string().min(1),
    genre: z.string().nullable(),
    premise: z.string(),
    createdAt: z.string(),
    appVersion: z.string().optional(),
    cover: z.string().optional()
  })
  .strict()

// ---------------------------------------------------------------------------
// Blueprint intake
// ---------------------------------------------------------------------------

export const BlueprintDirectionSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    tone: z.string(),
    summary: z.string()
  })
  .strict()

export const BlueprintAnchorInputSchema = z
  .object({
    title: z.string().min(1),
    description: z.string(),
    type: AnchorTypeSchema,
    hardness: AnchorHardnessSchema
  })
  .strict()

export const BlueprintIntakeSchema: z.ZodType<BlueprintIntake> = z
  .object({
    premise: z.string().trim().min(1),
    anchors: z.array(BlueprintAnchorInputSchema),
    gaps: z.array(z.string()),
    directions: z.array(BlueprintDirectionSchema).min(1)
  })
  .strict()

// ---------------------------------------------------------------------------
// Blueprint draft (AI output)
// ---------------------------------------------------------------------------

export const DraftEntitySchema: z.ZodType<DraftEntity> = z
  .object({
    key: z.string().min(1),
    type: EntityTypeSchema,
    name: z.string().min(1),
    aliases: z.array(z.string()),
    summary: z.string()
  })
  .strict()

export const DraftBibleEntrySchema: z.ZodType<DraftBibleEntry> = z
  .object({
    entityKey: z.string().min(1).nullable(),
    kind: DraftBibleKindSchema,
    title: z.string().min(1),
    content: z.string()
  })
  .strict()

export const DraftAnchorSchema: z.ZodType<DraftAnchor> = z
  .object({
    title: z.string().min(1),
    description: z.string(),
    type: AnchorTypeSchema,
    hardness: AnchorHardnessSchema,
    targetChapterStart: z.number().int().positive().optional(),
    targetChapterEnd: z.number().int().positive().optional()
  })
  .strict()
  .refine(a => !a.targetChapterStart || !a.targetChapterEnd || a.targetChapterStart <= a.targetChapterEnd, {
    message: '锚点截止章不得早于生效章'
  })

// Recursive JSON schemas may leave nested chapter shapes unspecified. A chapter
// is a leaf. Never infer missing descendants of a volume or an arc.
function normalizeChapterLeaf(value: unknown): unknown {
  if (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'level' in value &&
    value.level === 'chapter' &&
    !('children' in value)
  ) {
    return { ...value, children: [] }
  }
  return value
}

export const DraftPlanItemSchema: z.ZodType<DraftPlanItem> = z.lazy(() =>
  z.preprocess(
    normalizeChapterLeaf,
    z.object({
      key: z.string().min(1),
      level: PlanLevelSchema,
      title: z.string().min(1),
      summary: z.string(),
      beats: z.array(z.string()),
      children: z.array(DraftPlanItemSchema)
    }).strict()
  ) as z.ZodType<DraftPlanItem>
)

export const StoryContractSchema: z.ZodType<StoryContract> = z
  .object({
    genre: z.string(),
    tone: z.string(),
    themes: z.array(z.string()),
    audience: z.string(),
    endingDirection: z.string()
  })
  .strict()

/**
 * Cross-field constraints the persisted schema enforces with UNIQUE indexes.
 * Catching them here (rather than in SQLite) lets malformed AI output take the
 * one repair retry instead of failing the whole job after a paid call.
 */
export const BlueprintDraftSchema: z.ZodType<BlueprintDraft> = z
  .object({
    premise: z.string().trim().min(1),
    storyContract: StoryContractSchema,
    entities: z.array(DraftEntitySchema),
    bibleEntries: z.array(DraftBibleEntrySchema),
    anchors: z.array(DraftAnchorSchema),
    plan: z.array(DraftPlanItemSchema)
  })
  .strict()
  .superRefine((draft, ctx) => {
    const entityKeys = new Set<string>()
    draft.entities.forEach((entity, index) => {
      if (entityKeys.has(entity.key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `实体 key 重复：${entity.key}`,
          path: ['entities', index, 'key']
        })
      }
      entityKeys.add(entity.key)
    })

    const aliasOwner = new Map<string, string>()
    draft.entities.forEach((entity, entityIndex) => {
      const localAliases = new Set<string>()
      entity.aliases.forEach((alias, aliasIndex) => {
        if (localAliases.has(alias)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `实体「${entity.name}」的别名重复：${alias}`,
            path: ['entities', entityIndex, 'aliases', aliasIndex]
          })
        }
        localAliases.add(alias)

        const owner = aliasOwner.get(alias)
        if (owner === undefined) {
          aliasOwner.set(alias, entity.key)
        } else if (owner !== entity.key) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `别名「${alias}」在实体「${owner}」与「${entity.key}」之间重复`,
            path: ['entities', entityIndex, 'aliases', aliasIndex]
          })
        }
      })
    })

    const planKeys = new Set<string>()
    const visitPlan = (items: BlueprintDraft['plan'], path: (string | number)[]): void => {
      items.forEach((item, index) => {
        const itemPath = [...path, index]
        if (planKeys.has(item.key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `规划 key 重复：${item.key}`,
            path: [...itemPath, 'key']
          })
        }
        planKeys.add(item.key)
        visitPlan(item.children, [...itemPath, 'children'])
      })
    }
    visitPlan(draft.plan, ['plan'])

    draft.bibleEntries.forEach((entry, index) => {
      if (entry.entityKey !== null && !entityKeys.has(entry.entityKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `设定引用了未知实体：${entry.entityKey}`,
          path: ['bibleEntries', index, 'entityKey']
        })
      }
    })
  })

// ---------------------------------------------------------------------------
// Persisted blueprint rows and view
// ---------------------------------------------------------------------------

export const EntityRowSchema: z.ZodType<EntityRow> = z
  .object({
    id: z.string().min(1),
    type: EntityTypeSchema,
    name: z.string().min(1),
    aliases: z.array(z.string()),
    summary: z.string(),
    status: EntityStatusSchema,
    createdAt: z.string(),
    updatedAt: z.string()
  })
  .strict()

export const BibleEntryRowSchema: z.ZodType<BibleEntryRow> = z
  .object({
    id: z.string().min(1),
    entityId: z.string().min(1).nullable(),
    kind: DraftBibleKindSchema,
    title: z.string(),
    content: z.string(),
    status: BibleEntryStatusSchema,
    createdAt: z.string(),
    updatedAt: z.string()
  })
  .strict()

export const AnchorRowSchema: z.ZodType<AnchorRow> = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    description: z.string(),
    type: AnchorTypeSchema,
    hardness: AnchorHardnessSchema,
    targetChapterStart: z.number().int().positive().nullable().optional(),
    targetChapterEnd: z.number().int().positive().nullable().optional(),
    status: AnchorStatusSchema,
    approvedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string()
  })
  .strict()

export const PlanItemRowSchema: z.ZodType<PlanItemRow> = z
  .object({
    id: z.string().min(1),
    parentId: z.string().min(1).nullable(),
    level: PlanLevelSchema,
    title: z.string().min(1),
    summary: z.string(),
    beats: z.array(z.string()),
    status: PlanItemStatusSchema,
    order: z.number().int().nonnegative(),
    createdAt: z.string(),
    updatedAt: z.string()
  })
  .strict()

export const BlueprintViewSchema: z.ZodType<BlueprintView> = z
  .object({
    seed: z.string().optional(),
    premise: z.string(),
    storyContract: StoryContractSchema,
    entities: z.array(EntityRowSchema),
    bibleEntries: z.array(BibleEntryRowSchema),
    anchors: z.array(AnchorRowSchema),
    planItems: z.array(PlanItemRowSchema),
    mustAnchorCount: z.number().int().nonnegative(),
    approvedMustAnchorCount: z.number().int().nonnegative(),
    approved: z.boolean()
  })
  .strict()

// ---------------------------------------------------------------------------
// Chapters
// ---------------------------------------------------------------------------

export const ChapterPlanSchema: z.ZodType<ChapterPlan> = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    summary: z.string(),
    beats: z.array(z.string())
  })
  .strict()

export const ChapterListItemSchema: z.ZodType<ChapterListItem> = z
  .object({
    id: z.string().min(1),
    volumeId: z.string().min(1).nullable(),
    volumeTitle: z.string().nullable(),
    order: z.number().int().positive(),
    title: z.string().min(1),
    status: ChapterStatusSchema,
    wordCount: z.number().int().nonnegative()
  })
  .strict()

export const ChapterRevisionViewSchema: z.ZodType<ChapterRevisionView> = z
  .object({
    id: z.string().min(1),
    chapterId: z.string().min(1),
    revisionNo: z.number().int().positive(),
    parentRevisionId: z.string().min(1).nullable(),
    rootRevisionId: z.string().min(1).nullable(),
    content: z.string(),
    format: z.string().min(1),
    source: ChapterRevisionSourceSchema,
    model: z.string().nullable(),
    promptVersionId: z.string().nullable(),
    status: ChapterRevisionStatusSchema,
    wordCount: z.number().int().nonnegative(),
    diffSummary: z.string().nullable(),
    analysisStatus: AnalysisStatusSchema,
    analysisError: z.string().nullable(),
    createdAt: z.string(),
    approvedAt: z.string().nullable()
  })
  .strict()

export const ChapterDetailSchema: z.ZodType<ChapterDetail> = z
  .object({
    id: z.string().min(1),
    volumeId: z.string().min(1).nullable(),
    volumeTitle: z.string().nullable(),
    arcId: z.string().min(1).nullable(),
    order: z.number().int().positive(),
    title: z.string().min(1),
    status: ChapterStatusSchema,
    canonRevisionId: z.string().min(1).nullable(),
    consistencyStatus: ChapterConsistencyStatusSchema,
    staleSince: z.string().nullable(),
    verifiedLedgerVersion: z.number().int().nonnegative().nullable(),
    povEntityId: z.string().min(1).nullable(),
    narratorType: ChapterNarratorTypeSchema,
    storyTimeStartTick: z.number().int().nullable(),
    storyTimeEndTick: z.number().int().nullable(),
    storyTimeLabel: z.string().nullable(),
    targetWordCount: z.number().int().nonnegative().nullable(),
    wordCount: z.number().int().nonnegative(),
    summaryId: z.string().min(1).nullable(),
    createdAt: z.string(),
    updatedAt: z.string()
  })
  .strict()

export const ChapterViewSchema: z.ZodType<ChapterView> = z
  .object({
    chapter: ChapterDetailSchema,
    plan: ChapterPlanSchema,
    revision: ChapterRevisionViewSchema.nullable(),
    summary: z.string().nullable()
  })
  .strict()

export const ChapterDraftSchema: z.ZodType<ChapterDraft> = z
  .object({
    content: z.string().trim().min(1),
    summary: z.string().trim().min(1)
  })
  .strict()

export const ChapterContextSectionSchema: z.ZodType<ChapterContextSection> = z
  .object({
    id: z.string().min(1),
    label: z.string(),
    content: z.string(),
    estimatedTokens: z.number().int().nonnegative(),
    included: z.boolean()
  })
  .strict()

export const ChapterContextPreviewSchema: z.ZodType<ChapterContextPreview> = z
  .object({
    warnings: z.array(z.string()).optional(),
    sections: z.array(ChapterContextSectionSchema),
    totalEstimatedTokens: z.number().int().nonnegative(),
    budgetTokens: z.number().int().positive(),
    droppedFor: z.array(z.string())
  })
  .strict()

// ---------------------------------------------------------------------------
// Consistency extraction (M3)
// ---------------------------------------------------------------------------

/** Every extracted item carries a short verbatim quote from the revision. */
const ExtractionQuoteSchema = z.string().min(1).max(300)
const ConfidenceSchema = z.number().min(0).max(1)
const TimePrecisionSchema = z.enum(['exact', 'approx', 'unknown'])
const ExtractionIdSchema = z.string().min(1)

export const ChapterTimeSchema: z.ZodType<ChapterTime> = z
  .object({
    label: z.string().nullable(),
    startTick: z.number().int().nullable(),
    endTick: z.number().int().nullable()
  })
  .strict()
  .refine(
    (time) => time.startTick === null || time.endTick === null || time.startTick <= time.endTick,
    {
      message: 'startTick 不能晚于 endTick',
      path: ['startTick']
    }
  )

export const ExtractedFactSchema: z.ZodType<ExtractedFact> = z
  .object({
    subjectId: ExtractionIdSchema,
    predicate: FactPredicateSchema,
    objectId: ExtractionIdSchema.nullable(),
    value: z.string().nullable(),
    validFromTick: z.number().int().nullable(),
    validToTick: z.number().int().nullable(),
    timePrecision: TimePrecisionSchema,
    narrativeMode: NarrativeModeSchema,
    truthStatus: TruthStatusSchema,
    quote: ExtractionQuoteSchema,
    confidence: ConfidenceSchema
  })
  .strict()

export const ExtractedEventSchema: z.ZodType<ExtractedEvent> = z
  .object({
    title: z.string().min(1),
    description: z.string(),
    participantIds: z.array(ExtractionIdSchema),
    locationId: ExtractionIdSchema.nullable(),
    storyTick: z.number().int().nullable(),
    narrativeMode: NarrativeModeSchema,
    truthStatus: TruthStatusSchema,
    quote: ExtractionQuoteSchema,
    confidence: ConfidenceSchema
  })
  .strict()

export const ExtractedKnowledgeSchema: z.ZodType<ExtractedKnowledge> = z
  .object({
    characterId: ExtractionIdSchema,
    targetType: z.enum(['entity', 'secret', 'other']),
    targetId: ExtractionIdSchema.nullable(),
    propositionText: z.string().nullable(),
    learnedAtTick: z.number().int().nullable(),
    status: KnowledgeStatusSchema,
    quote: ExtractionQuoteSchema,
    confidence: ConfidenceSchema
  })
  .strict()

export const ExtractedForeshadowSchema: z.ZodType<ExtractedForeshadow> = z
  .object({
    action: ForeshadowActionSchema,
    title: z.string().min(1),
    description: z.string(),
    relatedEntityIds: z.array(ExtractionIdSchema),
    dueByChapterOrder: z.number().int().nullable(),
    quote: ExtractionQuoteSchema,
    confidence: ConfidenceSchema
  })
  .strict()

/** Strict structured-output contract for one chapter extraction call. */
export const ChapterExtractionSchema = z
  .object({
    facts: z.array(ExtractedFactSchema),
    events: z.array(ExtractedEventSchema),
    knowledge: z.array(ExtractedKnowledgeSchema),
    foreshadows: z.array(ExtractedForeshadowSchema),
    chapterTime: ChapterTimeSchema
  })
  .strict() satisfies z.ZodType<ChapterExtraction>

/** Persisted candidate: the `kind` discriminator selects the payload schema. */
export const ExtractionCandidateSchema: z.ZodType<ExtractionCandidate> = z.discriminatedUnion(
  'kind',
  [
    z.object({ kind: z.literal('fact'), data: ExtractedFactSchema }).strict(),
    z.object({ kind: z.literal('event'), data: ExtractedEventSchema }).strict(),
    z.object({ kind: z.literal('knowledge'), data: ExtractedKnowledgeSchema }).strict(),
    z.object({ kind: z.literal('foreshadow'), data: ExtractedForeshadowSchema }).strict()
  ]
)

export const L0IssueSchema: z.ZodType<L0Issue> = z
  .object({
    severity: L0SeveritySchema,
    category: L0CategorySchema,
    title: z.string().min(1),
    description: z.string(),
    suggestion: z.string(),
    anchorQuote: z.string().nullable(),
    dedupKey: z.string().min(1),
    targetType: z.enum(['fact', 'event', 'knowledge', 'foreshadow', 'chapter']),
    targetId: ExtractionIdSchema.nullable()
  })
  .strict()

export const ExtractionQualitySchema = z.object({
  extracted: z.number().int().nonnegative(),
  badQuote: z.number().int().nonnegative(),
  badReference: z.number().int().nonnegative(),
  unrelatedItem: z.number().int().nonnegative().optional(),
  badRole: z.number().int().nonnegative(),
  applied: z.number().int().nonnegative().optional()
}).strict()

export const ChapterAnalysisViewSchema: z.ZodType<ChapterAnalysisView> = z
  .object({
    chapterId: ExtractionIdSchema,
    revisionId: ExtractionIdSchema,
    status: AnalysisStatusSchema,
    extractionRunId: ExtractionIdSchema.nullable(),
    quality: ExtractionQualitySchema.optional(),
    candidates: z
      .object({
        total: z.number().int().nonnegative(),
        pending: z.number().int().nonnegative(),
        accepted: z.number().int().nonnegative(),
        rejected: z.number().int().nonnegative()
      })
      .strict(),
    issues: z.array(L0IssueSchema),
    chapterTime: ChapterTimeSchema.nullable()
  })
  .strict()

// ---------------------------------------------------------------------------
// Chapter review and candidate resolution (M4)
// ---------------------------------------------------------------------------

/** Strict model-output contract: advisory issues only, verbatim quote or null. */
export const L1IssuePayloadSchema: z.ZodType<L1IssuePayload> = z
  .object({
    severity: L1SeveritySchema,
    category: L1CategorySchema,
    title: z.string().min(1),
    description: z.string(),
    suggestion: z.string(),
    anchorQuote: z.string().max(300).nullable(),
    confidence: z.number().min(0).max(1)
  })
  .strict()

export const L1ReviewSchema: z.ZodType<L1Review> = z
  .object({
    issues: z.array(L1IssuePayloadSchema)
  })
  .strict()

export const ReviewIssueViewSchema: z.ZodType<ReviewIssueView> = z
  .object({
    id: ExtractionIdSchema,
    runId: ExtractionIdSchema,
    layer: ReviewIssueLayerSchema,
    severity: ReviewIssueSeveritySchema,
    category: ReviewIssueCategorySchema,
    title: z.string().min(1),
    description: z.string(),
    suggestion: z.string(),
    anchorQuote: z.string().nullable(),
    status: ReviewIssueStatusSchema,
    dedupKey: z.string(),
    resolutionReason: z.string().nullable(),
    exceptionId: ExtractionIdSchema.nullable(),
    exceptionScope: ConsistencyExceptionScopeSchema.nullable(),
    createdAt: z.string()
  })
  .strict()

export const L1ContextTrimDroppedSchema: z.ZodType<L1ContextTrimDropped> = z
  .object({
    recentSummaries: z.number().int().nonnegative(),
    foreshadows: z.number().int().nonnegative(),
    claims: z.number().int().nonnegative(),
    knowledge: z.number().int().nonnegative(),
    worldFacts: z.number().int().nonnegative(),
    anchors: z.number().int().nonnegative(),
    styleProfile: z.boolean()
  })
  .strict()

export const L1ContextTrimDroppedItemsSchema: z.ZodType<L1ContextTrimDroppedItems> = z
  .object({
    recentSummaries: z.array(z.string()),
    foreshadows: z.array(z.string()),
    claims: z.array(z.string()),
    knowledge: z.array(z.string()),
    worldFacts: z.array(z.string()),
    anchors: z.array(z.string())
  })
  .strict()

export const L1ContextTrimViewSchema: z.ZodType<L1ContextTrimView> = z
  .object({
    budgetTokens: z.number().int().nonnegative(),
    estimatedTokens: z.number().int().nonnegative(),
    trimmed: z.boolean(),
    dropped: L1ContextTrimDroppedSchema,
    droppedItems: L1ContextTrimDroppedItemsSchema.optional()
  })
  .strict()

export const ReviewRunViewSchema: z.ZodType<ReviewRunView> = z
  .object({
    id: ExtractionIdSchema,
    layer: ReviewLayerSchema,
    status: ReviewRunStatusSchema,
    model: z.string().nullable(),
    promptVersionId: z.string().nullable(),
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    createdAt: z.string(),
    finishedAt: z.string().nullable(),
    contextTrim: L1ContextTrimViewSchema.nullable()
  })
  .strict()

export const CandidateViewSchema: z.ZodType<CandidateView> = z
  .object({
    indexed: z.boolean().optional(),
    id: ExtractionIdSchema,
    kind: CandidateKindSchema,
    payload: ExtractionCandidateSchema,
    confidence: z.number().min(0).max(1),
    sourceQuote: z.string().nullable(),
    status: CandidateStatusSchema,
    createdAt: z.string()
  })
  .strict()

export const UsageFeatureSummarySchema: z.ZodType<UsageFeatureSummary> = z
  .object({
    unpricedCalls: z.number().int().nonnegative().optional(),
    feature: UsageFeatureSchema,
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    costEstimate: z.number().nonnegative()
  })
  .strict()

export const UsageSummarySchema: z.ZodType<UsageSummary> = z
  .object({
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    cachedTokens: z.number().int().nonnegative(),
    costEstimate: z.number().nonnegative(),
    byFeature: z.array(UsageFeatureSummarySchema)
  })
  .strict()

export const ChapterReviewViewSchema: z.ZodType<ChapterReviewView> = z
  .object({
    chapterId: ExtractionIdSchema,
    revisionId: ExtractionIdSchema.nullable(),
    runs: z.array(ReviewRunViewSchema),
    issues: z.array(ReviewIssueViewSchema),
    candidates: z.array(CandidateViewSchema),
    entityNames: z.record(z.string(), z.string()).optional(),
    context: ChapterContextPreviewSchema.nullable(),
    usage: UsageSummarySchema
  })
  .strict()

// ---------------------------------------------------------------------------
// Revision, impact, and fact overrides (M5)
// ---------------------------------------------------------------------------

export const ImpactEvidenceViewSchema: z.ZodType<ImpactEvidenceView> = z
  .object({
    id: ExtractionIdSchema,
    evidenceType: ImpactEvidenceTypeSchema,
    evidenceId: ExtractionIdSchema.nullable(),
    quote: z.string().nullable()
  })
  .strict()

export const ImpactItemViewSchema: z.ZodType<ImpactItemView> = z
  .object({
    id: ExtractionIdSchema,
    changeSetId: ExtractionIdSchema,
    targetType: ImpactTargetTypeSchema,
    targetId: ExtractionIdSchema,
    targetChapterId: ExtractionIdSchema.nullable(),
    targetChapterTitle: z.string().nullable(),
    targetChapterStatus: ChapterStatusSchema.nullable(),
    severity: ImpactSeveritySchema,
    reason: z.string(),
    suggestedFix: z.string(),
    autoFixable: z.boolean(),
    status: ImpactStatusSchema,
    resolutionReason: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    evidence: z.array(ImpactEvidenceViewSchema)
  })
  .strict()

export const ChangeSetViewSchema: z.ZodType<ChangeSetView> = z
  .object({
    id: ExtractionIdSchema,
    scope: ChangeSetScopeSchema,
    targetId: ExtractionIdSchema,
    targetTitle: z.string().nullable(),
    baseRevisionId: ExtractionIdSchema.nullable(),
    newRevisionId: ExtractionIdSchema.nullable(),
    status: ChangeSetStatusSchema,
    summary: z.string(),
    createdAt: z.string(),
    appliedAt: z.string().nullable(),
    counts: z
      .object({
        total: z.number().int().nonnegative(),
        pending: z.number().int().nonnegative(),
        applied: z.number().int().nonnegative(),
        dismissed: z.number().int().nonnegative(),
        exception: z.number().int().nonnegative()
      })
      .strict()
  })
  .strict()

export const StaleChapterViewSchema: z.ZodType<StaleChapterView> = z
  .object({
    chapterId: ExtractionIdSchema,
    order: z.number().int().positive(),
    title: z.string().min(1),
    staleSince: z.string().nullable(),
    pendingImpacts: z.number().int().nonnegative(),
    maxSeverity: ImpactSeveritySchema.nullable()
  })
  .strict()

export const ConsistencyOverviewSchema: z.ZodType<ConsistencyOverview> = z
  .object({
    ledgerVersion: z.number().int().nonnegative(),
    staleChapters: z.array(StaleChapterViewSchema),
    changeSets: z.array(ChangeSetViewSchema),
    impactItems: z.array(ImpactItemViewSchema)
  })
  .strict()

export const ImpactPreviewEvidenceSchema: z.ZodType<ImpactPreviewEvidence> = z
  .object({
    evidenceType: ImpactEvidenceTypeSchema,
    evidenceId: ExtractionIdSchema.nullable(),
    quote: z.string().nullable()
  })
  .strict()

export const ImpactPreviewItemSchema: z.ZodType<ImpactPreviewItem> = z
  .object({
    targetChapterId: ExtractionIdSchema,
    targetChapterTitle: z.string().min(1),
    targetChapterOrder: z.number().int().positive(),
    severity: ImpactSeveritySchema,
    reason: z.string(),
    suggestedFix: z.string(),
    evidence: z.array(ImpactPreviewEvidenceSchema)
  })
  .strict()

export const ImpactPreviewSchema: z.ZodType<ImpactPreview> = z
  .object({
    chapterId: ExtractionIdSchema,
    revisionId: ExtractionIdSchema,
    summary: z.string(),
    items: z.array(ImpactPreviewItemSchema)
  })
  .strict()

export const ChapterFactViewSchema: z.ZodType<ChapterFactView> = z
  .object({
    id: ExtractionIdSchema,
    // Empty means a world-level fact (subject_id NULL in storage).
    subjectId: z.string(),
    subjectName: z.string().min(1),
    predicate: FactPredicateSchema,
    objectId: ExtractionIdSchema.nullable(),
    objectName: z.string().nullable(),
    value: z.string().nullable(),
    truthStatus: TruthStatusSchema,
    narrativeMode: NarrativeModeSchema,
    validFromTick: z.number().int().nullable(),
    validToTick: z.number().int().nullable(),
    timePrecision: TimePrecisionSchema,
    quote: z.string().nullable(),
    createdAt: z.string()
  })
  .strict()

export const FactOverridePayloadSchema: z.ZodType<FactOverridePayload> = z
  .object({
    subjectId: ExtractionIdSchema.optional(),
    predicate: FactPredicateSchema.optional(),
    objectId: ExtractionIdSchema.nullable().optional(),
    value: z.string().nullable().optional(),
    validFromTick: z.number().int().nullable().optional(),
    validToTick: z.number().int().nullable().optional(),
    timePrecision: TimePrecisionSchema.optional(),
    truthStatus: TruthStatusSchema.optional(),
    narrativeMode: NarrativeModeSchema.optional()
  })
  .strict()

export const FactOverrideViewSchema: z.ZodType<FactOverrideView> = z
  .object({
    id: ExtractionIdSchema,
    chapterId: ExtractionIdSchema,
    revisionId: ExtractionIdSchema.nullable(),
    targetFactId: ExtractionIdSchema.nullable(),
    matchKey: z.string(),
    action: FactOverrideActionSchema,
    payload: FactOverridePayloadSchema.nullable(),
    scope: FactOverrideScopeSchema,
    reason: z.string(),
    status: FactOverrideStatusSchema,
    createdAt: z.string(),
    updatedAt: z.string()
  })
  .strict()

export const ChapterFactsViewSchema: z.ZodType<ChapterFactsView> = z
  .object({
    chapterId: ExtractionIdSchema,
    canonRevisionId: ExtractionIdSchema.nullable(),
    editable: z.boolean(),
    facts: z.array(ChapterFactViewSchema),
    overrides: z.array(FactOverrideViewSchema),
    entities: z.array(
      z
        .object({
          id: ExtractionIdSchema,
          name: z.string().min(1),
          type: EntityTypeSchema
        })
        .strict()
    )
  })
  .strict()

type FactCorrectionActionFields = {
  action: FactOverrideAction
  factId?: string
  patch?: FactOverridePayload
  assertion?: FactOverridePayload
}

/** Shared action-specific validation for author requests and Story Doctor proposals. */
function addFactCorrectionActionIssues(
  value: FactCorrectionActionFields,
  ctx: z.RefinementCtx
): void {
  if (value.action === 'suppress') {
    if (value.factId === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '抑制事实需要提供 factId',
        path: ['factId']
      })
    }
    if (value.patch !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '抑制事实不需要 patch',
        path: ['patch']
      })
    }
    if (value.assertion !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '抑制事实不需要 assertion',
        path: ['assertion']
      })
    }
    return
  }
  if (value.action === 'replace') {
    if (value.factId === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '替换事实需要提供 factId',
        path: ['factId']
      })
    }
    if (value.patch === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '替换事实需要提供 patch',
        path: ['patch']
      })
    }
    if (value.assertion !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '替换事实不需要 assertion',
        path: ['assertion']
      })
    }
    return
  }
  if (value.assertion === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: '补充事实需要提供 assertion',
      path: ['assertion']
    })
  }
  if (value.factId !== undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: '补充事实不需要 factId',
      path: ['factId']
    })
  }
  if (value.patch !== undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: '补充事实不需要 patch',
      path: ['patch']
    })
  }
}

// R16-style boundary: reason length is bounded here, but blank reasons reach
// the repository so its Chinese `修正理由不能为空` error can surface.
export const FactCorrectionRequestSchema: z.ZodType<FactCorrectionRequest> = z
  .object({
    chapterId: ExtractionIdSchema,
    action: FactOverrideActionSchema,
    factId: ExtractionIdSchema.optional(),
    patch: FactOverridePayloadSchema.optional(),
    assertion: FactOverridePayloadSchema.optional(),
    reason: z.string().max(1000)
  })
  .strict()
  .superRefine((request, ctx) => addFactCorrectionActionIssues(request, ctx))

// ---------------------------------------------------------------------------
// Style profiles, review inbox, and exports (M6)
// ---------------------------------------------------------------------------

/** Strict L2/L3 model-output contract: advisory issues with an optional chapter order. */
export const LongReviewIssuePayloadSchema: z.ZodType<LongReviewIssuePayload> = z
  .object({
    severity: L1SeveritySchema,
    category: L1CategorySchema,
    title: z.string().min(1),
    description: z.string(),
    suggestion: z.string(),
    chapterOrder: z.number().int().positive().nullable(),
    confidence: z.number().min(0).max(1)
  })
  .strict()

export const L2ReviewSchema: z.ZodType<L2Review> = z
  .object({
    issues: z.array(LongReviewIssuePayloadSchema)
  })
  .strict()

export const L3ReviewSchema: z.ZodType<L3Review> = z
  .object({
    issues: z.array(LongReviewIssuePayloadSchema)
  })
  .strict()

const StyleProfileTextSchema = z.string().max(500)

export const StyleProfileInputSchema: z.ZodType<StyleProfileInput> = z
  .object({
    name: z.string().trim().min(1).max(100),
    pov: StyleProfileTextSchema,
    tense: StyleProfileTextSchema,
    narrativeDistance: StyleProfileTextSchema,
    tone: StyleProfileTextSchema,
    sentenceRhythm: StyleProfileTextSchema,
    vocabulary: StyleProfileTextSchema,
    dialogueStyle: StyleProfileTextSchema,
    bannedPhrases: z.array(z.string().max(100)).max(50),
    sampleText: z.string().max(4000)
  })
  .strict()

export const StyleProfileViewSchema: z.ZodType<StyleProfileView> = z
  .object({
    id: ExtractionIdSchema,
    scope: StyleProfileScopeSchema,
    entityId: ExtractionIdSchema.nullable(),
    name: z.string().min(1),
    pov: z.string(),
    tense: z.string(),
    narrativeDistance: z.string(),
    tone: z.string(),
    sentenceRhythm: z.string(),
    vocabulary: z.string(),
    dialogueStyle: z.string(),
    bannedPhrases: z.array(z.string()),
    sampleText: z.string(),
    createdAt: z.string(),
    updatedAt: z.string()
  })
  .strict()

export const ProjectReviewIssueViewSchema: z.ZodType<ProjectReviewIssueView> = z
  .object({
    id: ExtractionIdSchema,
    runId: ExtractionIdSchema,
    layer: ReviewLayerSchema,
    severity: ReviewIssueSeveritySchema,
    category: ReviewIssueCategorySchema,
    title: z.string().min(1),
    description: z.string(),
    suggestion: z.string(),
    anchorQuote: z.string().nullable(),
    status: ReviewIssueStatusSchema,
    dedupKey: z.string(),
    resolutionReason: z.string().nullable(),
    exceptionId: ExtractionIdSchema.nullable(),
    exceptionScope: ConsistencyExceptionScopeSchema.nullable(),
    createdAt: z.string(),
    chapterId: ExtractionIdSchema.nullable(),
    chapterTitle: z.string().nullable(),
    volumeId: ExtractionIdSchema.nullable(),
    volumeTitle: z.string().nullable()
  })
  .strict()

export const ProjectReviewRunViewSchema: z.ZodType<ProjectReviewRunView> = z
  .object({
    id: ExtractionIdSchema,
    layer: ReviewLayerSchema,
    scope: ReviewScopeSchema,
    targetId: ExtractionIdSchema,
    targetTitle: z.string().nullable(),
    status: ReviewRunStatusSchema,
    model: z.string().nullable(),
    promptVersionId: z.string().nullable(),
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    createdAt: z.string(),
    finishedAt: z.string().nullable()
  })
  .strict()

export const ReviewInboxVolumeViewSchema: z.ZodType<ReviewInboxVolumeView> = z
  .object({
    id: ExtractionIdSchema,
    title: z.string().min(1),
    order: z.number().int().nonnegative(),
    canonChapterCount: z.number().int().nonnegative()
  })
  .strict()

export const ReviewInboxViewSchema: z.ZodType<ReviewInboxView> = z
  .object({
    issues: z.array(ProjectReviewIssueViewSchema),
    runs: z.array(ProjectReviewRunViewSchema),
    volumes: z.array(ReviewInboxVolumeViewSchema),
    staleChapterCount: z.number().int().nonnegative()
  })
  .strict()

export const ExportResultViewSchema: z.ZodType<ExportResultView> = z
  .object({
    id: ExtractionIdSchema,
    format: ExportFormatSchema,
    path: z.string().min(1),
    status: z.literal('done'),
    createdAt: z.string()
  })
  .strict()

export const ExportRecordViewSchema: z.ZodType<ExportRecordView> = z
  .object({
    id: ExtractionIdSchema,
    projectId: ExtractionIdSchema,
    format: ExportFormatSchema,
    path: z.string().min(1),
    status: ExportRecordStatusSchema,
    error: z.string().nullable(),
    createdAt: z.string()
  })
  .strict()

// ---------------------------------------------------------------------------
// Story Doctor (M7)
// ---------------------------------------------------------------------------

/** Strict model-output correction; reason/explanation are trimmed non-empty copy. */
export const StoryDoctorAiCorrectionSchema: z.ZodType<StoryDoctorAiCorrection> = z
  .object({
    action: FactOverrideActionSchema,
    chapterId: ExtractionIdSchema,
    factId: ExtractionIdSchema.optional(),
    patch: FactOverridePayloadSchema.optional(),
    assertion: FactOverridePayloadSchema.optional(),
    reason: z.string().trim().min(1).max(1000),
    explanation: z.string().trim().min(1).max(1000),
    confidence: z.number().min(0).max(1)
  })
  .strict()
  .superRefine((correction, ctx) => addFactCorrectionActionIssues(correction, ctx))

/** Strict model-output root; empty corrections are allowed for the service's error copy. */
export const StoryDoctorAiResultSchema: z.ZodType<StoryDoctorAiResult> = z
  .object({
    interpretation: z.string().trim().min(1).max(2000),
    corrections: z.array(StoryDoctorAiCorrectionSchema).max(8)
  })
  .strict()

export const StoryDoctorProposalViewSchema: z.ZodType<StoryDoctorProposalView> = z
  .object({
    id: ExtractionIdSchema,
    runId: ExtractionIdSchema,
    chapterId: ExtractionIdSchema,
    chapterTitle: z.string().nullable(),
    chapterOrder: z.number().int().positive().nullable(),
    action: FactOverrideActionSchema,
    targetFactId: ExtractionIdSchema.nullable(),
    targetFactLabel: z.string().nullable(),
    patch: FactOverridePayloadSchema.nullable(),
    assertion: FactOverridePayloadSchema.nullable(),
    reason: z.string(),
    explanation: z.string(),
    confidence: z.number().min(0).max(1),
    status: StoryDoctorCorrectionStatusSchema,
    overrideId: ExtractionIdSchema.nullable(),
    changeSetId: ExtractionIdSchema.nullable(),
    createdAt: z.string(),
    resolvedAt: z.string().nullable()
  })
  .strict()

const StoryDoctorRunSummaryShape = {
  id: ExtractionIdSchema,
  message: z.string(),
  interpretation: z.string(),
  status: StoryDoctorRunStatusSchema,
  model: z.string().nullable(),
  promptVersionId: z.string().nullable(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  proposalCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  resolvedAt: z.string().nullable()
}

export const StoryDoctorRunSummaryViewSchema: z.ZodType<StoryDoctorRunSummaryView> = z
  .object(StoryDoctorRunSummaryShape)
  .strict()

export const StoryDoctorRunDetailViewSchema: z.ZodType<StoryDoctorRunDetailView> = z
  .object({
    ...StoryDoctorRunSummaryShape,
    proposals: z.array(StoryDoctorProposalViewSchema),
    impacts: z.array(ImpactPreviewItemSchema)
  })
  .strict()

export const StoryDoctorBatchInputSchema: z.ZodType<StoryDoctorBatchInput> = z
  .object({
    runIds: z.array(z.string().min(1)).min(1).max(50),
    action: z.enum(STORY_DOCTOR_BATCH_ACTIONS)
  })
  .strict()

// ---------------------------------------------------------------------------
// AI settings
// ---------------------------------------------------------------------------

/** Base URL accepted by the main boundary: HTTP(S) only, matching the docs. */
const HttpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine(
    (value) => {
      try {
        const { protocol } = new URL(value)
        return protocol === 'http:' || protocol === 'https:'
      } catch {
        return false
      }
    },
    { message: 'Base URL 必须使用 http 或 https' }
  )

export const AiProviderInputSchema: z.ZodType<AiProviderInput> = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    protocol: AiProtocolSchema,
    baseUrl: HttpUrlSchema,
    apiKey: z.string().min(1),
    defaultModel: z.string().min(1)
  })
  .strict()

export const AiSettingsInputSchema: z.ZodType<AiSettingsInput> = z
  .object({
    provider: AiProviderInputSchema,
    defaultProviderId: z.string().min(1).optional()
  })
  .strict()

export const AiProviderViewSchema: z.ZodType<AiProviderView> = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    protocol: AiProtocolSchema,
    baseUrl: z.string(),
    defaultModel: z.string(),
    enabled: z.boolean(),
    hasKey: z.boolean(),
    keyMask: z.string().nullable()
  })
  .strict()

export const AiSettingsViewSchema: z.ZodType<AiSettingsView> = z
  .object({
    providers: z.array(AiProviderViewSchema),
    defaultProviderId: z.string().min(1).nullable()
  })
  .strict()

// ---------------------------------------------------------------------------
// Jobs and IPC results
// ---------------------------------------------------------------------------

export const JobRecordSchema: z.ZodType<JobRecord> = z
  .object({
    id: z.string().min(1),
    type: z.string().min(1),
    status: JobStatusSchema,
    progress: z.number().min(0).max(1),
    inputJson: z.string().optional(),
    outputJson: z.string().optional(),
    error: z.string().optional(),
    createdAt: z.string(),
    startedAt: z.string().optional(),
    finishedAt: z.string().optional()
  })
  .strict()

export function IpcResultSchema<T>(dataSchema: z.ZodType<T>) {
  return z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), data: dataSchema }).strict(),
    z
      .object({
        ok: z.literal(false),
        error: z.object({ code: z.string(), message: z.string() }).strict()
      })
      .strict()
  ])
}

// ---------------------------------------------------------------------------
// Import and path picker (M8)
// ---------------------------------------------------------------------------

export const ManuscriptChapterPreviewSchema: z.ZodType<ManuscriptChapterPreview> = z
  .object({
    title: z.string().min(1),
    wordCount: z.number().int().nonnegative()
  })
  .strict()

export const ManuscriptPreviewViewSchema: z.ZodType<ManuscriptPreviewView> = z
  .object({
    suggestedTitle: z.string().min(1).max(100),
    chapters: z.array(ManuscriptChapterPreviewSchema),
    totalWords: z.number().int().nonnegative(),
    previewId: z.string().length(64).optional(),
    sourceKind: z.enum(['file', 'folder'])
  })
  .strict()

/** `title`/`genre` stay untrimmed here so the service can trim and validate them. */
export const ImportManuscriptInputSchema: z.ZodType<ImportManuscriptInput> = z
  .object({
    previewId: z.string().length(64).optional(),
    order: z.array(z.number().int().nonnegative()).optional(),
    path: z.string().trim().min(1).max(4096),
    title: z.string().max(100).optional(),
    genre: z.string().max(50).nullable().optional()
  })
  .strict()

export const ImportFolderInputSchema: z.ZodType<ImportFolderInput> = z
  .object({
    sourcePath: z.string().trim().min(1).max(4096)
  })
  .strict()

export const PickPathInputSchema: z.ZodType<PickPathInput> = z
  .object({
    kind: z.enum(['folder', 'file', 'archive'])
  })
  .strict()

// ---------------------------------------------------------------------------
// Backups and project archives (M9)
// ---------------------------------------------------------------------------

export const BackupReasonSchema = z.enum(BACKUP_REASONS)

export const BackupViewSchema: z.ZodType<BackupView> = z
  .object({
    id: z.string().min(1),
    projectId: z.string().min(1),
    path: z.string().min(1),
    fileName: z.string().min(1),
    reason: BackupReasonSchema,
    schemaVersion: z.number().int().nonnegative(),
    sizeBytes: z.number().int().nonnegative(),
    createdAt: z.string(),
    exists: z.boolean(),
    pinned: z.boolean()
  })
  .strict()

export const BackupListViewSchema: z.ZodType<BackupListView> = z
  .object({
    backups: z.array(BackupViewSchema),
    retention: z.number().int().min(1).max(50)
  })
  .strict()

export const ExportArchiveInputSchema: z.ZodType<ExportArchiveInput> = z
  .object({
    destinationDir: z.string().trim().min(1).max(4096)
  })
  .strict()

export const ImportArchiveInputSchema: z.ZodType<ImportArchiveInput> = z
  .object({
    path: z.string().trim().min(1).max(4096)
  })
  .strict()

export const ProjectArchiveViewSchema: z.ZodType<ProjectArchiveView> = z
  .object({
    path: z.string().min(1),
    sizeBytes: z.number().int().nonnegative()
  })
  .strict()

export const SetBackupRetentionInputSchema: z.ZodType<SetBackupRetentionInput> = z
  .object({
    retention: z.number().int().min(1).max(50)
  })
  .strict()

export const SetBackupPinnedInputSchema: z.ZodType<SetBackupPinnedInput> = z
  .object({
    backupId: z.string().min(1),
    pinned: z.boolean()
  })
  .strict()

export const BackupAutoBackupViewSchema: z.ZodType<BackupAutoBackupView> = z
  .object({
    autoBackup: z.boolean(),
    dailyIntervalDays: z.number().int().min(1).max(30)
  })
  .strict()

export const SetBackupAutoBackupInputSchema: z.ZodType<SetBackupAutoBackupInput> = z
  .object({
    autoBackup: z.boolean(),
    dailyIntervalDays: z.number().int().min(1).max(30)
  })
  .strict()

export const PdfLayoutOptionsSchema: z.ZodType<PdfLayoutOptions> = z
  .object({
    paper: z.enum(PDF_PAPERS).optional(),
    orientation: z.enum(PDF_ORIENTATIONS).optional(),
    bodyFontSize: z.number().int().min(10).max(18),
    marginX: z.number().int().min(40).max(100),
    marginY: z.number().int().min(40).max(120)
  })
  .strict()

export const ExportSnapshotInputSchema: z.ZodType<ExportSnapshotInput> = z
  .object({
    format: ExportFormatSchema,
    pdfLayout: PdfLayoutOptionsSchema.optional()
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.pdfLayout !== undefined && value.format !== 'pdf') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'PDF 版式仅适用于 PDF 导出',
        path: ['pdfLayout']
      })
    }
  })

export const RestoreAuditViewSchema: z.ZodType<RestoreAuditView> = z
  .object({
    id: z.string().min(1),
    projectId: z.string().min(1),
    backupId: z.string().min(1),
    backupReason: BackupReasonSchema,
    backupFileName: z.string().min(1),
    backupCreatedAt: z.string(),
    preRestoreBackupId: z.string().min(1).nullable(),
    restoredAt: z.string()
  })
  .strict()

// ---------------------------------------------------------------------------
// Cost, budgets, and multi-provider management (M11)
// ---------------------------------------------------------------------------

const MAX_MODEL_PRICE_SCHEMA = 1_000_000
const MAX_BUDGET_AMOUNT_SCHEMA = 1_000_000_000
const ModelNameSchema = z.string().trim().min(1).max(100)
const ModelPriceNumberSchema = z.number().finite().min(0).max(MAX_MODEL_PRICE_SCHEMA)
const BudgetAmountSchema = z.number().finite().min(0).max(MAX_BUDGET_AMOUNT_SCHEMA)
const BudgetTokenLimitSchema = z.number().int().min(0).max(MAX_BUDGET_AMOUNT_SCHEMA)

export const BudgetEnforcementSchema = z.enum(BUDGET_ENFORCEMENTS)

export const ModelPriceViewSchema: z.ZodType<ModelPriceView> = z
  .object({
    model: ModelNameSchema,
    inputPerMillion: ModelPriceNumberSchema,
    outputPerMillion: ModelPriceNumberSchema,
    cachedInputPerMillion: ModelPriceNumberSchema.nullable()
  })
  .strict()

export const SaveModelPriceInputSchema: z.ZodType<SaveModelPriceInput> = z
  .object({
    model: ModelNameSchema,
    inputPerMillion: ModelPriceNumberSchema,
    outputPerMillion: ModelPriceNumberSchema,
    cachedInputPerMillion: ModelPriceNumberSchema.nullable().optional()
  })
  .strict()

export const DeleteModelPriceInputSchema: z.ZodType<DeleteModelPriceInput> = z
  .object({
    model: ModelNameSchema
  })
  .strict()

export const AiRoutingFeatureSchema = z.enum(AI_ROUTING_FEATURES)

export const AiFeatureModelViewSchema: z.ZodType<AiFeatureModelView> = z
  .object({
    feature: AiRoutingFeatureSchema,
    model: z.string().trim().min(1).max(100).nullable()
  })
  .strict()

export const SetAiFeatureModelInputSchema: z.ZodType<SetAiFeatureModelInput> = z
  .object({
    feature: AiRoutingFeatureSchema,
    model: z.string().trim().min(1).max(100).nullable()
  })
  .strict()

export const ProjectFeatureModelViewSchema: z.ZodType<ProjectFeatureModelView> = z
  .object({
    feature: AiRoutingFeatureSchema,
    globalModel: z.string().trim().min(1).max(100).nullable(),
    projectModel: z.string().trim().min(1).max(100).nullable()
  })
  .strict()

const RetryCountSchema = z.number().int().min(0).max(5)

export const ProjectProviderViewSchema: z.ZodType<ProjectProviderView> = z
  .object({
    projectProviderId: z.string().trim().min(1).max(100).nullable(),
    effectiveProviderId: z.string().trim().min(1).max(100).nullable()
  })
  .strict()

export const SetProjectProviderInputSchema: z.ZodType<SetProjectProviderInput> = z
  .object({
    providerId: z.string().trim().min(1).max(100).nullable()
  })
  .strict()

export const AiRetryPolicyViewSchema: z.ZodType<AiRetryPolicyView> = z
  .object({
    maxRetries: RetryCountSchema
  })
  .strict()

export const SetAiRetryPolicyInputSchema: z.ZodType<SetAiRetryPolicyInput> = z
  .object({
    maxRetries: RetryCountSchema
  })
  .strict()

const L1ContextBudgetTokensSchema = z.number().int().min(1000).max(100_000)

export const L1ContextBudgetViewSchema: z.ZodType<L1ContextBudgetView> = z
  .object({
    budgetTokens: L1ContextBudgetTokensSchema
  })
  .strict()

export const SetL1ContextBudgetInputSchema: z.ZodType<SetL1ContextBudgetInput> = z
  .object({
    budgetTokens: L1ContextBudgetTokensSchema
  })
  .strict()

export const AiProviderIdInputSchema: z.ZodType<AiProviderIdInput> = z
  .object({
    providerId: z.string().min(1)
  })
  .strict()

export const AiSetProviderEnabledInputSchema: z.ZodType<AiSetProviderEnabledInput> = z
  .object({
    providerId: z.string().min(1),
    enabled: z.boolean()
  })
  .strict()

export const GlobalBudgetViewSchema: z.ZodType<GlobalBudgetView> = z
  .object({
    libraryMonthlyLimit: BudgetAmountSchema.nullable().optional(),
    monthlyLimit: BudgetAmountSchema.nullable(),
    monthlyTokenLimit: BudgetTokenLimitSchema.nullable(),
    enforcement: BudgetEnforcementSchema
  })
  .strict()

export const GlobalBudgetInputSchema: z.ZodType<GlobalBudgetInput> = z
  .object({
    libraryMonthlyLimit: BudgetAmountSchema.nullable().optional(),
    monthlyLimit: BudgetAmountSchema.nullable(),
    monthlyTokenLimit: BudgetTokenLimitSchema.nullable(),
    enforcement: BudgetEnforcementSchema
  })
  .strict()

export const SaveProjectBudgetInputSchema: z.ZodType<SaveProjectBudgetInput> = z
  .object({
    monthlyLimit: BudgetAmountSchema.nullable(),
    monthlyTokenLimit: BudgetTokenLimitSchema.nullable()
  })
  .strict()

export const BudgetFeatureCostSchema: z.ZodType<BudgetFeatureCost> = z
  .object({
    unpricedCalls: z.number().int().nonnegative().optional(),
    feature: UsageFeatureSchema,
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    cachedTokens: z.number().int().nonnegative(),
    costEstimate: z.number().nonnegative()
  })
  .strict()

export const BudgetActivitySchema: z.ZodType<BudgetActivity> = z.object({
  month: z.string(),
  limit: BudgetAmountSchema.nullable(),
  spent: z.number().nonnegative(),
  held: z.number().nonnegative(),
  unpriced: z.number().int().nonnegative(),
  attempts: z.array(z.object({
    projectName: z.string().nullable(),
    quote: z.number().nonnegative().nullable(),
    cachedTokens: z.number().int().nonnegative().nullable(),
    id: z.string(), createdAt: z.string(), feature: UsageFeatureSchema,
    providerId: z.string().nullable(), model: z.string(), kind: z.string(), outcome: z.string(),
    inputTokens: z.number().nonnegative().nullable(), outputTokens: z.number().nonnegative().nullable(),
    cost: z.number().nonnegative().nullable(), held: z.number().nonnegative().nullable()
  }).strict())
}).strict()

export const BudgetOverviewViewSchema: z.ZodType<BudgetOverviewView> = z
  .object({
    currency: z.literal('CNY'),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    projectSpent: z.number().nonnegative(),
    globalSpent: z.number().nonnegative(),
    projectLimitOverride: BudgetAmountSchema.nullable(),
    globalMonthlyLimit: BudgetAmountSchema.nullable(),
    effectiveLimit: BudgetAmountSchema.nullable(),
    tokensUsed: z.number().int().nonnegative(),
    projectTokenLimitOverride: BudgetTokenLimitSchema.nullable(),
    globalMonthlyTokenLimit: BudgetTokenLimitSchema.nullable(),
    effectiveTokenLimit: BudgetTokenLimitSchema.nullable(),
    enforcement: BudgetEnforcementSchema,
    overBudget: z.boolean(),
    overTokenLimit: z.boolean(),
    unpricedCalls: z.number().int().nonnegative(),
    byFeature: z.array(BudgetFeatureCostSchema)
  })
  .strict()

// ---------------------------------------------------------------------------
// M14 bulk inbox dismissal
// ---------------------------------------------------------------------------

export const DismissInboxManyInputSchema: z.ZodType<DismissInboxManyInput> = z
  .object({
    issueIds: z.array(z.string().min(1)).min(1).max(500),
    reason: z.string().max(1000)
  })
  .strict()
