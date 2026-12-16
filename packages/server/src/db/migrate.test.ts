import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppError } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { applyMigrations } from './migrate'
import { openSqlite, type SqliteDatabase } from './sqlite'

function writeMigration(dir: string, name: string): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), 'CREATE TABLE widget (id TEXT PRIMARY KEY);')
}

function withTempDb(run: (db: SqliteDatabase, dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-migrate-'))
  const db = openSqlite(join(dir, 'library.db'))
  try {
    run(db, dir)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

function tableNames(db: SqliteDatabase): string[] {
  return db
    .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => row.name)
}

interface MigrationRow {
  version: number
  description: string
  applied_at: string
}

function migrationRows(db: SqliteDatabase): MigrationRow[] {
  return db
    .prepare<[], MigrationRow>('SELECT version, description, applied_at FROM schema_migrations ORDER BY version')
    .all()
}

describe('openSqlite', () => {
  it('enables WAL, foreign keys, busy timeout, and NORMAL synchronous', () => {
    withTempDb((db) => {
      expect(db.pragma('journal_mode', { simple: true })).toBe('wal')
      expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
      expect(db.pragma('busy_timeout', { simple: true })).toBe(5000)
      expect(db.pragma('synchronous', { simple: true })).toBe(1)
    })
  })

  it('closes the handle when setup fails on a corrupt database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'novel-studio-open-sqlite-'))
    try {
      const validPath = join(dir, 'valid.db')
      const valid = openSqlite(validPath)
      try {
        valid.exec('CREATE TABLE t (id TEXT PRIMARY KEY)')
      } finally {
        valid.close()
      }
      const bytes = Buffer.from(readFileSync(validPath))
      bytes[100] = 0x41
      const corruptPath = join(dir, 'project.db')
      writeFileSync(corruptPath, bytes)

      expect(() => openSqlite(corruptPath)).toThrow()
      // On Windows removing the file only succeeds if the native handle was closed.
      expect(() => rmSync(corruptPath, { force: true })).not.toThrow()
      expect(existsSync(corruptPath)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('applyMigrations', () => {
  it('applies migration files and records each version', () => {
    withTempDb((db, dir) => {
      const migrationsDir = join(dir, 'migrations')
      writeMigration(migrationsDir, '001_init.sql')

      applyMigrations(db, migrationsDir, 'test')

      expect(tableNames(db)).toEqual(['schema_migrations', 'widget'])

      const rows = migrationRows(db)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ version: 1, description: 'init' })
      expect(Number.isFinite(Date.parse(rows[0].applied_at))).toBe(true)
    })
  })

  it('is idempotent when applied twice', () => {
    withTempDb((db, dir) => {
      const migrationsDir = join(dir, 'migrations')
      writeMigration(migrationsDir, '001_init.sql')

      applyMigrations(db, migrationsDir, 'test')

      expect(() => applyMigrations(db, migrationsDir, 'test')).not.toThrow()
      expect(migrationRows(db).map((row) => row.version)).toEqual([1])
    })
  })

  it('rolls back a failed migration and leaves earlier versions intact', () => {
    withTempDb((db, dir) => {
      const migrationsDir = join(dir, 'migrations')
      mkdirSync(migrationsDir)
      writeFileSync(join(migrationsDir, '001_ok.sql'), 'CREATE TABLE first_table (id TEXT PRIMARY KEY);')

      applyMigrations(db, migrationsDir, 'test')

      writeFileSync(
        join(migrationsDir, '002_bad.sql'),
        "CREATE TABLE second_table (id TEXT PRIMARY KEY);\nINSERT INTO missing_table (id) VALUES ('x');"
      )

      expect(() => applyMigrations(db, migrationsDir, 'test')).toThrow(/002_bad\.sql/)
      expect(migrationRows(db).map((row) => row.version)).toEqual([1])
      expect(tableNames(db)).toContain('first_table')
      expect(tableNames(db)).not.toContain('second_table')
    })
  })

  it('refuses a database recorded by a newer schema before applying migrations', () => {
    withTempDb((db, dir) => {
      const migrationsDir = join(dir, 'migrations')
      writeMigration(migrationsDir, '001_init.sql')
      db.exec(
        `CREATE TABLE schema_migrations (
           version INTEGER PRIMARY KEY,
           description TEXT NOT NULL,
           applied_at TEXT NOT NULL
         )`
      )
      db.prepare<[number, string, string]>(
        'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
      ).run(2, 'future', new Date().toISOString())

      let error: unknown
      try {
        applyMigrations(db, migrationsDir, 'test')
      } catch (caught) {
        error = caught
      }

      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('SCHEMA_TOO_NEW')
      expect((error as AppError).message).toContain('版本 2')
      expect((error as AppError).message).toContain('版本 1')
      expect(tableNames(db)).not.toContain('widget')
      expect(migrationRows(db).map((row) => row.version)).toEqual([2])
    })
  })

  it('rejects filenames that do not match NNN_description.sql', () => {
    withTempDb((db, dir) => {
      const migrationsDir = join(dir, 'migrations')
      mkdirSync(migrationsDir)
      writeFileSync(join(migrationsDir, '1_bad.sql'), 'SELECT 1;')

      expect(() => applyMigrations(db, migrationsDir, 'test')).toThrow(/invalid migration filename/i)
      expect(migrationRows(db)).toEqual([])
    })
  })
})
