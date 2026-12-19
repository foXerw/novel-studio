import {
  BACKUP_REASONS,
  EXPORT_FORMATS,
  EXPORT_RECORD_STATUSES,
  USAGE_FEATURES,
  type BackupReason
} from '@novel-studio/core'
import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'

/**
 * Drizzle mirror of the `library.db` tables created by
 * `migrations/library/001_init.sql` (M1), `002_exports.sql` (M6), and
 * `003_story_doctor_usage.sql` (M7); see `docs/02-data-model.md` §2.
 *
 * The SQL migrations own the physical schema; these definitions provide typed
 * query building. `series`, `editor_sessions`, and `templates` are deferred to
 * later milestones.
 */

const PROJECT_STATUSES = ['active', 'archived', 'trash'] as const
const AI_PROTOCOLS = ['openai_compatible', 'anthropic', 'google', 'ollama'] as const

export { BACKUP_REASONS }
export type { BackupReason }

export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    folderPath: text('folder_path').notNull().unique(),
    manifestHash: text('manifest_hash'),
    genre: text('genre'),
    status: text('status', { enum: PROJECT_STATUSES }).notNull().default('active'),
    seriesId: text('series_id'),
    coverPath: text('cover_path'),
    wordCount: integer('word_count').notNull().default(0),
    chapterCount: integer('chapter_count').notNull().default(0),
    canonChapterCount: integer('canon_chapter_count'),
    canonWordCount: integer('canon_word_count'),
    lastOpenedAt: text('last_opened_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    schemaVersion: integer('schema_version').notNull().default(1),
    pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    lastError: text('last_error')
  },
  (table) => [
    index('idx_projects_status').on(table.status),
    index('idx_projects_last_opened_at').on(table.lastOpenedAt)
  ]
)

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull()
})

export const aiProviders = sqliteTable('ai_providers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  protocol: text('protocol', { enum: AI_PROTOCOLS }).notNull(),
  baseUrl: text('base_url').notNull(),
  defaultModel: text('default_model').notNull(),
  /** Reference into the OS keychain / encrypted store; never a plaintext key. */
  keyRef: text('key_ref'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
})

export const usageLedger = sqliteTable('usage_ledger', {
  id: text('id').primaryKey(),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
  feature: text('feature', { enum: USAGE_FEATURES }).notNull(),
  providerId: text('provider_id'),
  model: text('model'),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  cachedTokens: integer('cached_tokens').notNull().default(0),
  costEstimate: real('cost_estimate'),
  createdAt: text('created_at').notNull()
})

export const aiAttempts = sqliteTable('ai_attempts', {
  id: text('id').primaryKey(),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
  feature: text('feature', { enum: USAGE_FEATURES }).notNull(),
  providerId: text('provider_id'),
  model: text('model').notNull(),
  kind: text('kind').notNull(),
  outcome: text('outcome').notNull(),
  quote: real('quote'),
  held: real('held'),
  usageId: text('usage_id').references(() => usageLedger.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull()
}, table => [index('idx_ai_attempts_month').on(table.createdAt)])

export const backups = sqliteTable('backups', {
  id: text('id').primaryKey(),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  path: text('path').notNull(),
  reason: text('reason', { enum: BACKUP_REASONS }).notNull(),
  schemaVersion: integer('schema_version').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  createdAt: text('created_at').notNull(),
  pinned: integer('pinned').notNull().default(0)
})

export const exportRecords = sqliteTable(
  'exports',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    format: text('format', { enum: EXPORT_FORMATS }).notNull(),
    path: text('path').notNull(),
    status: text('status', { enum: EXPORT_RECORD_STATUSES }).notNull(),
    error: text('error'),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    index('idx_exports_project_id').on(table.projectId),
    index('idx_exports_created_at').on(table.createdAt)
  ]
)

export const restoreAudit = sqliteTable(
  'restore_audit',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    backupId: text('backup_id').notNull(),
    backupReason: text('backup_reason', { enum: BACKUP_REASONS }).notNull(),
    backupFileName: text('backup_file_name').notNull(),
    backupCreatedAt: text('backup_created_at').notNull(),
    preRestoreBackupId: text('pre_restore_backup_id'),
    restoredAt: text('restored_at').notNull()
  },
  (table) => [index('idx_restore_audit_project_id').on(table.projectId, table.restoredAt)]
)

export const schemaMigrations = sqliteTable('schema_migrations', {
  version: integer('version').primaryKey(),
  description: text('description').notNull(),
  appliedAt: text('applied_at').notNull()
})

export const librarySchema = {
  projects,
  appSettings,
  aiProviders,
  aiAttempts,
  usageLedger,
  backups,
  exportRecords,
  restoreAudit,
  schemaMigrations
}

export type LibrarySchema = typeof librarySchema
