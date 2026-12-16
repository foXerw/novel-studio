import Database from 'better-sqlite3'

/** A better-sqlite3 database handle, shared by library and project databases. */
export type SqliteDatabase = Database.Database

/**
 * Opens a SQLite database with the conventions from `docs/02-data-model.md` §1.3:
 * WAL journaling, foreign keys enforced, a 5s busy timeout, and NORMAL synchronous mode.
 *
 * WAL requires a real file, so `:memory:` databases are only suitable for throwaway
 * checks in tests; use a temp file when pragma behavior matters.
 */
export function openSqlite(path: string): SqliteDatabase {
  const db = new Database(path)
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    db.pragma('busy_timeout = 5000')
    db.pragma('synchronous = NORMAL')
    return db
  } catch (error) {
    try {
      db.close()
    } catch {
      // Preserve the original setup failure.
    }
    throw error
  }
}
