import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { AppError } from '@novel-studio/core'
import type { SqliteDatabase } from './sqlite'

/**
 * Forward-only migration runner shared by `library.db` and `project.db`.
 *
 * Migration files must be named `NNN_description.sql` and are applied in lexical
 * order. Each file runs inside its own transaction together with the matching
 * `schema_migrations` row, so a failed migration leaves no partial schema or row.
 */

const MIGRATION_FILE_PATTERN = /^(\d{3})_(.+)\.sql$/

const CREATE_SCHEMA_MIGRATIONS = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at TEXT NOT NULL
)
`

/** A migration supplied as SQL text, suitable for bundling with the application. */
export interface SqlMigration {
  version: number
  description: string
  sql: string
  /** Display name used in error messages; defaults to `NNN_description.sql`. */
  name?: string
}

interface MigrationFile {
  version: number
  description: string
  file: string
  path: string
}

function listMigrationFiles(dir: string, label: string): MigrationFile[] {
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort()

  const migrations = files.map((file) => {
    const match = MIGRATION_FILE_PATTERN.exec(file)
    if (!match) {
      throw new Error(
        `[${label}] invalid migration filename "${file}" in ${dir}: expected NNN_description.sql`
      )
    }
    return {
      version: Number.parseInt(match[1], 10),
      description: match[2],
      file,
      path: join(dir, file)
    }
  })

  const seenVersions = new Set<number>()
  for (const migration of migrations) {
    if (seenVersions.has(migration.version)) {
      throw new Error(
        `[${label}] duplicate migration version ${migration.version} in ${migration.file}`
      )
    }
    seenVersions.add(migration.version)
  }

  return migrations
}

function migrationName(migration: SqlMigration): string {
  return migration.name ?? `${String(migration.version).padStart(3, '0')}_${migration.description}.sql`
}

/**
 * Applies a list of SQL migrations, recording each version in `schema_migrations`.
 *
 * This is the shared transaction/recording core: migrations may come from files
 * (`applyMigrations`) or from SQL bundled into the application
 * (`applyProjectMigrations`). Re-applying is a no-op; migrations are never rolled
 * back or rewritten.
 */
export function applyMigrationList(
  db: SqliteDatabase,
  migrations: readonly SqlMigration[],
  label: string
): void {
  db.exec(CREATE_SCHEMA_MIGRATIONS)

  const ordered = [...migrations].sort((a, b) => a.version - b.version)
  const seenVersions = new Set<number>()
  for (const migration of ordered) {
    if (seenVersions.has(migration.version)) {
      throw new Error(
        `[${label}] duplicate migration version ${migration.version} in ${migrationName(migration)}`
      )
    }
    seenVersions.add(migration.version)
  }

  // Refuse a database written by a newer app before touching any schema: an
  // older build cannot understand (and must not corrupt) newer content.
  const supportedVersion = ordered.reduce(
    (highest, migration) => Math.max(highest, migration.version),
    0
  )
  const appliedVersion =
    db
      .prepare<[], { version: number | null }>(
        'SELECT MAX(version) AS version FROM schema_migrations'
      )
      .get()?.version ?? 0
  if (appliedVersion > supportedVersion) {
    throw new AppError(
      'SCHEMA_TOO_NEW',
      `[${label}] 数据库 schema 版本 ${appliedVersion} 高于当前应用支持的版本 ${supportedVersion}，请升级 Novel Studio 后再打开`
    )
  }

  const appliedVersions = new Set(
    db
      .prepare<[], { version: number }>('SELECT version FROM schema_migrations')
      .all()
      .map((row) => row.version)
  )
  const recordMigration = db.prepare<[number, string, string]>(
    'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
  )

  for (const migration of ordered) {
    if (appliedVersions.has(migration.version)) {
      continue
    }

    try {
      db.transaction(() => {
        db.exec(migration.sql)
        recordMigration.run(migration.version, migration.description, new Date().toISOString())
      })()
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`[${label}] migration ${migrationName(migration)} failed: ${detail}`, {
        cause: error
      })
    }

    appliedVersions.add(migration.version)
  }
}

/**
 * Applies every not-yet-recorded migration file in `dir`.
 *
 * `label` identifies the database (`library` or `project`) in error messages.
 * Re-applying is a no-op; migrations are never rolled back or rewritten.
 */
export function applyMigrations(db: SqliteDatabase, dir: string, label: string): void {
  // Create the bookkeeping table before validating filenames so a broken
  // migrations directory still leaves a queryable (empty) history.
  db.exec(CREATE_SCHEMA_MIGRATIONS)

  const migrations = listMigrationFiles(dir, label).map((migration) => ({
    version: migration.version,
    description: migration.description,
    sql: readFileSync(migration.path, 'utf8'),
    name: migration.file
  }))

  applyMigrationList(db, migrations, label)
}
