import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { describe, expect, it } from 'vitest'
import { projects } from './librarySchema'
import { applyMigrations } from './migrate'
import { openSqlite, type SqliteDatabase } from './sqlite'

const LIBRARY_MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/library', import.meta.url))

interface LibraryFixture {
  dir: string
  sqlite: SqliteDatabase
  db: ReturnType<typeof drizzle>
}

function createLibraryFixture(): LibraryFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-library-'))
  const sqlite = openSqlite(join(dir, 'library.db'))
  applyMigrations(sqlite, LIBRARY_MIGRATIONS_DIR, 'library')
  return { dir, sqlite, db: drizzle(sqlite) }
}

function dispose(fixture: LibraryFixture): void {
  fixture.sqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function newProjectInput(
  dir: string,
  overrides: Partial<typeof projects.$inferInsert> = {}
): typeof projects.$inferInsert {
  const now = new Date().toISOString()
  return {
    id: crypto.randomUUID(),
    name: '星海拾荒者',
    folderPath: join(dir, '星海拾荒者-00000000'),
    createdAt: now,
    updatedAt: now,
    ...overrides
  }
}

describe('librarySchema', () => {
  it('inserts a valid project row and returns it with ISO timestamps', () => {
    const fixture = createLibraryFixture()
    try {
      const input = newProjectInput(fixture.dir)
      const rows = fixture.db.insert(projects).values(input).returning().all()

      expect(rows).toHaveLength(1)
      const row = rows[0]
      expect(row.id).toBe(input.id)
      expect(row.name).toBe('星海拾荒者')
      expect(row.folderPath).toBe(input.folderPath)
      expect(row.status).toBe('active')
      expect(row.wordCount).toBe(0)
      expect(row.chapterCount).toBe(0)
      expect(row.pinned).toBe(false)
      expect(Number.isFinite(Date.parse(row.createdAt))).toBe(true)
      expect(row.createdAt.endsWith('Z')).toBe(true)
      expect(row.updatedAt).toBe(input.updatedAt)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a duplicate folder_path', () => {
    const fixture = createLibraryFixture()
    try {
      fixture.db.insert(projects).values(newProjectInput(fixture.dir)).run()

      expect(() => fixture.db.insert(projects).values(newProjectInput(fixture.dir)).run()).toThrow(/UNIQUE/)
    } finally {
      dispose(fixture)
    }
  })

  it('enforces the status CHECK constraint', () => {
    const fixture = createLibraryFixture()
    try {
      const now = new Date().toISOString()
      const insert = fixture.sqlite.prepare<[string, string, string, string, string, string]>(
        `INSERT INTO projects (id, name, folder_path, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )

      expect(() =>
        insert.run(crypto.randomUUID(), 'Bad Status', join(fixture.dir, 'bad-status'), 'deleted', now, now)
      ).toThrow(/CHECK/)
    } finally {
      dispose(fixture)
    }
  })
})
