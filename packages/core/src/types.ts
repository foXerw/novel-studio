import type {
  AiProtocol,
  AnchorHardness,
  AnchorStatus,
  AnchorType,
  BibleEntryStatus,
  ChapterConsistencyStatus,
  ChapterNarratorType,
  ChapterRevisionSource,
  ChapterRevisionStatus,
  ChapterStatus,
  DraftBibleKind,
  EntityStatus,
  EntityType,
  JobStatus,
  PermissionMode,
  PlanItemStatus,
  PlanLevel,
  ProjectStatus,
  ReviewPreset
} from './enums'

export interface ProjectCreateInput {
  title: string
  genre?: string
  targetLength?: number
  permissionMode: PermissionMode
  reviewPreset: ReviewPreset
}

export interface ProjectSummary {
  id: string
  name: string
  genre: string | null
  status: ProjectStatus
  folderPath: string
  wordCount: number
  chapterCount: number
  lastOpenedAt: string | null
  createdAt: string
  pinned: boolean
}

/** Application identity exposed to the renderer through `app:getInfo`. */
export interface AppInfo {
  version: string
  platform: string
  workspaceDir: string
}

/** Human-readable `project.json` manifest written inside each project folder. */
export interface ProjectManifest {
  schemaVersion: number
  projectId: string
  title: string
  genre: string | null
  premise: string
  createdAt: string
  appVersion?: string
  cover?: string
}

export interface BlueprintDirection {
  id: string
  title: string
  tone: string
  summary: string
}

export interface BlueprintAnchorInput {
  title: string
  description: string
  type: AnchorType
  hardness: AnchorHardness
}

export interface BlueprintIntake {
  premise: string
  anchors: BlueprintAnchorInput[]
  gaps: string[]
  directions: BlueprintDirection[]
}

export interface DraftEntity {
  key: string
  type: EntityType
  name: string
  aliases: string[]
  summary: string
}

export interface DraftBibleEntry {
  entityKey: string | null
  kind: DraftBibleKind
  title: string
  content: string
}

export interface DraftAnchor {
  title: string
  description: string
  type: AnchorType
  hardness: AnchorHardness
  targetChapterStart?: number
  targetChapterEnd?: number
}

export interface DraftPlanItem {
  key: string
  level: PlanLevel
  title: string
  summary: string
  beats: string[]
  children: DraftPlanItem[]
}

export interface StoryContract {
  genre: string
  tone: string
  themes: string[]
  audience: string
  endingDirection: string
}

export interface BlueprintDraft {
  premise: string
  storyContract: StoryContract
  entities: DraftEntity[]
  bibleEntries: DraftBibleEntry[]
  anchors: DraftAnchor[]
  plan: DraftPlanItem[]
}

/** Persisted entity row (M1 project database). */
export interface EntityRow {
  id: string
  type: EntityType
  name: string
  aliases: string[]
  summary: string
  status: EntityStatus
  createdAt: string
  updatedAt: string
}

/** Persisted Bible entry row (M1 project database). */
export interface BibleEntryRow {
  id: string
  entityId: string | null
  kind: DraftBibleEntry['kind']
  title: string
  content: string
  status: BibleEntryStatus
  createdAt: string
  updatedAt: string
}

/** Persisted anchor row (M1 project database). */
export interface AnchorRow {
  id: string
  title: string
  description: string
  type: AnchorType
  hardness: AnchorHardness
  status: AnchorStatus
  approvedAt: string | null
  createdAt: string
  updatedAt: string
}

/** Persisted plan item row (M1 project database). */
export interface PlanItemRow {
  id: string
  parentId: string | null
  level: PlanLevel
  title: string
  summary: string
  beats: string[]
  status: PlanItemStatus
  order: number
  createdAt: string
  updatedAt: string
}

/** Fully hydrated blueprint as consumed by the review UI. */
export interface BlueprintView {
  premise: string
  storyContract: BlueprintDraft['storyContract']
  entities: EntityRow[]
  bibleEntries: BibleEntryRow[]
  anchors: AnchorRow[]
  planItems: PlanItemRow[]
  mustAnchorCount: number
  approvedMustAnchorCount: number
  approved: boolean
}

// ---------------------------------------------------------------------------
// Chapters
// ---------------------------------------------------------------------------

/** Approved chapter plan item as shown beside the chapter body. */
export interface ChapterPlan {
  id: string
  title: string
  summary: string
  beats: string[]
}

/** One row in the studio chapter tree, grouped by volume. */
export interface ChapterListItem {
  id: string
  volumeId: string | null
  volumeTitle: string | null
  order: number
  title: string
  status: ChapterStatus
  wordCount: number
}

/** Persisted `chapter_revisions` row prepared for the renderer. */
export interface ChapterRevisionView {
  id: string
  chapterId: string
  revisionNo: number
  parentRevisionId: string | null
  rootRevisionId: string | null
  content: string
  format: string
  source: ChapterRevisionSource
  model: string | null
  promptVersionId: string | null
  status: ChapterRevisionStatus
  wordCount: number
  diffSummary: string | null
  createdAt: string
  approvedAt: string | null
}

/** Chapter header state exposed by `chapters.get`. */
export interface ChapterDetail {
  id: string
  volumeId: string | null
  volumeTitle: string | null
  arcId: string | null
  order: number
  title: string
  status: ChapterStatus
  canonRevisionId: string | null
  consistencyStatus: ChapterConsistencyStatus
  staleSince: string | null
  verifiedLedgerVersion: number | null
  povEntityId: string | null
  narratorType: ChapterNarratorType
  storyTimeStartTick: number | null
  storyTimeEndTick: number | null
  storyTimeLabel: string | null
  targetWordCount: number | null
  wordCount: number
  summaryId: string | null
  createdAt: string
  updatedAt: string
}

/** Fully hydrated chapter as consumed by the studio and editor. */
export interface ChapterView {
  chapter: ChapterDetail
  plan: ChapterPlan
  revision: ChapterRevisionView | null
  summary: string | null
}

/** Structured AI output for one chapter draft. */
export interface ChapterDraft {
  content: string
  summary: string
}

/** One labeled piece of the assembled generation context. */
export interface ChapterContextSection {
  id: string
  label: string
  content: string
  estimatedTokens: number
  included: boolean
}

/** Budgeted context preview shown before generation and sent to the prompt builder. */
export interface ChapterContextPreview {
  sections: ChapterContextSection[]
  totalEstimatedTokens: number
  budgetTokens: number
  droppedFor: string[]
}

export interface ChapterGenerateInput {
  chapterId: string
  instruction?: string
}

export interface ChapterUpdateDraftInput {
  chapterId: string
  revisionId: string
  content: string
}

export interface ChapterCommitInput {
  chapterId: string
  revisionId: string
}

/** Input for saving an AI provider. The plaintext key never leaves the main process. */
export interface AiProviderInput {
  id: string
  name: string
  protocol: AiProtocol
  baseUrl: string
  apiKey: string
  defaultModel: string
}

export interface AiSettingsInput {
  provider: AiProviderInput
  defaultProviderId?: string
}

/** Masked provider view returned to the renderer: never includes the plaintext key. */
export interface AiProviderView {
  id: string
  name: string
  protocol: AiProtocol
  baseUrl: string
  defaultModel: string
  enabled: boolean
  hasKey: boolean
  keyMask: string | null
}

export interface AiSettingsView {
  providers: AiProviderView[]
  defaultProviderId: string | null
}

/** Result of probing a configured provider; display copy is Chinese. */
export interface AiConnectionTestResult {
  ok: boolean
  message: string
}

export interface JobRecord {
  id: string
  type: string
  status: JobStatus
  progress: number
  inputJson?: string
  outputJson?: string
  error?: string
  createdAt: string
  startedAt?: string
  finishedAt?: string
}
