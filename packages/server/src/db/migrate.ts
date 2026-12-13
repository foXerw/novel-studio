import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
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

/**
 * Applies every not-yet-recorded migration in `dir`.
 *
 * `label` identifies the database (`library` or `project`) in error messages.
 * Re-applying is a no-op; migrations are never rolled back or rewritten.
 */
export function applyMigrations(db: SqliteDatabase, dir: string, label: string): void {
  db.exec(CREATE_SCHEMA_MIGRATIONS)

  const migrations = listMigrationFiles(dir, label)
  const appliedVersions = new Set(
    db
      .prepare<[], { version: number }>('SELECT version FROM schema_migrations')
      .all()
      .map((row) => row.version)
  )
  const recordMigration = db.prepare<[number, string, string]>(
    'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
  )

  for (const migration of migrations) {
    if (appliedVersions.has(migration.version)) {
      continue
    }

    const sql = readFileSync(migration.path, 'utf8')

    try {
      db.transaction(() => {
        db.exec(sql)
        recordMigration.run(migration.version, migration.description, new Date().toISOString())
      })()
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`[${label}] migration ${migration.file} failed: ${detail}`, { cause: error })
    }

    appliedVersions.add(migration.version)
  }
}
