import { z } from 'zod'
import {
  AI_PROTOCOLS,
  ANCHOR_HARDNESSES,
  ANCHOR_STATUSES,
  ANCHOR_TYPES,
  BIBLE_ENTRY_STATUSES,
  CHAPTER_CONSISTENCY_STATUSES,
  CHAPTER_NARRATOR_TYPES,
  CHAPTER_REVISION_SOURCES,
  CHAPTER_REVISION_STATUSES,
  CHAPTER_STATUSES,
  DRAFT_BIBLE_KINDS,
  ENTITY_STATUSES,
  ENTITY_TYPES,
  JOB_STATUSES,
  PERMISSION_MODES,
  PLAN_ITEM_STATUSES,
  PLAN_LEVELS,
  PROJECT_STATUSES,
  REVIEW_PRESETS,
  SUMMARY_STATUSES
} from './enums'
import type {
  AiProviderInput,
  AiProviderView,
  AiSettingsInput,
  AiSettingsView,
  AnchorRow,
  BibleEntryRow,
  BlueprintDraft,
  BlueprintIntake,
  BlueprintView,
  ChapterContextPreview,
  ChapterContextSection,
  ChapterDetail,
  ChapterDraft,
  ChapterListItem,
  ChapterPlan,
  ChapterRevisionView,
  ChapterView,
  DraftAnchor,
  DraftBibleEntry,
  DraftEntity,
  DraftPlanItem,
  EntityRow,
  JobRecord,
  PlanItemRow,
  ProjectCreateInput,
  ProjectManifest,
  ProjectSummary,
  StoryContract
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

export const DraftPlanItemSchema: z.ZodType<DraftPlanItem> = z.lazy(() =>
  z
    .object({
      key: z.string().min(1),
      level: PlanLevelSchema,
      title: z.string().min(1),
      summary: z.string(),
      beats: z.array(z.string()),
      children: z.array(DraftPlanItemSchema)
    })
    .strict()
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
    sections: z.array(ChapterContextSectionSchema),
    totalEstimatedTokens: z.number().int().nonnegative(),
    budgetTokens: z.number().int().positive(),
    droppedFor: z.array(z.string())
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
