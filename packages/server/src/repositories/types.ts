import type {
  AnchorHardness,
  AnchorStatus,
  AnchorType,
  BibleEntryStatus,
  DraftBibleKind,
  EntityStatus,
  EntityType,
  PlanItemStatus,
  PlanLevel
} from '@novel-studio/core'
import type {
  AnchorSource,
  AuditAction,
  AuditActor,
  AuditEntityType,
  BibleSource,
  PlanSource
} from '../db/projectSchema'

// ---------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------

export interface NewEntity {
  type: EntityType
  name: string
  aliases?: readonly string[]
  summary?: string
  status?: EntityStatus
  mergedIntoId?: string | null
}

export type EntityPatch = Partial<Omit<NewEntity, 'aliases'>> & {
  aliases?: readonly string[]
}

// ---------------------------------------------------------------------------
// Bible entries
// ---------------------------------------------------------------------------

export interface NewBibleEntry {
  entityId?: string | null
  kind: DraftBibleKind
  title?: string
  content: string
  constraintJson?: string | null
  version?: number
  supersedesId?: string | null
  source?: BibleSource
  status?: BibleEntryStatus
}

export type BibleEntryPatch = Partial<NewBibleEntry>

// ---------------------------------------------------------------------------
// Anchors
// ---------------------------------------------------------------------------

export interface NewAnchor {
  title: string
  description?: string
  type: AnchorType
  hardness: AnchorHardness
  status?: AnchorStatus
  source?: AnchorSource
  targetChapterStart?: number | null
  targetChapterEnd?: number | null
  targetTickStart?: number | null
  targetTickEnd?: number | null
  dependsOn?: readonly string[]
  completionEvidence?: readonly string[]
}

export type AnchorPatch = Partial<NewAnchor>

// ---------------------------------------------------------------------------
// Plan items
// ---------------------------------------------------------------------------

/**
 * A flattened plan tree row. `id` may be provided to keep parent links stable
 * across a replace; otherwise the repository generates one.
 */
export interface FlatPlanItem {
  id?: string
  parentId?: string | null
  level: PlanLevel
  title: string
  summary?: string
  beats?: readonly string[]
  constraintsJson?: string | null
  status?: PlanItemStatus
  order: number
  version?: number
  source?: PlanSource
  approvedAt?: string | null
  /** Forward-compatible references; the referenced M2+ tables do not exist yet. */
  arcId?: string | null
  volumeId?: string | null
  chapterId?: string | null
  targetChapterStart?: number | null
  targetChapterEnd?: number | null
  targetTickStart?: number | null
  targetTickEnd?: number | null
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

export interface AuditEntry {
  entityType: AuditEntityType
  entityId?: string | null
  action: AuditAction
  beforeJson?: string | null
  afterJson?: string | null
  actor?: AuditActor
  model?: string | null
  promptVersionId?: string | null
  reason?: string | null
}

export interface AuditRow {
  id: string
  entityType: AuditEntityType
  entityId: string | null
  action: AuditAction
  beforeJson: string | null
  afterJson: string | null
  actor: AuditActor
  model: string | null
  promptVersionId: string | null
  reason: string | null
  createdAt: string
}
