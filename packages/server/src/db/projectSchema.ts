import {
  ANALYSIS_STATUSES,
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
  NARRATIVE_MODES,
  PERMISSION_MODES,
  PLAN_ITEM_STATUSES,
  PLAN_LEVELS,
  REVIEW_ISSUE_CATEGORIES,
  REVIEW_ISSUE_SEVERITIES,
  REVIEW_ISSUE_STATUSES,
  REVIEW_LAYERS,
  REVIEW_PRESETS,
  REVIEW_RUN_STATUSES,
  STORY_DOCTOR_CORRECTION_STATUSES,
  STORY_DOCTOR_RUN_STATUSES,
  STYLE_PROFILE_SCOPES,
  SUMMARY_SCOPES,
  SUMMARY_STATUSES,
  TRUTH_STATUSES,
  VOLUME_STATUSES,
  type FactOverridePayload
} from '@novel-studio/core'
import { sql } from 'drizzle-orm'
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
 * Drizzle mirror of the `project.db` tables created by
 * `migrations/project/001_init.sql` (M1), `002_chapters.sql` (M2),
 * `003_consistency.sql` (M3), `004_review.sql` (M4),
 * `005_review_prompt_version.sql` (M4), `006_revision.sql` (M5),
 * `007_quality.sql` (M6), and `008_story_doctor.sql` (M7); see
 * `docs/02-data-model.md` §3.2, §4.1, §4.2, §4.3, §4.4, §4.5, §4.6, §4.7, §4.8.
 *
 * The SQL migration owns the physical schema; these definitions provide typed
 * query building. `schema_migrations` is created by the migration runner and is
 * intentionally not mirrored here. `arcs`, `scenes`, `job_events`, and the
 * M7+ Bible/plan/anchor link tables remain deferred.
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

// M3 consistency-table enums not shared with core domain types.
export const TIME_PRECISIONS = ['exact', 'approx', 'unknown'] as const
export type TimePrecision = (typeof TIME_PRECISIONS)[number]

export const FACT_STATUSES = ['active', 'superseded', 'retconned'] as const
export type FactStatus = (typeof FACT_STATUSES)[number]

export const KNOWLEDGE_TARGET_TYPES = [
  'fact',
  'event',
  'entity',
  'secret',
  'plan',
  'other'
] as const
export type KnowledgeTargetType = (typeof KNOWLEDGE_TARGET_TYPES)[number]

export const FORESHADOW_STATUSES = ['open', 'resolved', 'abandoned'] as const
export type ForeshadowStatus = (typeof FORESHADOW_STATUSES)[number]

export const FORESHADOW_IMPORTANCES = ['low', 'medium', 'high'] as const
export type ForeshadowImportance = (typeof FORESHADOW_IMPORTANCES)[number]

export const EXTRACTION_RUN_STATUSES = ['running', 'done', 'error', 'cancelled'] as const
export type ExtractionRunStatus = (typeof EXTRACTION_RUN_STATUSES)[number]

export const REVIEW_RUN_SCOPES = ['chapter', 'volume', 'arc', 'book'] as const
export type ReviewRunScope = (typeof REVIEW_RUN_SCOPES)[number]

// M5 consistency-exception / override creator enums.
export const CONSISTENCY_EXCEPTION_CREATORS = ['user'] as const
export type ConsistencyExceptionCreator = (typeof CONSISTENCY_EXCEPTION_CREATORS)[number]

export const FACT_OVERRIDE_CREATORS = ['user', 'ai'] as const
export type FactOverrideCreator = (typeof FACT_OVERRIDE_CREATORS)[number]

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

/** Approved volume plan item materialized into a volume (M2). */
export const volumes = sqliteTable('volumes', {
  id: text('id')
    .primaryKey()
    .references(() => planItems.id, { onDelete: 'restrict' }),
  /** Nullable until arcs ships in M2+. */
  arcId: text('arc_id'),
  title: text('title').notNull(),
  order: integer('order').notNull().unique(),
  summary: text('summary'),
  status: text('status', { enum: VOLUME_STATUSES }).notNull().default('planned'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
})

/** Chapter summary staging (`draft`) before canon commit promotes it (`active`). */
export const summaries = sqliteTable(
  'summaries',
  {
    id: text('id').primaryKey(),
    scope: text('scope', { enum: SUMMARY_SCOPES }).notNull(),
    targetId: text('target_id').notNull(),
    level: integer('level').notNull(),
    content: text('content').notNull(),
    sourceRevisionIdsJson: text('source_revision_ids_json', { mode: 'json' }).$type<string[]>(),
    version: integer('version').notNull().default(1),
    status: text('status', { enum: SUMMARY_STATUSES }).notNull().default('draft'),
    model: text('model'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    uniqueIndex('uq_summaries_active')
      .on(table.scope, table.targetId, table.level)
      .where(sql`${table.status} = 'active'`),
    index('idx_summaries_scope_target').on(table.scope, table.targetId),
    index('idx_summaries_status').on(table.status)
  ]
)

/** Approved chapter plan item materialized into a chapter (M2). */
export const chapters = sqliteTable(
  'chapters',
  {
    id: text('id')
      .primaryKey()
      .references(() => planItems.id, { onDelete: 'restrict' }),
    volumeId: text('volume_id').references(() => volumes.id, { onDelete: 'restrict' }),
    /** Nullable until arcs ships in M2+. */
    arcId: text('arc_id'),
    order: integer('order').notNull().unique(),
    title: text('title').notNull(),
    status: text('status', { enum: CHAPTER_STATUSES }).notNull().default('planned'),
    /** Circular with `chapter_revisions`; application transactions keep it valid. */
    canonRevisionId: text('canon_revision_id'),
    consistencyStatus: text('consistency_status', { enum: CHAPTER_CONSISTENCY_STATUSES })
      .notNull()
      .default('ok'),
    staleSince: text('stale_since'),
    verifiedLedgerVersion: integer('verified_ledger_version'),
    povEntityId: text('pov_entity_id').references(() => entities.id),
    narratorType: text('narrator_type', { enum: CHAPTER_NARRATOR_TYPES })
      .notNull()
      .default('limited'),
    storyTimeStartTick: integer('story_time_start_tick'),
    storyTimeEndTick: integer('story_time_end_tick'),
    storyTimeLabel: text('story_time_label'),
    targetWordCount: integer('target_word_count'),
    wordCount: integer('word_count').notNull().default(0),
    summaryId: text('summary_id').references(() => summaries.id),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    index('idx_chapters_volume_id').on(table.volumeId),
    index('idx_chapters_arc_id').on(table.arcId),
    index('idx_chapters_status').on(table.status),
    index('idx_chapters_consistency_status').on(table.consistencyStatus),
    index('idx_chapters_pov_entity_id').on(table.povEntityId)
  ]
)

/** Versioned Markdown chapter body; `contentText` is the single source of truth. */
export const chapterRevisions = sqliteTable(
  'chapter_revisions',
  {
    id: text('id').primaryKey(),
    chapterId: text('chapter_id')
      .notNull()
      .references(() => chapters.id, { onDelete: 'cascade' }),
    revisionNo: integer('revision_no').notNull(),
    parentRevisionId: text('parent_revision_id').references(
      (): AnySQLiteColumn => chapterRevisions.id
    ),
    rootRevisionId: text('root_revision_id'),
    contentText: text('content_text').notNull(),
    contentJson: text('content_json'),
    format: text('format').notNull().default('markdown'),
    source: text('source', { enum: CHAPTER_REVISION_SOURCES }).notNull(),
    model: text('model'),
    promptVersionId: text('prompt_version_id'),
    status: text('status', { enum: CHAPTER_REVISION_STATUSES }).notNull().default('draft'),
    wordCount: integer('word_count').notNull(),
    diffSummary: text('diff_summary'),
    /** Extraction lifecycle added by migration v3; edits mark `ready` stale. */
    analysisStatus: text('analysis_status', { enum: ANALYSIS_STATUSES }).notNull().default('none'),
    analysisError: text('analysis_error'),
    /** Exact generation-context snapshot added by migration v4; older rows are null. */
    contextJson: text('context_json'),
    createdAt: text('created_at').notNull(),
    approvedAt: text('approved_at')
  },
  (table) => [
    uniqueIndex('uq_chapter_revisions_chapter_revision').on(table.chapterId, table.revisionNo),
    uniqueIndex('uq_chapter_revisions_canon')
      .on(table.chapterId)
      .where(sql`${table.status} = 'canon'`),
    index('idx_chapter_revisions_chapter_id').on(table.chapterId),
    index('idx_chapter_revisions_status').on(table.status),
    index('idx_chapter_revisions_parent_revision_id').on(table.parentRevisionId),
    index('idx_chapter_revisions_root_revision_id').on(table.rootRevisionId)
  ]
)

// ---------------------------------------------------------------------------
// Consistency ledger (M3, migration 003)
// ---------------------------------------------------------------------------

/** Append-only fact ledger (docs/02-data-model.md §4.4). */
export const facts = sqliteTable(
  'facts',
  {
    id: text('id').primaryKey(),
    /** Null means a world-level fact. */
    subjectId: text('subject_id').references(() => entities.id),
    predicate: text('predicate', { enum: FACT_PREDICATES }).notNull(),
    objectId: text('object_id').references(() => entities.id),
    valueJson: text('value_json'),
    validFromTick: integer('valid_from_tick'),
    validToTick: integer('valid_to_tick'),
    timePrecision: text('time_precision', { enum: TIME_PRECISIONS })
      .notNull()
      .default('unknown'),
    revealedInChapterId: text('revealed_in_chapter_id'),
    revealedInOrder: integer('revealed_in_order'),
    assertedInChapterId: text('asserted_in_chapter_id'),
    sourceRevisionId: text('source_revision_id').references(() => chapterRevisions.id),
    sourceQuote: text('source_quote'),
    narrativeMode: text('narrative_mode', { enum: NARRATIVE_MODES })
      .notNull()
      .default('reality'),
    truthStatus: text('truth_status', { enum: TRUTH_STATUSES }).notNull().default('true'),
    confidence: real('confidence').notNull(),
    status: text('status', { enum: FACT_STATUSES }).notNull().default('active'),
    supersededById: text('superseded_by_id').references((): AnySQLiteColumn => facts.id),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    index('idx_facts_subject_predicate_status').on(
      table.subjectId,
      table.predicate,
      table.status
    ),
    index('idx_facts_object_predicate_status').on(
      table.objectId,
      table.predicate,
      table.status
    ),
    index('idx_facts_validity').on(table.validFromTick, table.validToTick),
    index('idx_facts_revealed_in_order').on(table.revealedInOrder),
    index('idx_facts_asserted_in_chapter_id').on(table.assertedInChapterId),
    index('idx_facts_status_truth_status').on(table.status, table.truthStatus)
  ]
)

/** Narrative reveals that change a fact's truth/mode from some chapter order on. */
export const factReveals = sqliteTable(
  'fact_reveals',
  {
    id: text('id').primaryKey(),
    factId: text('fact_id')
      .notNull()
      .references(() => facts.id),
    chapterId: text('chapter_id')
      .notNull()
      .references(() => chapters.id),
    order: integer('order').notNull(),
    truthStatus: text('truth_status', { enum: TRUTH_STATUSES }).notNull(),
    narrativeMode: text('narrative_mode', { enum: NARRATIVE_MODES }).notNull(),
    note: text('note'),
    sourceRevisionId: text('source_revision_id').references(() => chapterRevisions.id),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    uniqueIndex('uq_fact_reveals_fact_order').on(table.factId, table.order),
    index('idx_fact_reveals_fact_id').on(table.factId),
    index('idx_fact_reveals_order').on(table.order)
  ]
)

/** What a character knows, believes, forgets, or suspects (§4.4). */
export const knowledge = sqliteTable(
  'knowledge',
  {
    id: text('id').primaryKey(),
    characterId: text('character_id')
      .notNull()
      .references(() => entities.id),
    targetType: text('target_type', { enum: KNOWLEDGE_TARGET_TYPES }).notNull(),
    targetId: text('target_id'),
    propositionText: text('proposition_text'),
    learnedAtTick: integer('learned_at_tick'),
    learnedInChapterId: text('learned_in_chapter_id'),
    learnedInOrder: integer('learned_in_order'),
    status: text('status', { enum: KNOWLEDGE_STATUSES }).notNull(),
    confidence: real('confidence').notNull(),
    sourceRevisionId: text('source_revision_id'),
    sourceQuote: text('source_quote'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    index('idx_knowledge_character_id').on(table.characterId),
    index('idx_knowledge_target').on(table.targetType, table.targetId),
    index('idx_knowledge_learned_in_order').on(table.learnedInOrder),
    index('idx_knowledge_status').on(table.status)
  ]
)

/** What happened in a chapter, with story-time and participants (§4.4). */
export const events = sqliteTable(
  'events',
  {
    id: text('id').primaryKey(),
    chapterId: text('chapter_id').notNull(),
    revisionId: text('revision_id'),
    sceneId: text('scene_id'),
    orderInChapter: integer('order_in_chapter'),
    storyTick: integer('story_tick'),
    storyTimeLabel: text('story_time_label'),
    title: text('title').notNull(),
    description: text('description'),
    participantIdsJson: text('participant_ids_json', { mode: 'json' }).$type<string[]>(),
    locationId: text('location_id'),
    povEntityId: text('pov_entity_id'),
    narrativeMode: text('narrative_mode', { enum: NARRATIVE_MODES })
      .notNull()
      .default('reality'),
    truthStatus: text('truth_status', { enum: TRUTH_STATUSES }).notNull().default('true'),
    consequencesFactIdsJson: text('consequences_fact_ids_json', {
      mode: 'json'
    }).$type<string[]>(),
    sourceQuote: text('source_quote'),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    index('idx_events_chapter_id').on(table.chapterId),
    index('idx_events_story_tick').on(table.storyTick),
    index('idx_events_scene_id').on(table.sceneId)
  ]
)

/** Open/resolved setup-payoff promises (§4.3). */
export const foreshadows = sqliteTable(
  'foreshadows',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    description: text('description'),
    plantedChapterId: text('planted_chapter_id').references(() => chapters.id),
    plantedSceneId: text('planted_scene_id'),
    plannedPayoffChapterId: text('planned_payoff_chapter_id'),
    dueByChapterId: text('due_by_chapter_id'),
    resolvedChapterId: text('resolved_chapter_id'),
    status: text('status', { enum: FORESHADOW_STATUSES }).notNull().default('open'),
    importance: text('importance', { enum: FORESHADOW_IMPORTANCES }).notNull().default('medium'),
    relatedEntityIdsJson: text('related_entity_ids_json', { mode: 'json' }).$type<string[]>(),
    setupQuote: text('setup_quote'),
    payoffQuote: text('payoff_quote'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    index('idx_foreshadows_status').on(table.status),
    index('idx_foreshadows_planted_chapter_id').on(table.plantedChapterId),
    index('idx_foreshadows_planned_payoff_chapter_id').on(table.plannedPayoffChapterId),
    index('idx_foreshadows_due_by_chapter_id').on(table.dueByChapterId)
  ]
)

/** Plant/mention/payoff links between a foreshadow and a chapter (§4.3). */
export const foreshadowLinks = sqliteTable('foreshadow_links', {
  id: text('id').primaryKey(),
  foreshadowId: text('foreshadow_id').notNull(),
  chapterId: text('chapter_id').notNull(),
  sceneId: text('scene_id'),
  kind: text('kind', { enum: FORESHADOW_ACTIONS }).notNull(),
  quote: text('quote'),
  createdAt: text('created_at').notNull()
})

/** One reproducible extraction attempt per revision (§4.7). */
export const extractionRuns = sqliteTable(
  'extraction_runs',
  {
    id: text('id').primaryKey(),
    chapterId: text('chapter_id').notNull(),
    revisionId: text('revision_id').notNull(),
    model: text('model'),
    promptVersionId: text('prompt_version_id'),
    status: text('status', { enum: EXTRACTION_RUN_STATUSES }).notNull().default('running'),
    statsJson: text('stats_json', { mode: 'json' }).$type<unknown>(),
    startedAt: text('started_at'),
    finishedAt: text('finished_at'),
    error: text('error')
  },
  (table) => [
    index('idx_extraction_runs_chapter_revision').on(table.chapterId, table.revisionId)
  ]
)

/**
 * Per-revision extraction candidates (§4.7). Canon commit applies the latest
 * completed run's high-confidence rows plus rows the author accepted at any
 * confidence; rejected rows are never applied. Earlier runs remain as history.
 */
export const factCandidates = sqliteTable('fact_candidates', {
  id: text('id').primaryKey(),
  extractionRunId: text('extraction_run_id')
    .notNull()
    .references(() => extractionRuns.id),
  chapterId: text('chapter_id').notNull(),
  revisionId: text('revision_id').notNull(),
  kind: text('kind', { enum: CANDIDATE_KINDS }).notNull(),
  payloadJson: text('payload_json', { mode: 'json' }).$type<unknown>().notNull(),
  confidence: real('confidence'),
  sourceQuote: text('source_quote'),
  status: text('status', { enum: CANDIDATE_STATUSES }).notNull().default('pending'),
  createdAt: text('created_at').notNull(),
  resolvedAt: text('resolved_at')
})

/** One review pass; M4 persists deterministic L0 runs and advisory L1 runs (§4.6). */
export const reviewRuns = sqliteTable(
  'review_runs',
  {
    id: text('id').primaryKey(),
    scope: text('scope', { enum: REVIEW_RUN_SCOPES }).notNull(),
    targetId: text('target_id').notNull(),
    revisionId: text('revision_id'),
    layer: text('layer', { enum: REVIEW_LAYERS }).notNull(),
    preset: text('preset', { enum: REVIEW_PRESETS }),
    status: text('status', { enum: REVIEW_RUN_STATUSES }).notNull().default('queued'),
    model: text('model'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    costEstimate: real('cost_estimate'),
    startedAt: text('started_at'),
    finishedAt: text('finished_at'),
    error: text('error'),
    createdAt: text('created_at').notNull(),
    /** Prompt version added by migration v5; L0 (deterministic) runs keep null. */
    promptVersionId: text('prompt_version_id'),
    /** L1 context trim summary JSON added by migration v9; L0/legacy rows keep null. */
    contextTrimJson: text('context_trim_json')
  },
  (table) => [
    index('idx_review_runs_target_id').on(table.targetId),
    index('idx_review_runs_layer').on(table.layer),
    index('idx_review_runs_status').on(table.status)
  ]
)

/** Individual review findings; M4 persists both L0 and advisory L1 issues here (§4.6). */
export const reviewIssues = sqliteTable(
  'review_issues',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => reviewRuns.id),
    severity: text('severity', { enum: REVIEW_ISSUE_SEVERITIES }).notNull(),
    category: text('category', { enum: REVIEW_ISSUE_CATEGORIES }).notNull(),
    title: text('title').notNull(),
    description: text('description'),
    suggestion: text('suggestion'),
    anchorQuote: text('anchor_quote'),
    anchorParaIndex: integer('anchor_para_index'),
    anchorStart: integer('anchor_start'),
    anchorEnd: integer('anchor_end'),
    status: text('status', { enum: REVIEW_ISSUE_STATUSES }).notNull().default('open'),
    /** Dismissal reason added by migration v4; null while open. */
    resolutionReason: text('resolution_reason'),
    dedupKey: text('dedup_key'),
    exceptionId: text('exception_id'),
    targetType: text('target_type'),
    targetId: text('target_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    index('idx_review_issues_run_id').on(table.runId),
    index('idx_review_issues_status').on(table.status),
    index('idx_review_issues_severity').on(table.severity),
    index('idx_review_issues_dedup_key').on(table.dedupKey)
  ]
)

// ---------------------------------------------------------------------------
// Revision, impact, and fact overrides (M5, migration 006)
// ---------------------------------------------------------------------------

/** Directed fact dependency edges; rule-derived `requires` edges carry source `rule` (§4.4). */
export const factDependencies = sqliteTable(
  'fact_dependencies',
  {
    id: text('id').primaryKey(),
    fromFactId: text('from_fact_id').notNull(),
    toFactId: text('to_fact_id').notNull(),
    relation: text('relation', { enum: FACT_DEPENDENCY_RELATIONS }).notNull(),
    confidence: real('confidence').notNull(),
    source: text('source', { enum: FACT_DEPENDENCY_SOURCES }).notNull(),
    status: text('status', { enum: FACT_DEPENDENCY_STATUSES }).notNull().default('active'),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    uniqueIndex('uq_fact_dependencies_edge').on(
      table.fromFactId,
      table.toFactId,
      table.relation
    ),
    index('idx_fact_dependencies_from_fact_id').on(table.fromFactId),
    index('idx_fact_dependencies_to_fact_id').on(table.toFactId)
  ]
)

/** One revision or fact-correction change set (§4.7). */
export const changeSets = sqliteTable('change_sets', {
  id: text('id').primaryKey(),
  scope: text('scope', { enum: CHANGE_SET_SCOPES }).notNull(),
  targetId: text('target_id').notNull(),
  baseRevisionId: text('base_revision_id'),
  newRevisionId: text('new_revision_id'),
  status: text('status', { enum: CHANGE_SET_STATUSES }).notNull().default('draft'),
  summary: text('summary'),
  createdAt: text('created_at').notNull(),
  appliedAt: text('applied_at')
})

/** Downstream consequence recorded by a commit or fact correction (§4.7). */
export const impactItems = sqliteTable(
  'impact_items',
  {
    id: text('id').primaryKey(),
    changeSetId: text('change_set_id').notNull(),
    targetType: text('target_type', { enum: IMPACT_TARGET_TYPES }).notNull(),
    targetId: text('target_id').notNull(),
    severity: text('severity', { enum: IMPACT_SEVERITIES }).notNull(),
    reason: text('reason').notNull(),
    suggestedFix: text('suggested_fix'),
    autoFixable: integer('auto_fixable', { mode: 'boolean' }).notNull().default(false),
    status: text('status', { enum: IMPACT_STATUSES }).notNull().default('pending'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    resolutionReason: text('resolution_reason'),
    resolvedAt: text('resolved_at')
  },
  (table) => [
    index('idx_impact_items_change_set_id').on(table.changeSetId),
    index('idx_impact_items_status').on(table.status),
    index('idx_impact_items_target').on(table.targetType, table.targetId)
  ]
)

/** Evidence rows backing an impact item (§4.7). */
export const impactEvidence = sqliteTable(
  'impact_evidence',
  {
    id: text('id').primaryKey(),
    impactItemId: text('impact_item_id').notNull(),
    evidenceType: text('evidence_type', { enum: IMPACT_EVIDENCE_TYPES }).notNull(),
    evidenceId: text('evidence_id'),
    quote: text('quote'),
    createdAt: text('created_at').notNull()
  },
  (table) => [index('idx_impact_evidence_impact_item_id').on(table.impactItemId)]
)

/** Scoped, revocable author exceptions to L0 blockers (§4.7). */
export const consistencyExceptions = sqliteTable(
  'consistency_exceptions',
  {
    id: text('id').primaryKey(),
    targetType: text('target_type', { enum: CONSISTENCY_EXCEPTION_TARGET_TYPES }).notNull(),
    targetId: text('target_id').notNull(),
    reason: text('reason').notNull(),
    scope: text('scope', { enum: CONSISTENCY_EXCEPTION_SCOPES }).notNull(),
    createdBy: text('created_by', { enum: CONSISTENCY_EXCEPTION_CREATORS })
      .notNull()
      .default('user'),
    createdAt: text('created_at').notNull(),
    revokedAt: text('revoked_at')
  },
  (table) => [
    index('idx_consistency_exceptions_target').on(table.targetType, table.targetId),
    index('idx_consistency_exceptions_revoked_at').on(table.revokedAt)
  ]
)

/** Persistent author corrections to extracted facts (§4.7). */
export const factOverrides = sqliteTable(
  'fact_overrides',
  {
    id: text('id').primaryKey(),
    chapterId: text('chapter_id').notNull(),
    revisionId: text('revision_id'),
    targetFactId: text('target_fact_id'),
    matchKey: text('match_key').notNull(),
    action: text('action', { enum: FACT_OVERRIDE_ACTIONS }).notNull(),
    payloadJson: text('payload_json', { mode: 'json' }).$type<FactOverridePayload | null>(),
    scope: text('scope', { enum: FACT_OVERRIDE_SCOPES }).notNull(),
    reason: text('reason').notNull(),
    status: text('status', { enum: FACT_OVERRIDE_STATUSES }).notNull().default('active'),
    createdBy: text('created_by', { enum: FACT_OVERRIDE_CREATORS }).notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    index('idx_fact_overrides_chapter_id').on(table.chapterId),
    index('idx_fact_overrides_status').on(table.status),
    index('idx_fact_overrides_match_key').on(table.matchKey)
  ]
)

// ---------------------------------------------------------------------------
// Style profiles (M6, migration 007)
// ---------------------------------------------------------------------------

/** Persistent project/character style profile; M6 stores one project-scoped row (§4.2). */
export const styleProfiles = sqliteTable(
  'style_profiles',
  {
    id: text('id').primaryKey(),
    scope: text('scope', { enum: STYLE_PROFILE_SCOPES }).notNull().default('project'),
    entityId: text('entity_id'),
    name: text('name').notNull(),
    pov: text('pov'),
    tense: text('tense'),
    narrativeDistance: text('narrative_distance'),
    tone: text('tone'),
    sentenceRhythm: text('sentence_rhythm'),
    vocabulary: text('vocabulary'),
    dialogueStyle: text('dialogue_style'),
    bannedPhrasesJson: text('banned_phrases_json', { mode: 'json' })
      .$type<string[]>()
      .notNull(),
    sampleText: text('sample_text'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    uniqueIndex('uq_style_profiles_project')
      .on(table.scope)
      .where(sql`${table.scope} = 'project'`),
    index('idx_style_profiles_entity').on(table.entityId)
  ]
)

// ---------------------------------------------------------------------------
// Story Doctor (M7, migration 008)
// ---------------------------------------------------------------------------

/** One Story Doctor interpretation and its proposal lifecycle (docs/02-data-model.md §4.12). */
export const storyDoctorRuns = sqliteTable(
  'story_doctor_runs',
  {
    id: text('id').primaryKey(),
    message: text('message').notNull(),
    interpretation: text('interpretation').notNull(),
    status: text('status', { enum: STORY_DOCTOR_RUN_STATUSES }).notNull(),
    model: text('model'),
    promptVersionId: text('prompt_version_id'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    createdAt: text('created_at').notNull(),
    resolvedAt: text('resolved_at')
  },
  (table) => [index('idx_story_doctor_runs_created_at').on(table.createdAt)]
)

/** One persisted fact-correction proposal; `payload_json` is raw JSON text. */
export const factCorrections = sqliteTable(
  'fact_corrections',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => storyDoctorRuns.id, { onDelete: 'cascade' }),
    chapterId: text('chapter_id').notNull(),
    action: text('action', { enum: FACT_OVERRIDE_ACTIONS }).notNull(),
    factId: text('fact_id'),
    payloadJson: text('payload_json').notNull().default('{}'),
    reason: text('reason').notNull(),
    explanation: text('explanation').notNull(),
    confidence: real('confidence').notNull(),
    status: text('status', { enum: STORY_DOCTOR_CORRECTION_STATUSES })
      .notNull()
      .default('proposed'),
    overrideId: text('override_id'),
    changeSetId: text('change_set_id'),
    createdAt: text('created_at').notNull(),
    resolvedAt: text('resolved_at')
  },
  (table) => [
    index('idx_fact_corrections_run_id').on(table.runId),
    index('idx_fact_corrections_status').on(table.status)
  ]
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
  volumes,
  summaries,
  chapters,
  chapterRevisions,
  facts,
  factReveals,
  knowledge,
  events,
  foreshadows,
  foreshadowLinks,
  extractionRuns,
  factCandidates,
  reviewRuns,
  reviewIssues,
  factDependencies,
  changeSets,
  impactItems,
  impactEvidence,
  consistencyExceptions,
  factOverrides,
  styleProfiles,
  storyDoctorRuns,
  factCorrections,
  jobs,
  auditLog
}

export type ProjectSchema = typeof projectSchema
