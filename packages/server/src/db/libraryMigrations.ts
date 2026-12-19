import initSql from './migrations/library/001_init.sql?raw'
import exportsSql from './migrations/library/002_exports.sql?raw'
import storyDoctorUsageSql from './migrations/library/003_story_doctor_usage.sql?raw'
import backupPinSql from './migrations/library/004_backup_pin_pre_restore.sql?raw'
import restoreAuditSql from './migrations/library/005_restore_audit.sql?raw'
import canonCountsSql from './migrations/library/006_canon_counts.sql?raw'
import attemptsSql from './migrations/library/007_ai_attempts.sql?raw'
import { applyMigrationList, type SqlMigration } from './migrate'
import type { SqliteDatabase } from './sqlite'

/**
 * Library DB migrations bundled as SQL strings (R9).
 *
 * `?raw` is resolved by Vite/electron-vite at build time, so the SQL ships inside
 * `out/main/index.js` instead of being read from a filesystem path relative to
 * `import.meta.url` (which does not exist in the packaged app).
 */
export const LIBRARY_MIGRATIONS: readonly SqlMigration[] = [
  { version: 1, description: 'init', sql: initSql, name: '001_init.sql' },
  { version: 2, description: 'exports', sql: exportsSql, name: '002_exports.sql' },
  {
    version: 3,
    description: 'story doctor usage',
    sql: storyDoctorUsageSql,
    name: '003_story_doctor_usage.sql'
  },
  {
    version: 4,
    description: 'backup pin pre restore',
    sql: backupPinSql,
    name: '004_backup_pin_pre_restore.sql'
  },
  {
    version: 5,
    description: 'restore audit',
    sql: restoreAuditSql,
    name: '005_restore_audit.sql'
  },
  {
    version: 6,
    description: 'canon counts',
    sql: canonCountsSql,
    name: '006_canon_counts.sql'
  },
  {
    version: 7,
    description: 'ai attempts',
    sql: attemptsSql,
    name: '007_ai_attempts.sql'
  }
]

/** Applies the bundled library DB migrations to `db` (forward-only, idempotent). */
export function applyLibraryMigrations(db: SqliteDatabase): void {
  applyMigrationList(db, LIBRARY_MIGRATIONS, 'library')
}
