import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppError } from '@novel-studio/core'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { describe, expect, it } from 'vitest'
import { exportRecords, projects, restoreAudit, usageLedger } from './librarySchema'
import { LIBRARY_MIGRATIONS, applyLibraryMigrations } from './libraryMigrations'
import { applyMigrationList } from './migrate'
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
    expect(LIBRARY_MIGRATIONS).toHaveLength(7)
    expect(LIBRARY_MIGRATIONS[0].sql).toContain('CREATE TABLE projects')
    expect(LIBRARY_MIGRATIONS[0].sql).toContain('CREATE TABLE backups')
    expect(LIBRARY_MIGRATIONS[1]).toMatchObject({
      version: 2,
      description: 'exports',
      name: '002_exports.sql'
    })
    expect(LIBRARY_MIGRATIONS[1].sql).toContain('CREATE TABLE exports')
    expect(LIBRARY_MIGRATIONS[1].sql).not.toContain('ALTER TABLE')
    expect(LIBRARY_MIGRATIONS[2]).toMatchObject({
      version: 3,
      description: 'story doctor usage',
      name: '003_story_doctor_usage.sql'
    })
    expect(LIBRARY_MIGRATIONS[2].sql).toContain('CREATE TABLE usage_ledger_new')
    expect(LIBRARY_MIGRATIONS[2].sql).toContain('INSERT INTO usage_ledger_new')
    expect(LIBRARY_MIGRATIONS[2].sql).toContain('DROP TABLE usage_ledger')
    expect(LIBRARY_MIGRATIONS[2].sql).toContain(
      'ALTER TABLE usage_ledger_new RENAME TO usage_ledger'
    )
    expect(LIBRARY_MIGRATIONS[2].sql).toContain("'story_doctor'")
    expect(LIBRARY_MIGRATIONS[3]).toMatchObject({
      version: 4,
      description: 'backup pin pre restore',
      name: '004_backup_pin_pre_restore.sql'
    })
    expect(LIBRARY_MIGRATIONS[3].sql).toContain('CREATE TABLE backups_new')
    expect(LIBRARY_MIGRATIONS[3].sql).toContain('INSERT INTO backups_new')
    expect(LIBRARY_MIGRATIONS[3].sql).toContain('DROP TABLE backups')
    expect(LIBRARY_MIGRATIONS[3].sql).toContain(
      'ALTER TABLE backups_new RENAME TO backups'
    )
    expect(LIBRARY_MIGRATIONS[3].sql).toContain("'pre_restore'")
    expect(LIBRARY_MIGRATIONS[3].sql).toContain('pinned')
    expect(LIBRARY_MIGRATIONS[4]).toMatchObject({
      version: 5,
      description: 'restore audit',
      name: '005_restore_audit.sql'
    })
    expect(LIBRARY_MIGRATIONS[4].sql).toContain('CREATE TABLE restore_audit')
    expect(LIBRARY_MIGRATIONS[4].sql).toContain('pre_restore_backup_id')
    expect(LIBRARY_MIGRATIONS[4].sql).toContain('idx_restore_audit_project_id')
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
        { version: 2, description: 'exports' },
        { version: 3, description: 'story doctor usage' },
        { version: 4, description: 'backup pin pre restore' },
        { version: 5, description: 'restore audit' },
        { version: 6, description: 'canon counts' },
        { version: 7, description: 'ai attempts' }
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

  it('creates the v3 usage_ledger with documented columns and feature checks', () => {
    const fixture = createLibraryFixture()
    try {
      const columns = fixture.sqlite
        .prepare<[], { name: string }>('PRAGMA table_info(usage_ledger)')
        .all()
        .map((row) => row.name)
      expect(columns).toEqual([
        'id',
        'project_id',
        'feature',
        'provider_id',
        'model',
        'input_tokens',
        'output_tokens',
        'cached_tokens',
        'cost_estimate',
        'created_at'
      ])
      // No indexes exist on usage_ledger in v1-v3.
      expect(
        fixture.sqlite
          .prepare<[], { name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'usage_ledger' AND name NOT LIKE 'sqlite_%'"
          )
          .all()
      ).toEqual([])

      const now = new Date().toISOString()
      const project = newProjectInput(fixture.dir)
      fixture.db.insert(projects).values(project).run()
      const insertUsage = fixture.sqlite.prepare<
        [
          string,
          string | null,
          string,
          string | null,
          string | null,
          number,
          number,
          number,
          number | null,
          string
        ]
      >(
        `INSERT INTO usage_ledger (
           id, project_id, feature, provider_id, model, input_tokens, output_tokens,
           cached_tokens, cost_estimate, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      insertUsage.run(
        'usage-1',
        project.id,
        'story_doctor',
        'provider-1',
        'model-a',
        100,
        40,
        5,
        0.02,
        now
      )
      expect(
        fixture.sqlite
          .prepare<
            [string],
            {
              project_id: string | null
              feature: string
              input_tokens: number
              output_tokens: number
              cached_tokens: number
            }
          >(
            `SELECT project_id, feature, input_tokens, output_tokens, cached_tokens
             FROM usage_ledger WHERE id = ?`
          )
          .get('usage-1')
      ).toEqual({
        project_id: project.id,
        feature: 'story_doctor',
        input_tokens: 100,
        output_tokens: 40,
        cached_tokens: 5
      })

      const insertDefaults = fixture.sqlite.prepare<[string, string, string]>(
        'INSERT INTO usage_ledger (id, feature, created_at) VALUES (?, ?, ?)'
      )
      for (const feature of [
        'blueprint',
        'plan',
        'generation',
        'extraction',
        'review_l1',
        'review_l2',
        'review_l3',
        'summary',
        'impact',
        'import',
        'other'
      ]) {
        expect(() => insertDefaults.run(`usage-${feature}`, feature, now)).not.toThrow()
      }
      expect(
        fixture.sqlite
          .prepare<
            [string],
            {
              project_id: string | null
              provider_id: string | null
              input_tokens: number
              output_tokens: number
              cached_tokens: number
              cost_estimate: number | null
            }
          >(
            `SELECT project_id, provider_id, input_tokens, output_tokens, cached_tokens,
                    cost_estimate
             FROM usage_ledger WHERE id = ?`
          )
          .get('usage-other')
      ).toEqual({
        project_id: null,
        provider_id: null,
        input_tokens: 0,
        output_tokens: 0,
        cached_tokens: 0,
        cost_estimate: null
      })
      expect(() => insertDefaults.run('usage-bad', 'review', now)).toThrow(/CHECK/)
      expect(() => insertDefaults.run('usage-bad-2', 'doctor', now)).toThrow(/CHECK/)

      // Deleting a project still nulls usage_ledger.project_id.
      fixture.db.delete(projects).run()
      expect(
        fixture.sqlite
          .prepare<[string], { project_id: string | null }>(
            'SELECT project_id FROM usage_ledger WHERE id = ?'
          )
          .get('usage-1')
      ).toEqual({ project_id: null })
    } finally {
      dispose(fixture)
    }
  })

  it('upgrades an existing v2 library database preserving usage rows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'novel-studio-library-v2-upgrade-'))
    const sqlite = openSqlite(join(dir, 'library.db'))
    try {
      applyMigrationList(sqlite, LIBRARY_MIGRATIONS.slice(0, 2), 'library')
      const now = new Date().toISOString()
      sqlite
        .prepare<[string, string, string, string, string]>(
          'INSERT INTO projects (id, name, folder_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run('project-1', '旧项目', join(dir, 'old-project'), now, now)
      const insertUsage = sqlite.prepare<
        [
          string,
          string | null,
          string,
          string | null,
          string | null,
          number,
          number,
          number,
          number | null,
          string
        ]
      >(
        `INSERT INTO usage_ledger (
           id, project_id, feature, provider_id, model, input_tokens, output_tokens,
           cached_tokens, cost_estimate, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      insertUsage.run(
        'usage-1',
        'project-1',
        'review_l2',
        'provider-1',
        'model-a',
        60,
        20,
        7,
        0.01,
        now
      )
      insertUsage.run('usage-2', null, 'other', null, null, 1, 2, 0, null, '2026-12-15T10:00:00.000Z')
      expect(
        sqlite
          .prepare<[], { version: number }>(
            'SELECT version FROM schema_migrations ORDER BY version'
          )
          .all()
      ).toEqual([{ version: 1 }, { version: 2 }])

      applyLibraryMigrations(sqlite)

      expect(
        sqlite
          .prepare<[], { version: number; description: string }>(
            'SELECT version, description FROM schema_migrations ORDER BY version'
          )
          .all()
      ).toEqual([
        { version: 1, description: 'init' },
        { version: 2, description: 'exports' },
        { version: 3, description: 'story doctor usage' },
        { version: 4, description: 'backup pin pre restore' },
        { version: 5, description: 'restore audit' },
        { version: 6, description: 'canon counts' },
        { version: 7, description: 'ai attempts' }
      ])
      expect(
        sqlite
          .prepare<[], Record<string, unknown>>('SELECT * FROM usage_ledger ORDER BY id')
          .all()
      ).toEqual([
        {
          id: 'usage-1',
          project_id: 'project-1',
          feature: 'review_l2',
          provider_id: 'provider-1',
          model: 'model-a',
          input_tokens: 60,
          output_tokens: 20,
          cached_tokens: 7,
          cost_estimate: 0.01,
          created_at: now
        },
        {
          id: 'usage-2',
          project_id: null,
          feature: 'other',
          provider_id: null,
          model: null,
          input_tokens: 1,
          output_tokens: 2,
          cached_tokens: 0,
          cost_estimate: null,
          created_at: '2026-12-15T10:00:00.000Z'
        }
      ])

      // story_doctor is accepted after the rebuild; invalid values stay rejected.
      sqlite
        .prepare<[string, string, string]>(
          'INSERT INTO usage_ledger (id, feature, created_at) VALUES (?, ?, ?)'
        )
        .run('usage-doctor', 'story_doctor', now)
      expect(
        sqlite
          .prepare<[string], { feature: string }>('SELECT feature FROM usage_ledger WHERE id = ?')
          .get('usage-doctor')
      ).toEqual({ feature: 'story_doctor' })
      expect(() =>
        sqlite
          .prepare<[string, string, string]>(
            'INSERT INTO usage_ledger (id, feature, created_at) VALUES (?, ?, ?)'
          )
          .run('usage-bad', 'story-doctor', now)
      ).toThrow(/CHECK/)

      // The project foreign key survives the rebuild.
      expect(() =>
        sqlite
          .prepare<[string, string, string]>(
            `INSERT INTO usage_ledger (id, project_id, feature, created_at)
             VALUES (?, ?, 'story_doctor', ?)`
          )
          .run('usage-missing-project', 'missing-project', now)
      ).toThrow(/FOREIGN KEY/)
    } finally {
      sqlite.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('mirrors story_doctor in the usage_ledger Drizzle enum', () => {
    const fixture = createLibraryFixture()
    try {
      const now = new Date().toISOString()
      fixture.db
        .insert(usageLedger)
        .values({
          id: 'usage-doctor',
          projectId: null,
          feature: 'story_doctor',
          providerId: 'provider-1',
          model: 'model-a',
          inputTokens: 100,
          outputTokens: 40,
          cachedTokens: 5,
          costEstimate: 0.02,
          createdAt: now
        })
        .run()
      expect(fixture.db.select().from(usageLedger).all()).toEqual([
        {
          id: 'usage-doctor',
          projectId: null,
          feature: 'story_doctor',
          providerId: 'provider-1',
          model: 'model-a',
          inputTokens: 100,
          outputTokens: 40,
          cachedTokens: 5,
          costEstimate: 0.02,
          createdAt: now
        }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('upgrades v5 in place and can retry an interrupted counts migration', () => {
    const dir = mkdtempSync(join(tmpdir(), 'studio-counts-'))
    const db = openSqlite(join(dir, 'library.db'))
    try {
      applyMigrationList(db, LIBRARY_MIGRATIONS.slice(0, 5), 'library')
      db.exec("INSERT INTO projects (id, name, folder_path, created_at, updated_at, word_count) VALUES ('old', '书', '/old', 'a', 'a', 120)")
      const migration = LIBRARY_MIGRATIONS[5]!
      expect(() => applyMigrationList(db, [{ ...migration, sql: migration.sql + 'INVALID' }], 'library')).toThrow()
      expect(db.prepare('SELECT * FROM projects').get()).not.toHaveProperty('canon_word_count')
      applyLibraryMigrations(db)
      expect(db.prepare('SELECT * FROM projects').get()).toMatchObject({
        id: 'old', word_count: 120, canon_word_count: null, canon_chapter_count: null
      })
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rolls back v7 and upgrades v6 with existing usage intact', () => {
    const dir = mkdtempSync(join(tmpdir(), 'studio-attempts-'))
    const db = openSqlite(join(dir, 'library.db'))
    try {
      applyMigrationList(db, LIBRARY_MIGRATIONS.slice(0, 6), 'library')
      db.exec(`INSERT INTO usage_ledger
        (id, feature, input_tokens, output_tokens, cached_tokens, cost_estimate, created_at)
        VALUES ('old', 'generation', 42, 1, 0, 3.2, '2026-12-01')`)
      const migration = LIBRARY_MIGRATIONS[6]!
      expect(() => applyMigrationList(db, [{ ...migration, sql: migration.sql + 'INVALID' }], 'library')).toThrow()
      expect(db.pragma('table_info(ai_attempts)')).toEqual([])
      applyLibraryMigrations(db)
      expect(db.prepare('SELECT * FROM ai_attempts').all()).toEqual([])
      expect(db.prepare('SELECT * FROM usage_ledger').get()).toMatchObject({ id: 'old', cost_estimate: 3.2 })
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses a library database written by a newer schema', () => {
    const fixture = createLibraryFixture()
    try {
      fixture.sqlite
        .prepare<[number, string, string]>(
          'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
        )
        .run(8, 'future', new Date().toISOString())
      let error: unknown
      try {
        applyLibraryMigrations(fixture.sqlite)
      } catch (caught) {
        error = caught
      }
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('SCHEMA_TOO_NEW')
      expect((error as AppError).message).toContain('版本 8')
      expect(
        fixture.sqlite
          .prepare<[], { version: number }>(
            'SELECT version FROM schema_migrations ORDER BY version'
          )
          .all()
          .map((row) => row.version)
      ).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    } finally {
      dispose(fixture)
    }
  })

  it('upgrades an existing v3 library database preserving backups with pinned defaulting to false', () => {
    const dir = mkdtempSync(join(tmpdir(), 'novel-studio-library-v3-upgrade-'))
    const sqlite = openSqlite(join(dir, 'library.db'))
    try {
      applyMigrationList(sqlite, LIBRARY_MIGRATIONS.slice(0, 3), 'library')
      const now = new Date().toISOString()
      sqlite
        .prepare<[string, string, string, string, string]>(
          'INSERT INTO projects (id, name, folder_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run('project-1', '旧项目', join(dir, 'old-project'), now, now)
      sqlite
        .prepare<[string, string, string, string, number, number, string]>(
          `INSERT INTO backups (id, project_id, path, reason, schema_version, size_bytes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run('backup-old', 'project-1', join(dir, 'old-project', 'backups', 'manual.db'), 'manual', 8, 512, now)

      applyLibraryMigrations(sqlite)

      expect(
        sqlite
          .prepare<[], { name: string }>('PRAGMA table_info(backups)')
          .all()
          .map((row) => row.name)
      ).toEqual([
        'id',
        'project_id',
        'path',
        'reason',
        'schema_version',
        'size_bytes',
        'created_at',
        'pinned'
      ])
      expect(
        sqlite.prepare<[], Record<string, unknown>>('SELECT * FROM backups ORDER BY id').all()
      ).toEqual([
        {
          id: 'backup-old',
          project_id: 'project-1',
          path: join(dir, 'old-project', 'backups', 'manual.db'),
          reason: 'manual',
          schema_version: 8,
          size_bytes: 512,
          created_at: now,
          pinned: 0
        }
      ])

      const insertBackup = sqlite.prepare<
        [string, string, string, string, number, number, string, number]
      >(
        `INSERT INTO backups (id, project_id, path, reason, schema_version, size_bytes, created_at, pinned)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      expect(() =>
        insertBackup.run('backup-pre', 'project-1', join(dir, 'pre.db'), 'pre_restore', 8, 1, now, 1)
      ).not.toThrow()
      expect(() =>
        insertBackup.run('backup-pin-2', 'project-1', join(dir, 'p2.db'), 'manual', 8, 1, now, 2)
      ).toThrow(/CHECK/)
      expect(() =>
        insertBackup.run('backup-unknown', 'project-1', join(dir, 'p3.db'), 'hourly', 8, 1, now, 0)
      ).toThrow(/CHECK/)

      // Pinned rows default to 0 and invalid reasons stay rejected.
      sqlite
        .prepare<[string, string, string, string, number, number, string]>(
          `INSERT INTO backups (id, project_id, path, reason, schema_version, size_bytes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run('backup-default', 'project-1', join(dir, 'default.db'), 'manual', 8, 1, now)
      expect(
        sqlite
          .prepare<[], { id: string; pinned: number }>('SELECT id, pinned FROM backups ORDER BY id')
          .all()
      ).toEqual([
        { id: 'backup-default', pinned: 0 },
        { id: 'backup-old', pinned: 0 },
        { id: 'backup-pre', pinned: 1 }
      ])

      // Deleting a project still cascades to backups.
      sqlite.prepare<[string]>('DELETE FROM projects WHERE id = ?').run('project-1')
      expect(
        sqlite.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM backups').get()
      ).toEqual({ count: 0 })
    } finally {
      sqlite.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('creates the v5 restore_audit table with documented columns, index, checks, cascade, and Drizzle mirror', () => {
    const fixture = createLibraryFixture()
    try {
      const columns = fixture.sqlite
        .prepare<[], { name: string }>('PRAGMA table_info(restore_audit)')
        .all()
        .map((row) => row.name)
      expect(columns).toEqual([
        'id',
        'project_id',
        'backup_id',
        'backup_reason',
        'backup_file_name',
        'backup_created_at',
        'pre_restore_backup_id',
        'restored_at'
      ])
      expect(
        fixture.sqlite
          .prepare<[], { name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'restore_audit' AND name NOT LIKE 'sqlite_%'"
          )
          .all()
          .map((row) => row.name)
      ).toEqual(['idx_restore_audit_project_id'])

      const now = new Date().toISOString()
      const project = newProjectInput(fixture.dir)
      fixture.db.insert(projects).values(project).run()

      const insertAudit = fixture.sqlite.prepare<
        [string, string, string, string, string, string, string | null, string]
      >(
        `INSERT INTO restore_audit (
           id, project_id, backup_id, backup_reason, backup_file_name, backup_created_at,
           pre_restore_backup_id, restored_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      expect(() =>
        insertAudit.run(
          'audit-1',
          project.id,
          'backup-1',
          'manual',
          'manual-2026-01-02.db',
          '2026-01-02T12:00:00.000Z',
          'backup-2',
          now
        )
      ).not.toThrow()
      expect(() =>
        insertAudit.run(
          'audit-2',
          project.id,
          'backup-2',
          'pre_restore',
          'pre_restore-2026-01-03.db',
          now,
          null,
          now
        )
      ).not.toThrow()
      expect(() =>
        insertAudit.run('audit-bad-reason', project.id, 'b', 'hourly', 'x.db', now, null, now)
      ).toThrow(/CHECK/)
      expect(() =>
        insertAudit.run('audit-missing-project', 'missing-project', 'b', 'manual', 'x.db', now, null, now)
      ).toThrow(/FOREIGN KEY/)
      expect(() =>
        insertAudit.run('audit-null-backup', project.id, null as unknown as string, 'manual', 'x.db', now, null, now)
      ).toThrow(/NOT NULL/)

      expect(
        fixture.db.select().from(restoreAudit).all().map((row) => ({
          id: row.id,
          projectId: row.projectId,
          backupId: row.backupId,
          backupReason: row.backupReason,
          backupFileName: row.backupFileName,
          backupCreatedAt: row.backupCreatedAt,
          preRestoreBackupId: row.preRestoreBackupId,
          restoredAt: row.restoredAt
        }))
      ).toEqual([
        {
          id: 'audit-1',
          projectId: project.id,
          backupId: 'backup-1',
          backupReason: 'manual',
          backupFileName: 'manual-2026-01-02.db',
          backupCreatedAt: '2026-01-02T12:00:00.000Z',
          preRestoreBackupId: 'backup-2',
          restoredAt: now
        },
        {
          id: 'audit-2',
          projectId: project.id,
          backupId: 'backup-2',
          backupReason: 'pre_restore',
          backupFileName: 'pre_restore-2026-01-03.db',
          backupCreatedAt: now,
          preRestoreBackupId: null,
          restoredAt: now
        }
      ])

      // Deleting the project cascades its restore audit rows.
      fixture.db.delete(projects).run()
      expect(
        fixture.sqlite.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM restore_audit').get()
      ).toEqual({ count: 0 })
    } finally {
      dispose(fixture)
    }
  })

})
