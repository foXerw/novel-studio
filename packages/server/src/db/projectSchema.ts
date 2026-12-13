import {
  ANCHOR_HARDNESSES,
  ANCHOR_STATUSES,
  ANCHOR_TYPES,
  BIBLE_ENTRY_STATUSES,
  DRAFT_BIBLE_KINDS,
  ENTITY_STATUSES,
  ENTITY_TYPES,
  JOB_STATUSES,
  PERMISSION_MODES,
  PLAN_ITEM_STATUSES,
  PLAN_LEVELS,
  REVIEW_PRESETS
} from '@novel-studio/core'
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn
} from 'drizzle-orm/sqlite-core'

/**
 * Drizzle mirror of the M1 `project.db` tables created by
 * `migrations/project/001_init.sql` (see `docs/02-data-model.md` §3.2, §4.2,
 * §4.3, §4.8).
 *
 * The SQL migration owns the physical schema; these definitions provide typed
 * query building. `schema_migrations` is created by the migration runner and is
 * intentionally not mirrored here. `arcs`, `volumes`, `chapters`, `facts`,
 * `summaries`, `reviews`, `change_sets`, `style_profiles`, `foreshadows`, and
 * `job_events` are deferred to M2+.
 */

export const ENTITY_ALIAS_KINDS = ['name', 'nickname', 'title', 'pronoun', 'other'] as const
export type EntityAliasKind = (typeof ENTITY_ALIAS_KINDS)[number]

export const BIBLE_SOURCES = ['human', 'ai'] as const
export type BibleSource = (typeof BIBLE_SOURCES)[number]

export const ANCHOR_SOURCES = ['user', 'ai'] as const
export type AnchorSource = (typeof ANCHOR_SOURCES)[number]

export const PLAN_SOURCES = ['user', 'ai'] as const
export type PlanSource = (typeof PLAN_SOURCES)[number]

export const AUDIT_ENTITY_TYPES = [
  'chapter',
  'bible',
  'plan',
  'anchor',
  'fact',
  'entity',
  'project'
] as const
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number]

export const AUDIT_ACTIONS = [
  'create',
  'update',
  'supersede',
  'delete',
  'approve',
  'rollback'
] as const
export type AuditAction = (typeof AUDIT_ACTIONS)[number]

export const AUDIT_ACTORS = ['user', 'ai', 'system'] as const
export type AuditActor = (typeof AUDIT_ACTORS)[number]

/** Single-row project metadata table (docs/02-data-model.md §3.2). */
export const project = sqliteTable('project', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  genre: text('genre'),
  seedText: text('seed_text'),
  premise: text('premise'),
  targetLength: integer('target_length'),
  language: text('language').notNull().default('zh-CN'),
  permissionMode: text('permission_mode', { enum: PERMISSION_MODES }).notNull().default('director'),
  reviewPreset: text('review_preset', { enum: REVIEW_PRESETS }).notNull().default('standard'),
  defaultProviderId: text('default_provider_id'),
  aiSettingsJson: text('ai_settings_json'),
  storyContractJson: text('story_contract_json'),
  planningHorizonJson: text('planning_horizon_json'),
  styleProfileId: text('style_profile_id'),
  ledgerVersion: integer('ledger_version').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
})

export const entities = sqliteTable(
  'entities',
  {
    id: text('id').primaryKey(),
    type: text('type', { enum: ENTITY_TYPES }).notNull(),
    name: text('name').notNull(),
    aliasesJson: text('aliases_json', { mode: 'json' }).$type<string[]>().notNull(),
    summary: text('summary'),
    status: text('status', { enum: ENTITY_STATUSES }).notNull().default('active'),
    mergedIntoId: text('merged_into_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    index('idx_entities_type').on(table.type),
    index('idx_entities_name').on(table.name),
    index('idx_entities_status').on(table.status)
  ]
)

export const entityAliases = sqliteTable(
  'entity_aliases',
  {
    id: text('id').primaryKey(),
    entityId: text('entity_id')
      .notNull()
      .references(() => entities.id, { onDelete: 'cascade' }),
    alias: text('alias').notNull(),
    kind: text('kind', { enum: ENTITY_ALIAS_KINDS }).notNull().default('name'),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    uniqueIndex('uq_entity_aliases_entity_alias').on(table.entityId, table.alias),
    index('idx_entity_aliases_alias').on(table.alias)
  ]
)

export const bibleEntries = sqliteTable(
  'bible_entries',
  {
    id: text('id').primaryKey(),
    entityId: text('entity_id').references(() => entities.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: DRAFT_BIBLE_KINDS }).notNull(),
    title: text('title'),
    content: text('content').notNull(),
    constraintJson: text('constraint_json'),
    version: integer('version').notNull().default(1),
    supersedesId: text('supersedes_id'),
    source: text('source', { enum: BIBLE_SOURCES }).notNull().default('human'),
    status: text('status', { enum: BIBLE_ENTRY_STATUSES }).notNull().default('active'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    index('idx_bible_entries_entity_id').on(table.entityId),
    index('idx_bible_entries_kind').on(table.kind),
    index('idx_bible_entries_status').on(table.status)
  ]
)

export const anchors = sqliteTable(
  'anchors',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    description: text('description'),
    type: text('type', { enum: ANCHOR_TYPES }).notNull(),
    hardness: text('hardness', { enum: ANCHOR_HARDNESSES }).notNull(),
    status: text('status', { enum: ANCHOR_STATUSES }).notNull().default('planned'),
    source: text('source', { enum: ANCHOR_SOURCES }).notNull().default('user'),
    approvedAt: text('approved_at'),
    targetChapterStart: integer('target_chapter_start'),
    targetChapterEnd: integer('target_chapter_end'),
    targetTickStart: integer('target_tick_start'),
    targetTickEnd: integer('target_tick_end'),
    dependsOnJson: text('depends_on_json', { mode: 'json' }).$type<string[]>(),
    completionEvidenceJson: text('completion_evidence_json', { mode: 'json' }).$type<string[]>(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    index('idx_anchors_status').on(table.status),
    index('idx_anchors_hardness').on(table.hardness),
    index('idx_anchors_approved_at').on(table.approvedAt)
  ]
)

export const planItems = sqliteTable(
  'plan_items',
  {
    id: text('id').primaryKey(),
    parentId: text('parent_id').references((): AnySQLiteColumn => planItems.id, {
      onDelete: 'cascade'
    }),
    level: text('level', { enum: PLAN_LEVELS }).notNull(),
    arcId: text('arc_id'),
    volumeId: text('volume_id'),
    chapterId: text('chapter_id'),
    order: integer('order').notNull(),
    title: text('title').notNull(),
    summary: text('summary'),
    beatsJson: text('beats_json', { mode: 'json' }).$type<string[]>(),
    constraintsJson: text('constraints_json'),
    status: text('status', { enum: PLAN_ITEM_STATUSES }).notNull().default('proposed'),
    version: integer('version').notNull().default(1),
    source: text('source', { enum: PLAN_SOURCES }).notNull().default('user'),
    approvedAt: text('approved_at'),
    targetChapterStart: integer('target_chapter_start'),
    targetChapterEnd: integer('target_chapter_end'),
    targetTickStart: integer('target_tick_start'),
    targetTickEnd: integer('target_tick_end'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    index('idx_plan_items_parent_id').on(table.parentId),
    index('idx_plan_items_level').on(table.level),
    index('idx_plan_items_status').on(table.status),
    index('idx_plan_items_chapter_id').on(table.chapterId),
    index('idx_plan_items_arc_id').on(table.arcId),
    index('idx_plan_items_volume_id').on(table.volumeId)
  ]
)

export const planRevisions = sqliteTable(
  'plan_revisions',
  {
    id: text('id').primaryKey(),
    planItemId: text('plan_item_id')
      .notNull()
      .references(() => planItems.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    contentJson: text('content_json').notNull(),
    status: text('status', { enum: PLAN_ITEM_STATUSES }).notNull().default('proposed'),
    createdBy: text('created_by', { enum: PLAN_SOURCES }).notNull().default('user'),
    createdAt: text('created_at').notNull()
  },
  (table) => [uniqueIndex('uq_plan_revisions_item_version').on(table.planItemId, table.version)]
)

export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    type: text('type').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    status: text('status', { enum: JOB_STATUSES }).notNull().default('queued'),
    priority: integer('priority').notNull().default(0),
    progress: real('progress').notNull().default(0),
    inputJson: text('input_json'),
    outputJson: text('output_json'),
    model: text('model'),
    promptVersionId: text('prompt_version_id'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    costEstimate: real('cost_estimate'),
    error: text('error'),
    cancelRequested: integer('cancel_requested', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
    startedAt: text('started_at'),
    finishedAt: text('finished_at')
  },
  (table) => [
    index('idx_jobs_status').on(table.status),
    index('idx_jobs_type').on(table.type),
    index('idx_jobs_created_at').on(table.createdAt)
  ]
)

export const auditLog = sqliteTable('audit_log', {
  id: text('id').primaryKey(),
  entityType: text('entity_type', { enum: AUDIT_ENTITY_TYPES }).notNull(),
  entityId: text('entity_id'),
  action: text('action', { enum: AUDIT_ACTIONS }).notNull(),
  beforeJson: text('before_json'),
  afterJson: text('after_json'),
  actor: text('actor', { enum: AUDIT_ACTORS }).notNull(),
  model: text('model'),
  promptVersionId: text('prompt_version_id'),
  reason: text('reason'),
  createdAt: text('created_at').notNull()
})

export const projectSchema = {
  project,
  entities,
  entityAliases,
  bibleEntries,
  anchors,
  planItems,
  planRevisions,
  jobs,
  auditLog
}

export type ProjectSchema = typeof projectSchema
