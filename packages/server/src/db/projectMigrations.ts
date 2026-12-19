import initSql from './migrations/project/001_init.sql?raw'
import chaptersSql from './migrations/project/002_chapters.sql?raw'
import consistencySql from './migrations/project/003_consistency.sql?raw'
import reviewSql from './migrations/project/004_review.sql?raw'
import reviewPromptVersionSql from './migrations/project/005_review_prompt_version.sql?raw'
import revisionSql from './migrations/project/006_revision.sql?raw'
import qualitySql from './migrations/project/007_quality.sql?raw'
import storyDoctorSql from './migrations/project/008_story_doctor.sql?raw'
import reviewContextTrimSql from './migrations/project/009_review_context_trim.sql?raw'
import { applyMigrationList, type SqlMigration } from './migrate'
import type { SqliteDatabase } from './sqlite'

/**
 * Project DB migrations bundled as SQL strings.
 *
 * `?raw` is resolved by Vite/electron-vite at build time, so the SQL ships inside
 * `out/main/index.js` instead of being read from a filesystem path relative to
 * `import.meta.url` (which does not exist in the packaged app).
 */
export const PROJECT_MIGRATIONS: readonly SqlMigration[] = [
  { version: 1, description: 'init', sql: initSql, name: '001_init.sql' },
  { version: 2, description: 'chapters', sql: chaptersSql, name: '002_chapters.sql' },
  { version: 3, description: 'consistency', sql: consistencySql, name: '003_consistency.sql' },
  { version: 4, description: 'review', sql: reviewSql, name: '004_review.sql' },
  {
    version: 5,
    description: 'review prompt version',
    sql: reviewPromptVersionSql,
    name: '005_review_prompt_version.sql'
  },
  { version: 6, description: 'revision', sql: revisionSql, name: '006_revision.sql' },
  { version: 7, description: 'quality', sql: qualitySql, name: '007_quality.sql' },
  { version: 8, description: 'story doctor', sql: storyDoctorSql, name: '008_story_doctor.sql' },
  {
    version: 9,
    description: 'review context trim',
    sql: reviewContextTrimSql,
    name: '009_review_context_trim.sql'
  }
]

/** Applies the bundled project DB migrations to `db` (forward-only, idempotent). */
export function applyProjectMigrations(db: SqliteDatabase): void {
  applyMigrationList(db, PROJECT_MIGRATIONS, 'project')
}
