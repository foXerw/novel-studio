import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { describe, expect, it } from 'vitest'
import { exportRecords, projects } from './librarySchema'
import { LIBRARY_MIGRATIONS, applyLibraryMigrations } from './libraryMigrations'
import { openSqlite, type SqliteDatabase } from './sqlite'

interface LibraryFixture {
  dir: string
  sqlite: SqliteDatabase
  db: ReturnType<typeof drizzle>
}

function createLibraryFixture(): LibraryFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-library-'))
  const sqlite = openSqlite(join(dir, 'library.db'))
  applyLibraryMigrations(sqlite)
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
  it('bundles the library migration SQL for packaged builds', () => {
    // R9: the SQL is imported with `?raw` so it ships inside `out/main/index.js`;
    // there is no migrations directory next to the packaged entry point.
    expect(LIBRARY_MIGRATIONS).toHaveLength(2)
    expect(LIBRARY_MIGRATIONS[0].sql).toContain('CREATE TABLE projects')
    expect(LIBRARY_MIGRATIONS[0].sql).toContain('CREATE TABLE backups')
    expect(LIBRARY_MIGRATIONS[1]).toMatchObject({
      version: 2,
      description: 'exports',
      name: '002_exports.sql'
    })
    expect(LIBRARY_MIGRATIONS[1].sql).toContain('CREATE TABLE exports')
    expect(LIBRARY_MIGRATIONS[1].sql).not.toContain('ALTER TABLE')
  })

  it('creates the v2 exports table with documented columns, indexes, and checks', () => {
    const fixture = createLibraryFixture()
    try {
      const columns = fixture.sqlite
        .prepare<[], { name: string }>('PRAGMA table_info(exports)')
        .all()
        .map((row) => row.name)
      expect(columns).toEqual([
        'id',
        'project_id',
        'format',
        'path',
        'status',
        'error',
        'created_at'
      ])

      const indexes = fixture.sqlite
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
        .all()
        .map((row) => row.name)
      expect(indexes).toEqual(
        expect.arrayContaining(['idx_exports_project_id', 'idx_exports_created_at'])
      )

      const rows = fixture.sqlite
        .prepare<[], { version: number; description: string }>(
          'SELECT version, description FROM schema_migrations ORDER BY version'
        )
        .all()
      expect(rows).toEqual([
        { version: 1, description: 'init' },
        { version: 2, description: 'exports' }
      ])

      const now = new Date().toISOString()
      const project = newProjectInput(fixture.dir)
      fixture.db.insert(projects).values(project).run()

      const insertExport = fixture.sqlite.prepare<
        [string, string, string, string, string, string | null, string]
      >(
        `INSERT INTO exports (id, project_id, format, path, status, error, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      insertExport.run('export-1', project.id, 'markdown', '/tmp/exports/export-1', 'done', null, now)
      expect(() =>
        insertExport.run('export-2', project.id, 'docx', '/tmp/exports/export-2', 'running', null, now)
      ).not.toThrow()
      expect(() =>
        insertExport.run('export-3', project.id, 'pdf', '/tmp/exports/export-3', 'error', '磁盘已满', now)
      ).not.toThrow()
      expect(() =>
        insertExport.run('export-bad-format', project.id, 'html', '/tmp/x', 'done', null, now)
      ).toThrow(/CHECK/)
      expect(() =>
        insertExport.run('export-bad-status', project.id, 'json', '/tmp/x', 'pending', null, now)
      ).toThrow(/CHECK/)
      expect(() =>
        insertExport.run('export-bad-project', 'missing-project', 'json', '/tmp/x', 'done', null, now)
      ).toThrow(/FOREIGN KEY/)

      // Deleting a project cascades its export records.
      fixture.db.delete(projects).run()
      expect(
        fixture.sqlite.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM exports').get()
      ).toEqual({ count: 0 })
    } finally {
      dispose(fixture)
    }
  })

  it('mirrors the exports table as exportRecords in the Drizzle schema', () => {
    const fixture = createLibraryFixture()
    try {
      const now = new Date().toISOString()
      const project = newProjectInput(fixture.dir)
      fixture.db.insert(projects).values(project).run()
      fixture.db
        .insert(exportRecords)
        .values({
          id: 'export-1',
          projectId: project.id,
          format: 'json',
          path: '/tmp/exports/export-1',
          status: 'done',
          error: null,
          createdAt: now
        })
        .run()

      const rows = fixture.db.select().from(exportRecords).all()
      expect(rows).toEqual([
        {
          id: 'export-1',
          projectId: project.id,
          format: 'json',
          path: '/tmp/exports/export-1',
          status: 'done',
          error: null,
          createdAt: now
        }
      ])
    } finally {
      dispose(fixture)
    }
  })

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
