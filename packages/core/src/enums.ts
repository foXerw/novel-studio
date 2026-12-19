/**
 * Shared domain enumerations.
 *
 * Literal arrays are exported so Zod schemas and TypeScript types cannot drift
 * apart: every union type is derived from its array with `as const`.
 */

export const PERMISSION_MODES = ['director', 'auto', 'chapter'] as const
export type PermissionMode = (typeof PERMISSION_MODES)[number]

export const REVIEW_PRESETS = ['fast', 'standard', 'deep'] as const
export type ReviewPreset = (typeof REVIEW_PRESETS)[number]

export const ENTITY_TYPES = [
  'character',
  'location',
  'faction',
  'item',
  'ability',
  'concept',
  'organization',
  'event',
  'creature',
  'deity',
  'other'
] as const
export type EntityType = (typeof ENTITY_TYPES)[number]

export const ENTITY_STATUSES = ['active', 'merged', 'deleted'] as const
export type EntityStatus = (typeof ENTITY_STATUSES)[number]

export const ANCHOR_TYPES = ['event', 'relationship', 'ending', 'state', 'scene'] as const
export type AnchorType = (typeof ANCHOR_TYPES)[number]

export const ANCHOR_HARDNESSES = ['must', 'should'] as const
export type AnchorHardness = (typeof ANCHOR_HARDNESSES)[number]

export const ANCHOR_STATUSES = ['planned', 'achieved', 'changed', 'abandoned'] as const
export type AnchorStatus = (typeof ANCHOR_STATUSES)[number]

export const PLAN_LEVELS = ['volume', 'arc', 'chapter'] as const
export type PlanLevel = (typeof PLAN_LEVELS)[number]

export const PLAN_ITEM_STATUSES = ['proposed', 'approved', 'superseded'] as const
export type PlanItemStatus = (typeof PLAN_ITEM_STATUSES)[number]

export const DRAFT_BIBLE_KINDS = [
  'trait',
  'rule',
  'axiom',
  'constraint',
  'background',
  'voice',
  'other'
] as const
export type DraftBibleKind = (typeof DRAFT_BIBLE_KINDS)[number]

export const BIBLE_ENTRY_STATUSES = ['active', 'superseded'] as const
export type BibleEntryStatus = (typeof BIBLE_ENTRY_STATUSES)[number]

export const PROJECT_STATUSES = ['active', 'archived', 'trash'] as const
export type ProjectStatus = (typeof PROJECT_STATUSES)[number]

export const JOB_STATUSES = ['queued', 'running', 'paused', 'done', 'error', 'cancelled'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]

export const CHAPTER_STATUSES = ['planned', 'drafting', 'reviewing', 'canon'] as const
export type ChapterStatus = (typeof CHAPTER_STATUSES)[number]

export const CHAPTER_REVISION_STATUSES = ['draft', 'canon', 'superseded'] as const
export type ChapterRevisionStatus = (typeof CHAPTER_REVISION_STATUSES)[number]

export const CHAPTER_REVISION_SOURCES = ['ai', 'human', 'hybrid'] as const
export type ChapterRevisionSource = (typeof CHAPTER_REVISION_SOURCES)[number]

export const CHAPTER_CONSISTENCY_STATUSES = ['ok', 'stale', 'repairing'] as const
export type ChapterConsistencyStatus = (typeof CHAPTER_CONSISTENCY_STATUSES)[number]

export const CHAPTER_NARRATOR_TYPES = ['limited', 'omniscient', 'unreliable'] as const
export type ChapterNarratorType = (typeof CHAPTER_NARRATOR_TYPES)[number]

export const VOLUME_STATUSES = ['planned', 'drafting', 'done'] as const
export type VolumeStatus = (typeof VOLUME_STATUSES)[number]

export const SUMMARY_SCOPES = ['chapter', 'volume', 'arc', 'book'] as const
export type SummaryScope = (typeof SUMMARY_SCOPES)[number]

/** `draft` stages a generated summary until canon commit promotes it to `active`. */
export const SUMMARY_STATUSES = ['draft', 'active', 'superseded'] as const
export type SummaryStatus = (typeof SUMMARY_STATUSES)[number]

// ---------------------------------------------------------------------------
// Consistency ledger (M3)
// ---------------------------------------------------------------------------

/** Per-revision extraction lifecycle. `stale` marks edits made after analysis. */
export const ANALYSIS_STATUSES = ['none', 'running', 'ready', 'stale', 'error'] as const
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number]

/**
 * Fact predicates. Every physical/state fact is one predicate; the extraction
 * prompt may only emit these values. `uses_ability`/`uses_item` describe an
 * action that L0 checks against prior `has_ability`/`owns` facts.
 */
export const FACT_PREDICATES = [
  'has_ability',
  'owns',
  'located_at',
  'alive',
  'status',
  'relation',
  'knows',
  'member_of',
  'goal',
  'condition',
  'uses_ability',
  'uses_item'
] as const
export type FactPredicate = (typeof FACT_PREDICATES)[number]

/** How a fact/event is narrated; only `reality`/`flashback` can enter world state. */
export const NARRATIVE_MODES = [
  'reality',
  'flashback',
  'dream',
  'vision',
  'hypothetical',
  'in_world_fiction',
  'unreliable'
] as const
export type NarrativeMode = (typeof NARRATIVE_MODES)[number]

export const TRUTH_STATUSES = ['true', 'claim', 'belief', 'unknown', 'contradicted'] as const
export type TruthStatus = (typeof TRUTH_STATUSES)[number]

export const KNOWLEDGE_STATUSES = ['knows', 'forgets', 'false_belief', 'suspects'] as const
export type KnowledgeStatus = (typeof KNOWLEDGE_STATUSES)[number]

/** Extraction action for a foreshadow and the `foreshadow_links.kind` value. */
export const FORESHADOW_ACTIONS = ['plant', 'mention', 'payoff'] as const
export type ForeshadowAction = (typeof FORESHADOW_ACTIONS)[number]

/** Categories the deterministic L0 engine can report (a subset of review issues). */
export const L0_CATEGORIES = [
  'consistency',
  'knowledge',
  'timeline',
  'foreshadow',
  'plan',
  'continuity'
] as const
export type L0Category = (typeof L0_CATEGORIES)[number]

export const L0_SEVERITIES = ['blocker', 'high', 'medium', 'low', 'info'] as const
export type L0Severity = (typeof L0_SEVERITIES)[number]

// ---------------------------------------------------------------------------
// Review and candidates (M4)
// ---------------------------------------------------------------------------

/** Review layers present in the schema; M4 writes and displays only L0/L1. */
export const REVIEW_LAYERS = ['L0', 'L1', 'L2', 'L3'] as const
export type ReviewLayer = (typeof REVIEW_LAYERS)[number]

/** Issue layers persisted by review runs and shown by chapter/inbox panels. */
export const REVIEW_ISSUE_LAYERS = ['L0', 'L1', 'L2', 'L3'] as const
export type ReviewIssueLayer = (typeof REVIEW_ISSUE_LAYERS)[number]

/** Scopes a review run can target; M6 adds volume and book long reviews. */
export const REVIEW_SCOPES = ['chapter', 'volume', 'arc', 'book'] as const
export type ReviewScope = (typeof REVIEW_SCOPES)[number]

export const REVIEW_RUN_STATUSES = ['queued', 'running', 'done', 'error', 'cancelled'] as const
export type ReviewRunStatus = (typeof REVIEW_RUN_STATUSES)[number]

/** Stored issue severities: L0 may be a blocker, L1 is advisory. */
export const REVIEW_ISSUE_SEVERITIES = ['blocker', 'high', 'medium', 'low', 'info'] as const
export type ReviewIssueSeverity = (typeof REVIEW_ISSUE_SEVERITIES)[number]

/** L1 model output may only use advisory severities (never `blocker`). */
export const L1_SEVERITIES = ['high', 'medium', 'low', 'info'] as const
export type L1Severity = (typeof L1_SEVERITIES)[number]

export const REVIEW_ISSUE_CATEGORIES = [
  'consistency',
  'knowledge',
  'timeline',
  'foreshadow',
  'plan',
  'pacing',
  'character',
  'prose',
  'continuity',
  'style',
  'safety'
] as const
export type ReviewIssueCategory = (typeof REVIEW_ISSUE_CATEGORIES)[number]

/** L1 model categories; `safety` is reserved for later deterministic checks. */
export const L1_CATEGORIES = [
  'consistency',
  'knowledge',
  'timeline',
  'foreshadow',
  'plan',
  'pacing',
  'character',
  'prose',
  'continuity',
  'style'
] as const
export type L1Category = (typeof L1_CATEGORIES)[number]

export const REVIEW_ISSUE_STATUSES = [
  'open',
  'dismissed',
  'fixed',
  'converted',
  'exception'
] as const
export type ReviewIssueStatus = (typeof REVIEW_ISSUE_STATUSES)[number]

export const CANDIDATE_KINDS = ['fact', 'event', 'knowledge', 'foreshadow'] as const
export type CandidateKind = (typeof CANDIDATE_KINDS)[number]

export const CANDIDATE_STATUSES = ['pending', 'accepted', 'rejected', 'merged'] as const
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number]

/** AI usage features recorded in `library.db.usage_ledger`. */
export const USAGE_FEATURES = [
  'blueprint',
  'plan',
  'generation',
  'extraction',
  'review_l1',
  'review_l2',
  'review_l3',
  'summary',
  'impact',
  'import',
  'story_doctor',
  'other'
] as const
export type UsageFeature = (typeof USAGE_FEATURES)[number]

/** AI features that route to a model; order is the canonical display/storage order. */
export const AI_ROUTING_FEATURES = [
  'blueprint',
  'generation',
  'extraction',
  'review_l1',
  'review_l2',
  'review_l3',
  'impact',
  'story_doctor'
] as const
export type AiRoutingFeature = (typeof AI_ROUTING_FEATURES)[number]

export const AI_PROTOCOLS = ['openai_compatible', 'anthropic'] as const
export type AiProtocol = (typeof AI_PROTOCOLS)[number]

/** What happens when a project's monthly AI spend reaches its effective limit. */
export const BUDGET_ENFORCEMENTS = ['warn', 'block'] as const
export type BudgetEnforcement = (typeof BUDGET_ENFORCEMENTS)[number]

// ---------------------------------------------------------------------------
// Revision, impact, and fact overrides (M5)
// ---------------------------------------------------------------------------

export const CHANGE_SET_SCOPES = ['chapter', 'bible', 'plan', 'anchor', 'fact'] as const
export type ChangeSetScope = (typeof CHANGE_SET_SCOPES)[number]

export const CHANGE_SET_STATUSES = [
  'draft',
  'analyzing',
  'ready',
  'applying',
  'applied',
  'dismissed'
] as const
export type ChangeSetStatus = (typeof CHANGE_SET_STATUSES)[number]

export const IMPACT_TARGET_TYPES = [
  'fact',
  'chapter',
  'foreshadow',
  'plan',
  'review_issue',
  'entity'
] as const
export type ImpactTargetType = (typeof IMPACT_TARGET_TYPES)[number]

/** Impact severities intentionally exclude advisory `info`. */
export const IMPACT_SEVERITIES = ['blocker', 'high', 'medium', 'low'] as const
export type ImpactSeverity = (typeof IMPACT_SEVERITIES)[number]

export const IMPACT_STATUSES = ['pending', 'applied', 'dismissed', 'exception'] as const
export type ImpactStatus = (typeof IMPACT_STATUSES)[number]

export const IMPACT_EVIDENCE_TYPES = ['fact', 'chapter', 'quote'] as const
export type ImpactEvidenceType = (typeof IMPACT_EVIDENCE_TYPES)[number]

export const FACT_DEPENDENCY_RELATIONS = [
  'requires',
  'produces',
  'contradicts',
  'pays_off',
  'knows',
  'about',
  'reveals'
] as const
export type FactDependencyRelation = (typeof FACT_DEPENDENCY_RELATIONS)[number]

export const FACT_DEPENDENCY_SOURCES = ['rule', 'extraction', 'manual'] as const
export type FactDependencySource = (typeof FACT_DEPENDENCY_SOURCES)[number]

export const FACT_DEPENDENCY_STATUSES = ['active', 'uncertain', 'stale'] as const
export type FactDependencyStatus = (typeof FACT_DEPENDENCY_STATUSES)[number]

export const FACT_OVERRIDE_ACTIONS = ['suppress', 'assert', 'replace'] as const
export type FactOverrideAction = (typeof FACT_OVERRIDE_ACTIONS)[number]

export const FACT_OVERRIDE_SCOPES = ['revision', 'chapter', 'project'] as const
export type FactOverrideScope = (typeof FACT_OVERRIDE_SCOPES)[number]

export const FACT_OVERRIDE_STATUSES = ['active', 'revoked'] as const
export type FactOverrideStatus = (typeof FACT_OVERRIDE_STATUSES)[number]

export const CONSISTENCY_EXCEPTION_TARGET_TYPES = ['fact', 'issue', 'chapter'] as const
export type ConsistencyExceptionTargetType = (typeof CONSISTENCY_EXCEPTION_TARGET_TYPES)[number]

export const CONSISTENCY_EXCEPTION_SCOPES = ['chapter', 'volume', 'arc', 'book'] as const
export type ConsistencyExceptionScope = (typeof CONSISTENCY_EXCEPTION_SCOPES)[number]

// ---------------------------------------------------------------------------
// Style profiles, review inbox, and exports (M6)
// ---------------------------------------------------------------------------

export const STYLE_PROFILE_SCOPES = ['project', 'character'] as const
export type StyleProfileScope = (typeof STYLE_PROFILE_SCOPES)[number]

export const EXPORT_FORMATS = ['markdown', 'json', 'docx', 'epub', 'pdf'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

export const EXPORT_RECORD_STATUSES = ['running', 'done', 'error'] as const

export const PDF_PAPERS = ['A4', 'A5'] as const
export type PdfPaper = (typeof PDF_PAPERS)[number]

export const PDF_ORIENTATIONS = ['portrait', 'landscape'] as const
export type PdfOrientation = (typeof PDF_ORIENTATIONS)[number]
export type ExportRecordStatus = (typeof EXPORT_RECORD_STATUSES)[number]

// ---------------------------------------------------------------------------
// Story Doctor and rollback (M7)
// ---------------------------------------------------------------------------

export const STORY_DOCTOR_RUN_STATUSES = ['proposed', 'applied', 'rejected', 'undone'] as const
export type StoryDoctorRunStatus = (typeof STORY_DOCTOR_RUN_STATUSES)[number]

export const STORY_DOCTOR_BATCH_ACTIONS = ['apply', 'reject'] as const
export type StoryDoctorBatchAction = (typeof STORY_DOCTOR_BATCH_ACTIONS)[number]

export const STORY_DOCTOR_CORRECTION_STATUSES = [
  'proposed',
  'applied',
  'rejected',
  'undone'
] as const
export type StoryDoctorCorrectionStatus = (typeof STORY_DOCTOR_CORRECTION_STATUSES)[number]

// ---------------------------------------------------------------------------
// Backups and project archives (M9)
// ---------------------------------------------------------------------------

export const BACKUP_REASONS = [
  'auto_open',
  'auto_close',
  'daily',
  'manual',
  'pre_migration',
  'pre_restore'
] as const
export type BackupReason = (typeof BACKUP_REASONS)[number]
