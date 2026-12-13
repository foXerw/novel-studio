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

export const AI_PROTOCOLS = ['openai_compatible', 'anthropic'] as const
export type AiProtocol = (typeof AI_PROTOCOLS)[number]
