import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppError, type ProjectCreateInput } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { backupProjectDatabase } from './backup'
import { PROJECT_LOCK_FILE, releaseProjectLock } from './lock'
import { ProjectRegistry } from './registry'
import { makeProjectFolderName, readProjectManifest, trashPath } from './workspace'

interface LibraryProjectRow {
  id: string
  name: string
  folder_path: string
  manifest_hash: string | null
  genre: string | null
  status: string
  series_id: string | null
  cover_path: string | null
  word_count: number
  chapter_count: number
  last_opened_at: string | null
  created_at: string
  updated_at: string
  schema_version: number
  pinned: number
  sort_order: number
  last_error: string | null
}

interface BackupRow {
  id: string
  project_id: string
  path: string
  reason: string
  schema_version: number
  size_bytes: number
  created_at: string
}

interface Fixture {
  root: string
  workspaceDir: string
  library: SqliteDatabase
  nowRef: { value: string }
  registry: ProjectRegistry
}

const START = '2026-12-13T00:00:00.000Z'

function createFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-registry-'))
  const workspaceDir = join(root, 'workspace')
  const library = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(library)
  const nowRef = { value: START }
  const registry = new ProjectRegistry({
    library,
    workspaceDir,
    now: () => nowRef.value
  })

  return { root, workspaceDir, library, nowRef, registry }
}

function dispose(fixture: Fixture): void {
  fixture.registry.close()
  fixture.library.close()
  rmSync(fixture.root, { recursive: true, force: true })
}

function newRegistry(fixture: Fixture): ProjectRegistry {
  return new ProjectRegistry({
    library: fixture.library,
    workspaceDir: fixture.workspaceDir,
    now: () => fixture.nowRef.value
  })
}

function input(overrides: Partial<ProjectCreateInput> = {}): ProjectCreateInput {
  return {
    title: '星海拾荒者',
    permissionMode: 'director',
    reviewPreset: 'standard',
    ...overrides
  }
}

function libraryRow(library: SqliteDatabase, id: string): LibraryProjectRow {
  const row = library
    .prepare<[string], LibraryProjectRow>('SELECT * FROM projects WHERE id = ?')
    .get(id)
  if (!row) {
    throw new Error(`missing library row for ${id}`)
  }
  return row
}

function projectRow(projectDir: string): Record<string, unknown> {
  const db = openSqlite(join(projectDir, 'project.db'))
  try {
    return db.prepare<[], Record<string, unknown>>('SELECT * FROM project').get() as Record<
      string,
      unknown
    >
  } finally {
    db.close()
  }
}

function readLock(projectDir: string): { pid: number; host: string; startedAt: string } {
  return JSON.parse(readFileSync(join(projectDir, PROJECT_LOCK_FILE), 'utf8')) as {
    pid: number
    host: string
    startedAt: string
  }
}

function captureError(run: () => void): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  return undefined
}

function removeDatabaseFiles(path: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(`${path}${suffix}`, { force: true })
  }
}

describe('ProjectRegistry.create', () => {
  it('creates the folder layout, manifest, project row, and library row', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(
        input({
          genre: '科幻',
          targetLength: 500000,
          permissionMode: 'chapter',
          reviewPreset: 'deep'
        })
      )

      expect(created).toMatchObject({
        name: '星海拾荒者',
        genre: '科幻',
        status: 'active',
        wordCount: 0,
        chapterCount: 0,
        lastOpenedAt: null,
        createdAt: START,
        pinned: false
      })
      expect(created.folderPath).toBe(
        join(fixture.workspaceDir, makeProjectFolderName(created.name, created.id))
      )

      expect(existsSync(join(created.folderPath, 'project.db'))).toBe(true)
      for (const subdir of ['assets', 'exports', 'backups']) {
        expect(statSync(join(created.folderPath, subdir)).isDirectory()).toBe(true)
      }

      const manifestPath = join(created.folderPath, 'project.json')
      expect(readProjectManifest(created.folderPath)).toEqual({
        schemaVersion: 1,
        projectId: created.id,
        title: '星海拾荒者',
        genre: '科幻',
        premise: '',
        createdAt: START
      })

      const row = libraryRow(fixture.library, created.id)
      expect(row).toMatchObject({
        name: '星海拾荒者',
        folder_path: created.folderPath,
        genre: '科幻',
        status: 'active',
        series_id: null,
        cover_path: null,
        word_count: 0,
        chapter_count: 0,
        last_opened_at: null,
        created_at: START,
        updated_at: START,
        schema_version: 1,
        pinned: 0,
        sort_order: 0,
        last_error: null
      })
      expect(row.manifest_hash).toBe(
        createHash('sha256').update(readFileSync(manifestPath)).digest('hex')
      )

      expect(projectRow(created.folderPath)).toMatchObject({
        id: created.id,
        title: '星海拾荒者',
        genre: '科幻',
        seed_text: null,
        premise: null,
        target_length: 500000,
        language: 'zh-CN',
        permission_mode: 'chapter',
        review_preset: 'deep',
        default_provider_id: null,
        ai_settings_json: '{}',
        story_contract_json: '{}',
        planning_horizon_json: '{}',
        style_profile_id: null,
        ledger_version: 0,
        created_at: START,
        updated_at: START
      })
    } finally {
      dispose(fixture)
    }
  })

  it('uses the documented defaults for omitted optional input', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())

      expect(created.genre).toBeNull()
      expect(libraryRow(fixture.library, created.id)).toMatchObject({
        genre: null,
        status: 'active',
        word_count: 0,
        chapter_count: 0,
        schema_version: 1
      })
      expect(projectRow(created.folderPath)).toMatchObject({
        genre: null,
        target_length: null,
        language: 'zh-CN',
        permission_mode: 'director',
        review_preset: 'standard',
        ai_settings_json: '{}',
        story_contract_json: '{}',
        planning_horizon_json: '{}',
        ledger_version: 0
      })
    } finally {
      dispose(fixture)
    }
  })
})

describe('ProjectRegistry.list', () => {
  it('returns non-trash projects newest first', () => {
    const fixture = createFixture()
    try {
      fixture.nowRef.value = '2026-12-13T00:00:00.000Z'
      const first = fixture.registry.create(input({ title: '第一部' }))
      fixture.nowRef.value = '2026-12-13T00:01:00.000Z'
      const second = fixture.registry.create(input({ title: '第二部' }))

      expect(fixture.registry.list().map((project) => project.id)).toEqual([second.id, first.id])
    } finally {
      dispose(fixture)
    }
  })
})

describe('ProjectRegistry.open', () => {
  it('sets last_opened_at, applies project migrations, and acquires the lock', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      const databasePath = join(created.folderPath, 'project.db')
      removeDatabaseFiles(databasePath)

      const empty = openSqlite(databasePath)
      empty.close()

      fixture.nowRef.value = '2026-12-13T01:00:00.000Z'
      const opened = fixture.registry.open(created.id)

      expect(opened.lastOpenedAt).toBe('2026-12-13T01:00:00.000Z')
      expect(libraryRow(fixture.library, created.id).last_opened_at).toBe(
        '2026-12-13T01:00:00.000Z'
      )

      const active = fixture.registry.getActive()
      expect(active).not.toBeNull()
      expect(active?.summary.id).toBe(created.id)

      const tables = active?.db
        .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((table) => table.name)
      expect(tables).toEqual(expect.arrayContaining(['project', 'entities', 'schema_migrations']))
      expect(
        active?.db.prepare<[], { version: number }>('SELECT version FROM schema_migrations').all()
      ).toEqual([
        { version: 1 },
        { version: 2 },
        { version: 3 },
        { version: 4 },
        { version: 5 },
        { version: 6 },
        { version: 7 },
        { version: 8 }
      ])

      expect(readLock(created.folderPath)).toMatchObject({
        pid: process.pid,
        host: hostname()
      })
      expect(Number.isFinite(Date.parse(readLock(created.folderPath).startedAt))).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('refuses a newer project schema, records last_error, and releases the lock', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      const database = openSqlite(join(created.folderPath, 'project.db'))
      try {
        database
          .prepare<[number, string, string]>(
            'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
          )
          .run(9, 'future', START)
      } finally {
        database.close()
      }

      const error = captureError(() => fixture.registry.open(created.id))
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('SCHEMA_TOO_NEW')
      expect(libraryRow(fixture.library, created.id).last_error).toContain('版本 9')
      expect(fixture.registry.getActive()).toBeNull()
      expect(existsSync(join(created.folderPath, PROJECT_LOCK_FILE))).toBe(false)

      // The lock was released, so a retry reaches the schema check again
      // instead of failing with PROJECT_LOCKED.
      const retry = captureError(() => fixture.registry.open(created.id))
      expect(retry).toBeInstanceOf(AppError)
      expect((retry as AppError).code).toBe('SCHEMA_TOO_NEW')
      expect(existsSync(join(created.folderPath, PROJECT_LOCK_FILE))).toBe(false)
    } finally {
      dispose(fixture)
    }
  })

  it('switches projects, closing the previous database and releasing its lock', () => {
    const fixture = createFixture()
    try {
      const first = fixture.registry.create(input({ title: '第一部' }))
      const second = fixture.registry.create(input({ title: '第二部' }))

      fixture.registry.open(first.id)
      const firstDb = fixture.registry.getActive()?.db
      expect(firstDb).toBeDefined()
      expect(existsSync(join(first.folderPath, PROJECT_LOCK_FILE))).toBe(true)

      fixture.registry.open(second.id)
      expect(firstDb?.open).toBe(false)
      expect(existsSync(join(first.folderPath, PROJECT_LOCK_FILE))).toBe(false)
      expect(existsSync(join(second.folderPath, PROJECT_LOCK_FILE))).toBe(true)
      expect(fixture.registry.getActive()?.summary.id).toBe(second.id)

      expect(fixture.registry.open(first.id).id).toBe(first.id)
      expect(existsSync(join(second.folderPath, PROJECT_LOCK_FILE))).toBe(false)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a second writer with PROJECT_LOCKED and recovers after close', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      fixture.registry.open(created.id)

      const second = newRegistry(fixture)
      try {
        const error = captureError(() => second.open(created.id))
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('PROJECT_LOCKED')
        expect(second.getActive()).toBeNull()

        fixture.registry.close()
        expect(second.open(created.id).id).toBe(created.id)
      } finally {
        second.close()
      }
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a second writer before touching the project database', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      const databasePath = join(created.folderPath, 'project.db')
      removeDatabaseFiles(databasePath)
      const empty = openSqlite(databasePath)
      empty.close()

      writeFileSync(
        join(created.folderPath, PROJECT_LOCK_FILE),
        JSON.stringify({
          pid: 999999,
          host: 'another-host',
          startedAt: new Date().toISOString()
        })
      )

      const error = captureError(() => fixture.registry.open(created.id))
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('PROJECT_LOCKED')

      // Lock acquisition happens first, so no migration/schema write occurred.
      const untouched = openSqlite(databasePath)
      try {
        expect(
          untouched
            .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
            .all()
        ).toEqual([])
      } finally {
        untouched.close()
      }
    } finally {
      dispose(fixture)
    }
  })

  it('closes the database and releases the lock when a post-lock write fails', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      fixture.library.exec(
        `CREATE TRIGGER fail_open
         BEFORE UPDATE ON projects
         BEGIN
           SELECT RAISE(ABORT, 'open blocked');
         END`
      )

      const error = captureError(() => fixture.registry.open(created.id))
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toMatch(/open blocked/)

      expect(fixture.registry.getActive()).toBeNull()
      expect(existsSync(join(created.folderPath, PROJECT_LOCK_FILE))).toBe(false)

      fixture.library.exec('DROP TRIGGER fail_open')
      expect(fixture.registry.open(created.id).id).toBe(created.id)
    } finally {
      dispose(fixture)
    }
  })

  it('takes over stale locks when the PID is gone or the lock is older than 24h', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      const lockPath = join(created.folderPath, PROJECT_LOCK_FILE)

      writeFileSync(
        lockPath,
        JSON.stringify({
          pid: 999999,
          host: hostname(),
          startedAt: new Date().toISOString()
        })
      )
      fixture.registry.open(created.id)
      expect(readLock(created.folderPath).pid).toBe(process.pid)
      fixture.registry.close()

      writeFileSync(
        lockPath,
        JSON.stringify({
          pid: process.pid,
          host: hostname(),
          startedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()
        })
      )
      expect(() => fixture.registry.open(created.id)).not.toThrow()
    } finally {
      dispose(fixture)
    }
  })

  it('protects a fresh partial lock but takes over an old unreadable lock', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      const lockPath = join(created.folderPath, PROJECT_LOCK_FILE)
      writeFileSync(lockPath, '')

      const error = captureError(() => fixture.registry.open(created.id))
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('PROJECT_LOCKED')
      expect(existsSync(lockPath)).toBe(true)

      const ancient = new Date(Date.now() - 60_000)
      utimesSync(lockPath, ancient, ancient)
      expect(fixture.registry.open(created.id).id).toBe(created.id)
      expect(readLock(created.folderPath).pid).toBe(process.pid)
    } finally {
      dispose(fixture)
    }
  })
})

describe('releaseProjectLock', () => {
  it('never deletes a lock owned by another host', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      const lockPath = join(created.folderPath, PROJECT_LOCK_FILE)

      writeFileSync(
        lockPath,
        JSON.stringify({
          pid: 999999,
          host: 'another-host',
          startedAt: new Date().toISOString()
        })
      )
      releaseProjectLock(created.folderPath)
      expect(existsSync(lockPath)).toBe(true)

      writeFileSync(
        lockPath,
        JSON.stringify({
          pid: process.pid,
          host: hostname(),
          startedAt: new Date().toISOString()
        })
      )
      releaseProjectLock(created.folderPath)
      expect(existsSync(lockPath)).toBe(false)
    } finally {
      dispose(fixture)
    }
  })
})

describe('ProjectRegistry.delete', () => {
  it('closes the active project, moves the folder to trash, and hides the row', () => {
    const fixture = createFixture()
    try {
      const first = fixture.registry.create(input({ title: '第一部' }))
      fixture.nowRef.value = '2026-12-13T00:01:00.000Z'
      const second = fixture.registry.create(input({ title: '第二部' }))

      fixture.registry.open(first.id)
      const activeDb = fixture.registry.getActive()?.db
      expect(activeDb).toBeDefined()

      fixture.registry.delete(first.id)

      expect(activeDb?.open).toBe(false)
      expect(fixture.registry.getActive()).toBeNull()
      expect(existsSync(first.folderPath)).toBe(false)

      const trashed = join(fixture.workspaceDir, '.trash', first.id)
      expect(existsSync(join(trashed, 'project.db'))).toBe(true)
      expect(existsSync(join(trashed, 'project.json'))).toBe(true)

      expect(fixture.registry.list().map((project) => project.id)).toEqual([second.id])
      const row = libraryRow(fixture.library, first.id)
      expect(row.status).toBe('trash')
      expect(row.folder_path).toBe(trashPath(fixture.workspaceDir, first.id))
      expect(row.folder_path).toBe(trashed)
      expect(existsSync(row.folder_path)).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('refuses to delete a project owned by another live writer', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      fixture.registry.open(created.id)

      const second = newRegistry(fixture)
      const error = captureError(() => second.delete(created.id))
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('PROJECT_LOCKED')
      expect(existsSync(created.folderPath)).toBe(true)
      expect(libraryRow(fixture.library, created.id).status).toBe('active')

      fixture.registry.close()
      second.delete(created.id)
      expect(libraryRow(fixture.library, created.id).status).toBe('trash')
      expect(existsSync(trashPath(fixture.workspaceDir, created.id))).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('moves the folder back when the trash update fails', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      fixture.library.exec(
        `CREATE TRIGGER fail_delete
         BEFORE UPDATE ON projects
         BEGIN
           SELECT RAISE(ABORT, 'delete blocked');
         END`
      )

      const error = captureError(() => fixture.registry.delete(created.id))
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toMatch(/delete blocked/)

      expect(existsSync(created.folderPath)).toBe(true)
      expect(existsSync(trashPath(fixture.workspaceDir, created.id))).toBe(false)
      expect(existsSync(join(created.folderPath, PROJECT_LOCK_FILE))).toBe(false)
      expect(libraryRow(fixture.library, created.id)).toMatchObject({
        status: 'active',
        folder_path: created.folderPath
      })

      fixture.library.exec('DROP TRIGGER fail_delete')
      fixture.registry.delete(created.id)
      expect(libraryRow(fixture.library, created.id).folder_path).toBe(
        trashPath(fixture.workspaceDir, created.id)
      )
    } finally {
      dispose(fixture)
    }
  })
})

describe('ProjectRegistry.rename', () => {
  it('updates content truth, the manifest, and the library hash without moving the folder', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      fixture.registry.open(created.id)

      const renamed = fixture.registry.rename(created.id, '新的书名')

      expect(renamed.name).toBe('新的书名')
      expect(renamed.folderPath).toBe(created.folderPath)
      expect(libraryRow(fixture.library, created.id).name).toBe('新的书名')
      expect(readProjectManifest(created.folderPath).title).toBe('新的书名')
      expect(projectRow(created.folderPath)).toMatchObject({ title: '新的书名' })
      expect(libraryRow(fixture.library, created.id).manifest_hash).toBe(
        createHash('sha256')
          .update(readFileSync(join(created.folderPath, 'project.json')))
          .digest('hex')
      )
      expect(fixture.registry.list()[0].name).toBe('新的书名')
      expect(fixture.registry.getActive()?.summary.name).toBe('新的书名')
    } finally {
      dispose(fixture)
    }
  })

  it('refuses to rename a project owned by another live writer', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      fixture.registry.open(created.id)

      const second = newRegistry(fixture)
      const error = captureError(() => second.rename(created.id, '新的书名'))
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('PROJECT_LOCKED')
      expect(libraryRow(fixture.library, created.id).name).toBe('星海拾荒者')
      expect(readProjectManifest(created.folderPath).title).toBe('星海拾荒者')
    } finally {
      dispose(fixture)
    }
  })
})

describe('backupProjectDatabase', () => {
  it('creates a timestamped copy and records a backups row', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      fixture.registry.open(created.id)

      const active = fixture.registry.getActive()
      if (active === null) {
        throw new Error('expected an active project')
      }
      active.db
        .prepare<[string, string, string, string]>(
          `INSERT INTO entities (id, type, name, created_at, updated_at)
           VALUES (?, 'character', ?, ?, ?)`
        )
        .run('entity-1', '林澈', START, START)

      const backupPath = fixture.registry.backup(created.id, 'manual')

      expect(backupPath.startsWith(join(created.folderPath, 'backups'))).toBe(true)
      expect(backupPath).toContain('manual')
      expect(existsSync(backupPath)).toBe(true)

      const copy = openSqlite(backupPath)
      try {
        expect(
          copy.prepare<[], { version: number }>('SELECT version FROM schema_migrations').all()
        ).toEqual([
          { version: 1 },
          { version: 2 },
          { version: 3 },
          { version: 4 },
          { version: 5 },
          { version: 6 },
          { version: 7 },
          { version: 8 }
        ])
        // VACUUM INTO takes a WAL-consistent snapshot, including committed writes.
        expect(copy.prepare<[], { name: string }>('SELECT name FROM entities').all()).toEqual([
          { name: '林澈' }
        ])
      } finally {
        copy.close()
      }

      const rows = fixture.library.prepare<[], BackupRow>('SELECT * FROM backups').all()
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        project_id: created.id,
        path: backupPath,
        reason: 'manual',
        schema_version: 8,
        size_bytes: statSync(backupPath).size
      })
      expect(Number.isFinite(Date.parse(rows[0].created_at))).toBe(true)

      const second = fixture.registry.backup(created.id, 'pre_migration')
      expect(second).not.toBe(backupPath)
      expect(fixture.library.prepare<[], BackupRow>('SELECT * FROM backups').all()).toHaveLength(2)
    } finally {
      dispose(fixture)
    }
  })

  it('keeps the required two-argument helper file-only', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())

      const backupPath = backupProjectDatabase(created.folderPath, 'manual')

      expect(existsSync(backupPath)).toBe(true)
      expect(fixture.library.prepare<[], BackupRow>('SELECT * FROM backups').all()).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('leaves the project intact when a backup fails', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      const backupsDir = join(created.folderPath, 'backups')
      rmSync(backupsDir, { recursive: true, force: true })
      writeFileSync(backupsDir, 'not a directory')

      expect(() => backupProjectDatabase(created.folderPath, 'manual')).toThrow()

      expect(projectRow(created.folderPath)).toMatchObject({ id: created.id, title: '星海拾荒者' })
      expect(fixture.registry.open(created.id).id).toBe(created.id)
    } finally {
      dispose(fixture)
    }
  })
})
