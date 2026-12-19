import type {
  AiProtocol,
  AiRoutingFeature,
  AnalysisStatus,
  AnchorHardness,
  AnchorStatus,
  AnchorType,
  BackupReason,
  BibleEntryStatus,
  BudgetEnforcement,
  CandidateKind,
  CandidateStatus,
  ChangeSetScope,
  ChangeSetStatus,
  ChapterConsistencyStatus,
  ChapterNarratorType,
  ChapterRevisionSource,
  ChapterRevisionStatus,
  ChapterStatus,
  ConsistencyExceptionScope,
  DraftBibleKind,
  EntityStatus,
  EntityType,
  ExportFormat,
  ExportRecordStatus,
  FactOverrideAction,
  FactOverrideScope,
  FactOverrideStatus,
  FactPredicate,
  ForeshadowAction,
  ImpactEvidenceType,
  ImpactSeverity,
  ImpactStatus,
  ImpactTargetType,
  JobStatus,
  KnowledgeStatus,
  L0Category,
  L0Severity,
  L1Category,
  L1Severity,
  NarrativeMode,
  PdfOrientation,
  PdfPaper,
  PermissionMode,
  PlanItemStatus,
  PlanLevel,
  ProjectStatus,
  ReviewIssueCategory,
  ReviewIssueLayer,
  ReviewIssueSeverity,
  ReviewIssueStatus,
  ReviewLayer,
  ReviewPreset,
  ReviewRunStatus,
  ReviewScope,
  StoryDoctorBatchAction,
  StoryDoctorCorrectionStatus,
  StoryDoctorRunStatus,
  StyleProfileScope,
  TruthStatus,
  UsageFeature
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
  canonChapterCount?: number
  canonWordCount?: number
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

/** Persisted setup state for a project without a blueprint. */
export interface BlueprintResume {
  seed: string
  attemptId: string | null
  intake: BlueprintIntake | null
  directionId: string | null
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
export interface AnchorWindow {
  targetChapterStart?: number | null
  targetChapterEnd?: number | null
}

export interface AnchorRow extends AnchorWindow {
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
  seed?: string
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
  /** Extraction state for this revision; edits mark a ready analysis `stale`. */
  analysisStatus: AnalysisStatus
  analysisError: string | null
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
  warnings?: string[]
  sections: ChapterContextSection[]
  totalEstimatedTokens: number
  budgetTokens: number
  droppedFor: string[]
}

export interface ChapterGenerateInput {
  /** Explicit confirmation for a new generation when a draft already exists. */
  regenerateRevisionId?: string
  chapterId: string
  instruction?: string
}

export interface ChapterUpdateDraftInput {
  chapterId: string
  revisionId: string
  content: string
}

export interface ChapterUpdateSummaryInput {
  chapterId: string
  revisionId: string
  expectedContent: string
  expectedSummary: string
  summary: string
}

export interface ChapterCommitInput {
  chapterId: string
  revisionId: string
}

// ---------------------------------------------------------------------------
// Consistency extraction (M3)
// ---------------------------------------------------------------------------

/** One extracted fact, validated against the revision text before persistence. */
export interface ExtractedFact {
  subjectId: string
  predicate: FactPredicate
  objectId: string | null
  value: string | null
  validFromTick: number | null
  validToTick: number | null
  timePrecision: 'exact' | 'approx' | 'unknown'
  narrativeMode: NarrativeMode
  truthStatus: TruthStatus
  quote: string
  confidence: number
}

/** One extracted event tied to the chapter's story time. */
export interface ExtractedEvent {
  title: string
  description: string
  participantIds: string[]
  locationId: string | null
  storyTick: number | null
  narrativeMode: NarrativeMode
  truthStatus: TruthStatus
  quote: string
  confidence: number
}

/** One character-knowledge assertion (what a character knows/believes). */
export interface ExtractedKnowledge {
  characterId: string
  targetType: 'entity' | 'secret' | 'other'
  targetId: string | null
  propositionText: string | null
  learnedAtTick: number | null
  status: KnowledgeStatus
  quote: string
  confidence: number
}

/** One foreshadow plant/mention/payoff extracted from the chapter. */
export interface ExtractedForeshadow {
  action: ForeshadowAction
  title: string
  description: string
  relatedEntityIds: string[]
  dueByChapterOrder: number | null
  quote: string
  confidence: number
}

/** Story-time span the chapter covers; every bound is optional before analysis. */
export interface ChapterTime {
  label: string | null
  startTick: number | null
  endTick: number | null
}

/** Structured extraction for one chapter revision. */
export interface ChapterExtraction {
  facts: ExtractedFact[]
  events: ExtractedEvent[]
  knowledge: ExtractedKnowledge[]
  foreshadows: ExtractedForeshadow[]
  chapterTime: ChapterTime
}

/** Persisted candidate wrapper: `kind` selects the payload shape. */
export type ExtractionCandidate =
  | { kind: 'fact'; data: ExtractedFact }
  | { kind: 'event'; data: ExtractedEvent }
  | { kind: 'knowledge'; data: ExtractedKnowledge }
  | { kind: 'foreshadow'; data: ExtractedForeshadow }

/** Deterministic L0 issue shown before Canon commit. */
export interface L0Issue {
  severity: L0Severity
  category: L0Category
  title: string
  description: string
  suggestion: string
  anchorQuote: string | null
  dedupKey: string
  targetType: 'fact' | 'event' | 'knowledge' | 'foreshadow' | 'chapter'
  targetId: string | null
}

export interface ExtractionQuality {
  extracted: number
  badQuote: number
  badReference: number
  unrelatedItem?: number
  badRole: number
  applied?: number
}

/** Analysis panel state for one chapter's current revision. */
export interface ChapterAnalysisView {
  quality?: ExtractionQuality
  chapterId: string
  revisionId: string
  status: AnalysisStatus
  extractionRunId: string | null
  candidates: {
    total: number
    pending: number
    accepted: number
    rejected: number
  }
  issues: L0Issue[]
  chapterTime: ChapterTime | null
}

// ---------------------------------------------------------------------------
// Chapter review and candidate resolution (M4)
// ---------------------------------------------------------------------------

/** Advisory issue returned by the L1 review model; never blocks Canon. */
export interface L1IssuePayload {
  severity: L1Severity
  category: L1Category
  title: string
  description: string
  suggestion: string
  anchorQuote: string | null
  confidence: number
}

/** Strict structured-output contract for one chapter-level L1 review call. */
export interface L1Review {
  issues: L1IssuePayload[]
}

/** Persisted L0/L1 issue prepared for the chapter review panel. */
export interface ReviewIssueView {
  id: string
  runId: string
  layer: ReviewIssueLayer
  severity: ReviewIssueSeverity
  category: ReviewIssueCategory
  title: string
  description: string
  suggestion: string
  anchorQuote: string | null
  status: ReviewIssueStatus
  dedupKey: string
  resolutionReason: string | null
  exceptionId: string | null
  exceptionScope: ConsistencyExceptionScope | null
  createdAt: string
}

/** One L1 context-budget trimming summary persisted with a review run. */
export interface L1ContextTrimDropped {
  recentSummaries: number
  foreshadows: number
  claims: number
  knowledge: number
  worldFacts: number
  anchors: number
  styleProfile: boolean
}

/** Human-readable identifiers of trimmed L1 context items, grouped by section (M36). */
export interface L1ContextTrimDroppedItems {
  recentSummaries: string[]
  foreshadows: string[]
  claims: string[]
  knowledge: string[]
  worldFacts: string[]
  anchors: string[]
}

/** Budget outcome of the L1 prompt build for one review run (M32). */
export interface L1ContextTrimView {
  budgetTokens: number
  estimatedTokens: number
  trimmed: boolean
  dropped: L1ContextTrimDropped
  /** Dropped item labels; absent on trims persisted before M36. */
  droppedItems?: L1ContextTrimDroppedItems
}

/** One persisted review run shown with the chapter review panel. */
export interface ReviewRunView {
  id: string
  layer: ReviewLayer
  status: ReviewRunStatus
  model: string | null
  promptVersionId: string | null
  inputTokens: number
  outputTokens: number
  createdAt: string
  finishedAt: string | null
  /** L1 context budget outcome; null for deterministic L0 runs and legacy rows. */
  contextTrim: L1ContextTrimView | null
}

/** Pending or resolved extraction candidate for the current revision. */
export interface CandidateView {
  indexed?: boolean
  id: string
  kind: CandidateKind
  /** Discriminated payload preserving the `{ kind, data }` shape. */
  payload: ExtractionCandidate
  /** Effective confidence: the wrapper value, falling back to the payload's. */
  confidence: number
  sourceQuote: string | null
  status: CandidateStatus
  createdAt: string
}

/** One feature's token totals inside a project usage summary. */
export interface UsageFeatureSummary {
  unpricedCalls?: number
  feature: UsageFeature
  inputTokens: number
  outputTokens: number
  /** Estimated CNY cost of this feature's priced calls (0 when nothing is priced). */
  costEstimate: number
}

/** Token usage attributed to the active project plus estimated CNY spend. */
export interface UsageSummary {
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  /** Estimated CNY cost of the project's priced calls (0 when nothing is priced). */
  costEstimate: number
  byFeature: UsageFeatureSummary[]
}

/** Single read model behind the chapter inspector's review panel. */
export interface ChapterReviewView {
  entityNames?: Record<string, string>
  chapterId: string
  /** Current revision, or null when the chapter has no revision yet. */
  revisionId: string | null
  runs: ReviewRunView[]
  issues: ReviewIssueView[]
  candidates: CandidateView[]
  context: ChapterContextPreview | null
  usage: UsageSummary
}

// ---------------------------------------------------------------------------
// Revision, impact, and fact overrides (M5)
// ---------------------------------------------------------------------------

/** One evidence row attached to an impact item. */
export interface ImpactEvidenceView {
  id: string
  evidenceType: ImpactEvidenceType
  evidenceId: string | null
  quote: string | null
}

/** One downstream consequence recorded by a revision commit or fact correction. */
export interface ImpactItemView {
  id: string
  changeSetId: string
  targetType: ImpactTargetType
  targetId: string
  targetChapterId: string | null
  targetChapterTitle: string | null
  targetChapterStatus: ChapterStatus | null
  severity: ImpactSeverity
  reason: string
  suggestedFix: string
  autoFixable: boolean
  status: ImpactStatus
  resolutionReason: string | null
  createdAt: string
  updatedAt: string
  evidence: ImpactEvidenceView[]
}

/** One revision/fact-correction change set with per-status impact counts. */
export interface ChangeSetView {
  id: string
  scope: ChangeSetScope
  targetId: string
  targetTitle: string | null
  baseRevisionId: string | null
  newRevisionId: string | null
  status: ChangeSetStatus
  summary: string
  createdAt: string
  appliedAt: string | null
  counts: {
    total: number
    pending: number
    applied: number
    dismissed: number
    exception: number
  }
}

/** Chapter whose consistency is pending repair after an upstream change. */
export interface StaleChapterView {
  chapterId: string
  order: number
  title: string
  staleSince: string | null
  pendingImpacts: number
  maxSeverity: ImpactSeverity | null
}

/** Project-level consistency debt read model. */
export interface ConsistencyOverview {
  ledgerVersion: number
  staleChapters: StaleChapterView[]
  changeSets: ChangeSetView[]
  impactItems: ImpactItemView[]
}

/** Evidence preview written only in-memory before a revision is committed. */
export interface ImpactPreviewEvidence {
  evidenceType: ImpactEvidenceType
  evidenceId: string | null
  quote: string | null
}

/** One projected downstream impact; preview writes nothing to the database. */
export interface ImpactPreviewItem {
  targetChapterId: string
  targetChapterTitle: string
  targetChapterOrder: number
  severity: ImpactSeverity
  reason: string
  suggestedFix: string
  evidence: ImpactPreviewEvidence[]
}

/** Pure analysis output for a draft revision, shown before commit. */
export interface ImpactPreview {
  chapterId: string
  revisionId: string
  summary: string
  items: ImpactPreviewItem[]
}

/** One active fact asserted in a chapter, joined with entity names. */
export interface ChapterFactView {
  id: string
  subjectId: string
  subjectName: string
  predicate: FactPredicate
  objectId: string | null
  objectName: string | null
  value: string | null
  truthStatus: TruthStatus
  narrativeMode: NarrativeMode
  validFromTick: number | null
  validToTick: number | null
  timePrecision: 'exact' | 'approx' | 'unknown'
  quote: string | null
  createdAt: string
}

/** Partial fact payload carried by replace/assert overrides. */
export interface FactOverridePayload {
  subjectId?: string
  predicate?: FactPredicate
  objectId?: string | null
  value?: string | null
  validFromTick?: number | null
  validToTick?: number | null
  timePrecision?: 'exact' | 'approx' | 'unknown'
  truthStatus?: TruthStatus
  narrativeMode?: NarrativeMode
}

/** Persisted author override of extracted facts. */
export interface FactOverrideView {
  id: string
  chapterId: string
  revisionId: string | null
  targetFactId: string | null
  matchKey: string
  action: FactOverrideAction
  payload: FactOverridePayload | null
  scope: FactOverrideScope
  reason: string
  status: FactOverrideStatus
  createdAt: string
  updatedAt: string
}

/** Facts, overrides, and entity options for the chapter facts panel. */
export interface ChapterFactsView {
  chapterId: string
  canonRevisionId: string | null
  editable: boolean
  facts: ChapterFactView[]
  overrides: FactOverrideView[]
  entities: { id: string; name: string; type: EntityType }[]
}

/** Author request to suppress, replace, or assert a fact on a canon chapter. */
export interface FactCorrectionRequest {
  chapterId: string
  action: FactOverrideAction
  factId?: string
  patch?: FactOverridePayload
  assertion?: FactOverridePayload
  reason: string
}

// ---------------------------------------------------------------------------
// Style profiles, review inbox, and exports (M6)
// ---------------------------------------------------------------------------

/** Advisory issue returned by the L2 volume or L3 book review model. */
export interface LongReviewIssuePayload {
  severity: L1Severity
  category: L1Category
  title: string
  description: string
  suggestion: string
  chapterOrder: number | null
  confidence: number
}

/** Strict structured-output contract for one volume-level L2 review call. */
export interface L2Review {
  issues: LongReviewIssuePayload[]
}

/** Strict structured-output contract for one book-level L3 review call. */
export interface L3Review {
  issues: LongReviewIssuePayload[]
}

/** Persisted project-wide style profile prepared for the renderer. */
export interface StyleProfileView {
  id: string
  scope: StyleProfileScope
  entityId: string | null
  name: string
  pov: string
  tense: string
  narrativeDistance: string
  tone: string
  sentenceRhythm: string
  vocabulary: string
  dialogueStyle: string
  bannedPhrases: string[]
  sampleText: string
  createdAt: string
  updatedAt: string
}

/** Input for saving a style profile; validated with `StyleProfileInputSchema`. */
export interface StyleProfileInput {
  name: string
  pov: string
  tense: string
  narrativeDistance: string
  tone: string
  sentenceRhythm: string
  vocabulary: string
  dialogueStyle: string
  bannedPhrases: string[]
  sampleText: string
}

/** Project review inbox issue row joined with chapter/volume context. */
export interface ProjectReviewIssueView {
  id: string
  runId: string
  layer: ReviewLayer
  severity: ReviewIssueSeverity
  category: ReviewIssueCategory
  title: string
  description: string
  suggestion: string
  anchorQuote: string | null
  status: ReviewIssueStatus
  dedupKey: string
  resolutionReason: string | null
  exceptionId: string | null
  exceptionScope: ConsistencyExceptionScope | null
  createdAt: string
  chapterId: string | null
  chapterTitle: string | null
  volumeId: string | null
  volumeTitle: string | null
}

/** Project review inbox L2/L3 run row with its resolved scope target. */
export interface ProjectReviewRunView {
  id: string
  layer: ReviewLayer
  scope: ReviewScope
  targetId: string
  targetTitle: string | null
  status: ReviewRunStatus
  model: string | null
  promptVersionId: string | null
  inputTokens: number
  outputTokens: number
  createdAt: string
  finishedAt: string | null
}

/** Volume entry with canon chapter counts for long-review controls. */
export interface ReviewInboxVolumeView {
  id: string
  title: string
  order: number
  canonChapterCount: number
}

/** Project-wide review inbox read model spanning L0-L3. */
export interface ReviewInboxView {
  issues: ProjectReviewIssueView[]
  runs: ProjectReviewRunView[]
  volumes: ReviewInboxVolumeView[]
  staleChapterCount: number
}

/** Layout overrides for PDF publishing exports (points). */
export interface PdfLayoutOptions {
  /** Page paper size; omitted means A4. */
  paper?: PdfPaper
  /** Page orientation; omitted means portrait. */
  orientation?: PdfOrientation
  /** Body font size in points (10–18, default 12). */
  bodyFontSize: number
  /** Left/right page margin in points (40–100, default 64). */
  marginX: number
  /** Top/bottom page margin in points (40–120, default 72). */
  marginY: number
}

/** Input for creating a canon export snapshot. */
export interface ExportSnapshotInput {
  format: ExportFormat
  /** Optional PDF layout; only allowed when `format` is `'pdf'`. */
  pdfLayout?: PdfLayoutOptions
}

/** Result of a successful canon snapshot export. */
export interface ExportResultView {
  id: string
  format: ExportFormat
  path: string
  status: 'done'
  createdAt: string
}

/** Persisted export attempt in `library.db.exports`. */
export interface ExportRecordView {
  id: string
  projectId: string
  format: ExportFormat
  path: string
  status: ExportRecordStatus
  error: string | null
  createdAt: string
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

// ---------------------------------------------------------------------------
// Story Doctor and rollback (M7)
// ---------------------------------------------------------------------------

/** One validated fact-correction proposal returned by the Story Doctor model. */
export interface StoryDoctorAiCorrection {
  action: FactOverrideAction
  chapterId: string
  factId?: string
  patch?: FactOverridePayload
  assertion?: FactOverridePayload
  reason: string
  explanation: string
  confidence: number
}

/** Strict structured-output contract for one Story Doctor call. */
export interface StoryDoctorAiResult {
  interpretation: string
  corrections: StoryDoctorAiCorrection[]
}

/** Persisted Story Doctor proposal joined with chapter/target context. */
export interface StoryDoctorProposalView {
  id: string
  runId: string
  chapterId: string
  chapterTitle: string | null
  chapterOrder: number | null
  action: FactOverrideAction
  targetFactId: string | null
  targetFactLabel: string | null
  patch: FactOverridePayload | null
  assertion: FactOverridePayload | null
  reason: string
  explanation: string
  confidence: number
  status: StoryDoctorCorrectionStatus
  overrideId: string | null
  changeSetId: string | null
  createdAt: string
  resolvedAt: string | null
}

/** Story Doctor run row with its persisted proposal count. */
export interface StoryDoctorRunSummaryView {
  id: string
  message: string
  interpretation: string
  status: StoryDoctorRunStatus
  model: string | null
  promptVersionId: string | null
  inputTokens: number
  outputTokens: number
  proposalCount: number
  createdAt: string
  resolvedAt: string | null
}

/** Story Doctor run detail; `impacts` is populated only for proposed runs. */
export interface StoryDoctorRunDetailView extends StoryDoctorRunSummaryView {
  proposals: StoryDoctorProposalView[]
  impacts: ImpactPreviewItem[]
}

/** Input for batch-applying or batch-rejecting pending Story Doctor runs. */
export interface StoryDoctorBatchInput {
  runIds: string[]
  action: StoryDoctorBatchAction
}

// ---------------------------------------------------------------------------
// Import and path picker (M8)
// ---------------------------------------------------------------------------

/** One parsed chapter row shown in the manuscript import preview. */
export interface ManuscriptChapterPreview {
  title: string
  wordCount: number
}

/** Preview of a manuscript file or folder before the user confirms import. */
export interface ManuscriptPreviewView {
  suggestedTitle: string
  chapters: ManuscriptChapterPreview[]
  totalWords: number
  previewId?: string
  sourceKind: 'file' | 'folder'
}

/** Input for importing a manuscript file; `title`/`genre` are trimmed by the service. */
export interface ImportManuscriptInput {
  previewId?: string
  /** Permutation of zero-based indices from the confirmed folder preview. */
  order?: number[]
  path: string
  title?: string
  genre?: string | null
}

/** Input for importing an existing project folder. */
export interface ImportFolderInput {
  sourcePath: string
}

export type PickPathKind = 'folder' | 'file' | 'archive'

/** Input for the native folder/file picker dialog. */
export interface PickPathInput {
  kind: PickPathKind
}

// ---------------------------------------------------------------------------
// Backups and project archives (M9)
// ---------------------------------------------------------------------------

/** One persisted database backup under `<project>/backups/`. */
export interface BackupView {
  id: string
  projectId: string
  path: string
  fileName: string
  reason: BackupReason
  schemaVersion: number
  sizeBytes: number
  createdAt: string
  /** False when the recorded file is no longer on disk. */
  exists: boolean
  /** Pinned backups are skipped by automatic retention pruning. */
  pinned: boolean
}

/** Backup list plus the project's current retention limit. */
export interface BackupListView {
  backups: BackupView[]
  retention: number
}

/** Input for exporting the active project as a `.zip` project archive. */
export interface ExportArchiveInput {
  destinationDir: string
}

/** Input for importing a `.zip` project archive as a new library project. */
export interface ImportArchiveInput {
  path: string
}

/** Result of writing a project archive file to disk. */
export interface ProjectArchiveView {
  path: string
  sizeBytes: number
}

/** Input for updating the number of backups kept per project. */
export interface SetBackupRetentionInput {
  retention: number
}

/** Input for pinning or unpinning a backup against automatic pruning. */
export interface SetBackupPinnedInput {
  backupId: string
  pinned: boolean
}

/** Automatic open/close/daily backup settings. */
export interface BackupAutoBackupView {
  autoBackup: boolean
  /** A `daily` backup is taken at most once every K UTC days (1–30, default 1). */
  dailyIntervalDays: number
}

/** Input for updating the automatic backup switch and daily interval (1–30). */
export interface SetBackupAutoBackupInput {
  autoBackup: boolean
  dailyIntervalDays: number
}

/** One recorded successful restore from a backup (library-level audit trail). */
export interface RestoreAuditView {
  id: string
  projectId: string
  backupId: string
  backupReason: BackupReason
  backupFileName: string
  backupCreatedAt: string
  /** Id of the `pre_restore` snapshot created by this restore, when recorded. */
  preRestoreBackupId: string | null
  restoredAt: string
}

// ---------------------------------------------------------------------------
// Cost, budgets, and multi-provider management (M11)
// ---------------------------------------------------------------------------

/** Price tier for one model, in CNY per 1,000,000 tokens. */
export interface ModelPriceView {
  model: string
  inputPerMillion: number
  outputPerMillion: number
  /** Price for cached input tokens; null falls back to the input price. */
  cachedInputPerMillion: number | null
}

/** Input for creating or updating a model price tier. */
export interface SaveModelPriceInput {
  model: string
  inputPerMillion: number
  outputPerMillion: number
  cachedInputPerMillion?: number | null
}

/** Input for deleting a model price tier by exact model name. */
export interface DeleteModelPriceInput {
  model: string
}

export interface AiProviderIdInput {
  providerId: string
}

export interface AiSetProviderEnabledInput {
  providerId: string
  enabled: boolean
}

/** Global monthly budget (CNY) and how over-budget projects are handled. */
export interface BudgetAttempt {
  projectName: string | null
  quote: number | null
  cachedTokens: number | null
  id: string
  createdAt: string
  feature: UsageFeature
  providerId: string | null
  model: string
  kind: string
  outcome: string
  inputTokens: number | null
  outputTokens: number | null
  cost: number | null
  held: number | null
}

export interface BudgetActivity {
  month: string
  limit: number | null
  spent: number
  held: number
  unpriced: number
  attempts: BudgetAttempt[]
}

export interface GlobalBudgetView {
  libraryMonthlyLimit?: number | null
  monthlyLimit: number | null
  /** Monthly token cap covering input + output tokens; null means unlimited. */
  monthlyTokenLimit: number | null
  enforcement: BudgetEnforcement
}

export interface GlobalBudgetInput {
  libraryMonthlyLimit?: number | null
  monthlyLimit: number | null
  monthlyTokenLimit: number | null
  enforcement: BudgetEnforcement
}

/** Project override; null means the project follows the global monthly limit. */
export interface SaveProjectBudgetInput {
  monthlyLimit: number | null
  monthlyTokenLimit: number | null
}

/** One feature's token and cost totals inside the current month. */
export interface BudgetFeatureCost {
  unpricedCalls?: number
  feature: UsageFeature
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  costEstimate: number
}

/** Stored model override for one AI feature; null means the provider default model. */
export interface AiFeatureModelView {
  feature: AiRoutingFeature
  model: string | null
}

/** Input for setting (`model` string) or clearing (`model: null`) a feature override. */
export interface SetAiFeatureModelInput {
  feature: AiRoutingFeature
  model: string | null
}

/** Project-level AI provider selection; null follows the global default provider. */
export interface ProjectProviderView {
  projectProviderId: string | null
  effectiveProviderId: string | null
}

/** Input for selecting (`providerId` string) or clearing (`providerId: null`) the project provider. */
export interface SetProjectProviderInput {
  providerId: string | null
}

/** Project-level routing row: global override plus the project's own override. */
export interface ProjectFeatureModelView {
  feature: AiRoutingFeature
  globalModel: string | null
  projectModel: string | null
}

/** Automatic retry count for transient AI provider failures (0 = no retries). */
export interface AiRetryPolicyView {
  maxRetries: number
}

/** Input for updating the automatic retry count (integer 0–5). */
export interface SetAiRetryPolicyInput {
  maxRetries: number
}

/** Stored L1 review context budget (estimated prompt tokens). */
export interface L1ContextBudgetView {
  budgetTokens: number
}

/** Input for updating the L1 review context budget (integer 1000–100000). */
export interface SetL1ContextBudgetInput {
  budgetTokens: number
}

/** Input for bulk-dismissing open inbox issues with one shared reason. */
export interface DismissInboxManyInput {
  issueIds: string[]
  reason: string
}

/** Monthly spend and budget status for the active project. */
export interface BudgetOverviewView {
  currency: 'CNY'
  /** UTC calendar month as `YYYY-MM`. */
  month: string
  projectSpent: number
  globalSpent: number
  projectLimitOverride: number | null
  globalMonthlyLimit: number | null
  effectiveLimit: number | null
  /** Month input + output tokens recorded for this project. */
  tokensUsed: number
  projectTokenLimitOverride: number | null
  globalMonthlyTokenLimit: number | null
  effectiveTokenLimit: number | null
  enforcement: BudgetEnforcement
  overBudget: boolean
  overTokenLimit: boolean
  /** Month calls for this project with tokens but no model price. */
  unpricedCalls: number
  byFeature: BudgetFeatureCost[]
}
