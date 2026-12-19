import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { AppError, type ProjectCreateInput } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyMigrationList } from '../db/migrate'
import { PROJECT_MIGRATIONS, applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { readZip } from '../services/zipReader'
import { buildZip } from '../services/zipWriter'
import { backupProjectDatabase } from './backup'
import { PROJECT_LOCK_FILE, releaseProjectLock } from './lock'
import { ProjectRegistry } from './registry'
import {
  PROJECT_DB_FILE,
  PROJECT_MANIFEST_FILE,
  makeProjectFolderName,
  readProjectManifest,
  trashPath,
  writeProjectManifest
} from './workspace'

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

function chapterCount(database: SqliteDatabase): number {
  return (
    database
      .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM chapters')
      .get()?.count ?? 0
  )
}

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

const SOURCE_ID = 'source-project-1'
const SOURCE_TITLE = '源初之书'
const SOURCE_CREATED_AT = '2025-06-01T08:00:00.000Z'
const IMPORTED_AT = '2026-12-15T12:00:00.000Z'

interface SourceChapter {
  id: string
  title: string
  wordCount: number
  content?: string
}

interface SourceFolderOptions {
  dir: string
  id?: string
  title?: string
  genre?: string | null
  premise?: string
  createdAt?: string
  chapters?: readonly SourceChapter[]
  lock?: boolean
  assets?: Record<string, string>
}

interface SourceFolder {
  dir: string
  id: string
  title: string
  genre: string | null
  premise: string
  createdAt: string
}

function insertChapter(
  database: SqliteDatabase,
  chapter: {
    id: string
    title: string
    wordCount: number
    order: number
    status?: 'planned' | 'drafting' | 'reviewing' | 'canon'
    content?: string
  },
  createdAt: string = SOURCE_CREATED_AT
): void {
  database
    .prepare<[string, number, string, string, string]>(
      `INSERT INTO plan_items (id, level, "order", title, created_at, updated_at)
       VALUES (?, 'chapter', ?, ?, ?, ?)`
    )
    .run(chapter.id, chapter.order, chapter.title, createdAt, createdAt)
  database
    .prepare<[string, number, string, string, number, string, string]>(
      `INSERT INTO chapters (id, "order", title, status, word_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      chapter.id,
      chapter.order,
      chapter.title,
      chapter.status ?? 'canon',
      chapter.wordCount,
      createdAt,
      createdAt
    )
  if (chapter.content !== undefined) {
    const revisionId = `${chapter.id}-revision-1`
    database
      .prepare<[string, string, string, string, number, string, string]>(
        `INSERT INTO chapter_revisions (
           id, chapter_id, revision_no, root_revision_id, content_text,
           format, source, status, word_count, created_at, approved_at
         ) VALUES (?, ?, 1, ?, ?, 'markdown', 'human', 'canon', ?, ?, ?)`
      )
      .run(
        revisionId,
        chapter.id,
        revisionId,
        chapter.content,
        chapter.wordCount,
        createdAt,
        createdAt
      )
    database
      .prepare<[string, string]>('UPDATE chapters SET canon_revision_id = ? WHERE id = ?')
      .run(revisionId, chapter.id)
  }
}

function createSourceFolder(options: SourceFolderOptions): SourceFolder {
  const id = options.id ?? SOURCE_ID
  const title = options.title ?? SOURCE_TITLE
  const genre = options.genre === undefined ? '奇幻' : options.genre
  const premise = options.premise ?? '源项目简介'
  const createdAt = options.createdAt ?? SOURCE_CREATED_AT
  const { dir } = options

  mkdirSync(join(dir, 'assets'), { recursive: true })
  mkdirSync(join(dir, 'exports'), { recursive: true })
  mkdirSync(join(dir, 'backups'), { recursive: true })

  writeProjectManifest(dir, {
    schemaVersion: 1,
    projectId: id,
    title,
    genre,
    premise,
    createdAt,
    appVersion: '0.1.0'
  })

  for (const [name, content] of Object.entries(options.assets ?? {})) {
    writeFileSync(join(dir, 'assets', name), content)
  }

  if (options.lock === true) {
    writeFileSync(
      join(dir, PROJECT_LOCK_FILE),
      JSON.stringify({ pid: process.pid, host: hostname(), startedAt: createdAt })
    )
  }

  const database = openSqlite(join(dir, PROJECT_DB_FILE))
  try {
    applyProjectMigrations(database)
    database
      .prepare<[string, string, string | null, string, string, string]>(
        `INSERT INTO project (
           id, title, genre, premise, language, permission_mode, review_preset, created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'zh-CN', 'director', 'standard', ?, ?)`
      )
      .run(id, title, genre, premise, createdAt, createdAt)
    database
      .prepare<[string, string, string, string]>(
        `INSERT INTO entities (id, type, name, created_at, updated_at)
         VALUES (?, 'character', ?, ?, ?)`
      )
      .run(`${id}-entity-1`, '林澈', createdAt, createdAt)
    const chapters = options.chapters ?? []
    for (const [index, chapter] of chapters.entries()) {
      insertChapter(database, { ...chapter, order: index + 1 }, createdAt)
    }
  } finally {
    database.close()
  }

  return { dir, id, title, genre, premise, createdAt }
}

function snapshotFiles(dir: string): Record<string, string> {
  const snapshot: Record<string, string> = {}
  const walk = (current: string, prefix: string): void => {
    for (const name of readdirSync(current).sort()) {
      const fullPath = join(current, name)
      const relativePath = prefix.length === 0 ? name : `${prefix}/${name}`
      if (statSync(fullPath).isDirectory()) {
        walk(fullPath, relativePath)
      } else {
        snapshot[relativePath] = createHash('sha256')
          .update(readFileSync(fullPath))
          .digest('hex')
      }
    }
  }
  walk(dir, '')
  return snapshot
}

function workspaceListing(workspaceDir: string): string[] {
  return existsSync(workspaceDir) ? readdirSync(workspaceDir).sort() : []
}

function libraryProjectCount(library: SqliteDatabase): number {
  const row = library
    .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM projects')
    .get()
  return row?.count ?? 0
}

function findLibraryRow(library: SqliteDatabase, id: string): LibraryProjectRow | undefined {
  return library.prepare<[string], LibraryProjectRow>('SELECT * FROM projects WHERE id = ?').get(id)
}




function buildLegacyDatabase(
  databasePath: string,
  projectId: string,
  title: string,
  version: number
): void {
  const database = openSqlite(databasePath)
  try {
    applyMigrationList(
      database,
      PROJECT_MIGRATIONS.filter((migration) => migration.version <= version).map((migration) => ({
        version: migration.version,
        description: migration.description,
        sql: migration.sql,
        name: migration.name
      })),
      'project'
    )
    database
      .prepare<[string, string, string, string]>(
        `INSERT INTO project (
           id, title, genre, premise, language, permission_mode, review_preset, created_at, updated_at
         ) VALUES (?, ?, NULL, '', 'zh-CN', 'director', 'standard', ?, ?)`
      )
      .run(projectId, title, START, START)
  } finally {
    database.close()
  }
}

function createLegacyProject(
  fixture: Fixture,
  options: { id: string; title: string; version: number }
): string {
  const folderPath = join(fixture.workspaceDir, makeProjectFolderName(options.title, options.id))
  mkdirSync(join(folderPath, 'assets'), { recursive: true })
  mkdirSync(join(folderPath, 'exports'), { recursive: true })
  mkdirSync(join(folderPath, 'backups'), { recursive: true })
  writeProjectManifest(folderPath, {
    schemaVersion: 1,
    projectId: options.id,
    title: options.title,
    genre: null,
    premise: '',
    createdAt: START
  })
  buildLegacyDatabase(join(folderPath, PROJECT_DB_FILE), options.id, options.title, options.version)
  fixture.library
    .prepare<[string, string, string, string, string, number]>(
      `INSERT INTO projects (
         id, name, folder_path, status, word_count, chapter_count,
         created_at, updated_at, schema_version, pinned, sort_order
       ) VALUES (?, ?, ?, 'active', 0, 0, ?, ?, ?, 0, 0)`
    )
    .run(options.id, options.title, folderPath, START, START, options.version)
  return folderPath
}

function expectRegistryError(run: () => unknown, code: string, message?: string): void {
  const error = captureError(run)
  expect(error).toBeInstanceOf(AppError)
  expect((error as AppError).code).toBe(code)
  if (message !== undefined) {
    expect((error as AppError).message).toBe(message)
  }
}

function replaceBytes(zip: Buffer, placeholder: string, replacement: Buffer): Buffer {
  const from = Buffer.from(placeholder, 'utf8')
  expect(replacement.length).toBe(from.length)
  const copy = Buffer.from(zip)
  let cursor = 0
  let count = 0
  while (true) {
    const at = copy.indexOf(from, cursor)
    if (at === -1) break
    replacement.copy(copy, at)
    cursor = at + replacement.length
    count += 1
  }
  expect(count).toBeGreaterThan(0)
  return copy
}

function expectArchiveImportFailure(
  fixture: Fixture,
  archivePath: string,
  code: string,
  message: string
): void {
  const listingBefore = workspaceListing(fixture.workspaceDir)
  const countBefore = libraryProjectCount(fixture.library)
  const error = captureError(() => fixture.registry.importArchive(archivePath))
  expect(error).toBeInstanceOf(AppError)
  expect((error as AppError).code).toBe(code)
  expect((error as AppError).message).toBe(message)
  expect(workspaceListing(fixture.workspaceDir)).toEqual(listingBefore)
  expect(libraryProjectCount(fixture.library)).toBe(countBefore)
}

function expectImportFailure(
  fixture: Fixture,
  sourcePath: string,
  code: string,
  message: string
): void {
  const listingBefore = workspaceListing(fixture.workspaceDir)
  const countBefore = libraryProjectCount(fixture.library)
  const error = captureError(() => fixture.registry.importFolder(sourcePath))
  expect(error).toBeInstanceOf(AppError)
  expect((error as AppError).code).toBe(code)
  expect((error as AppError).message).toBe(message)
  expect(workspaceListing(fixture.workspaceDir)).toEqual(listingBefore)
  expect(libraryProjectCount(fixture.library)).toBe(countBefore)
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
        { version: 8 },
        { version: 9 }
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
          .run(10, 'future', START)
      } finally {
        database.close()
      }

      const error = captureError(() => fixture.registry.open(created.id))
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('SCHEMA_TOO_NEW')
      expect(libraryRow(fixture.library, created.id).last_error).toContain('版本 10')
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

describe('ProjectRegistry.importFolder', () => {
  it('clones a standalone project folder with a new id and preserves content', () => {
    const fixture = createFixture()
    try {
      const source = createSourceFolder({
        dir: join(fixture.root, 'standalone-source'),
        chapters: [
          {
            id: 'source-chapter-1',
            title: '第一章 启程',
            wordCount: 1200,
            content: '第一章正文内容'
          },
          {
            id: 'source-chapter-2',
            title: '第二章 归途',
            wordCount: 800,
            content: '第二章正文内容'
          }
        ],
        lock: true,
        assets: { 'cover.txt': 'cover asset', 'project.lock': 'nested lock content' }
      })
      const sourceSnapshot = snapshotFiles(source.dir)
      fixture.nowRef.value = IMPORTED_AT

      const imported = fixture.registry.importFolder(`  ${source.dir}  `)

      expect(imported.id).not.toBe(source.id)
      expect(imported).toMatchObject({
        name: source.title,
        genre: source.genre,
        status: 'active',
        folderPath: join(fixture.workspaceDir, makeProjectFolderName(source.title, imported.id)),
        wordCount: 2000,
        chapterCount: 2,
        lastOpenedAt: null,
        createdAt: IMPORTED_AT,
        pinned: false
      })
      expect(imported.folderPath.startsWith(fixture.workspaceDir)).toBe(true)
      expect(existsSync(join(imported.folderPath, PROJECT_LOCK_FILE))).toBe(false)
      expect(readFileSync(join(imported.folderPath, 'assets', 'cover.txt'), 'utf8')).toBe(
        'cover asset'
      )
      expect(readFileSync(join(imported.folderPath, 'assets', 'project.lock'), 'utf8')).toBe(
        'nested lock content'
      )

      expect(readProjectManifest(imported.folderPath)).toEqual({
        schemaVersion: 1,
        projectId: imported.id,
        title: source.title,
        genre: source.genre,
        premise: source.premise,
        createdAt: source.createdAt,
        appVersion: '0.1.0'
      })
      expect(projectRow(imported.folderPath)).toMatchObject({
        id: imported.id,
        title: source.title,
        genre: source.genre,
        premise: source.premise,
        language: 'zh-CN',
        created_at: source.createdAt
      })

      const row = libraryRow(fixture.library, imported.id)
      expect(row).toMatchObject({
        name: source.title,
        folder_path: imported.folderPath,
        genre: source.genre,
        status: 'active',
        series_id: null,
        cover_path: null,
        word_count: 2000,
        chapter_count: 2,
        last_opened_at: null,
        created_at: IMPORTED_AT,
        updated_at: IMPORTED_AT,
        schema_version: 1,
        pinned: 0,
        sort_order: 0,
        last_error: null
      })
      expect(row.manifest_hash).toBe(
        createHash('sha256')
          .update(readFileSync(join(imported.folderPath, PROJECT_MANIFEST_FILE)))
          .digest('hex')
      )

      expect(snapshotFiles(source.dir)).toEqual(sourceSnapshot)

      fixture.registry.open(imported.id)
      const active = fixture.registry.getActive()
      expect(active?.summary.id).toBe(imported.id)
      expect(
        active?.db
          .prepare<[], { id: string; title: string; word_count: number }>(
            'SELECT id, title, word_count FROM chapters ORDER BY "order"'
          )
          .all()
      ).toEqual([
        { id: 'source-chapter-1', title: '第一章 启程', word_count: 1200 },
        { id: 'source-chapter-2', title: '第二章 归途', word_count: 800 }
      ])
      expect(
        active?.db
          .prepare<[], { chapter_id: string; content_text: string }>(
            'SELECT chapter_id, content_text FROM chapter_revisions ORDER BY chapter_id'
          )
          .all()
      ).toEqual([
        { chapter_id: 'source-chapter-1', content_text: '第一章正文内容' },
        { chapter_id: 'source-chapter-2', content_text: '第二章正文内容' }
      ])
      expect(active?.db.prepare<[], { name: string }>('SELECT name FROM entities').all()).toEqual([
        { name: '林澈' }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('imports the same source folder twice as distinct projects', () => {
    const fixture = createFixture()
    try {
      const source = createSourceFolder({
        dir: join(fixture.root, 'repeat-source'),
        chapters: [{ id: 'chapter-1', title: '第一章', wordCount: 500, content: '正文' }]
      })
      fixture.nowRef.value = IMPORTED_AT
      const first = fixture.registry.importFolder(source.dir)
      fixture.nowRef.value = '2026-12-15T12:01:00.000Z'
      const second = fixture.registry.importFolder(source.dir)

      expect(first.id).not.toBe(second.id)
      expect(first.folderPath).not.toBe(second.folderPath)
      expect(first.folderPath).toBe(
        join(fixture.workspaceDir, makeProjectFolderName(source.title, first.id))
      )
      expect(second.folderPath).toBe(
        join(fixture.workspaceDir, makeProjectFolderName(source.title, second.id))
      )
      expect(fixture.registry.list().map((project) => project.id)).toEqual([second.id, first.id])
      expect(libraryProjectCount(fixture.library)).toBe(2)
      expect(readProjectManifest(first.folderPath).projectId).toBe(first.id)
      expect(readProjectManifest(second.folderPath).projectId).toBe(second.id)
      expect(projectRow(first.folderPath).id).toBe(first.id)
      expect(projectRow(second.folderPath).id).toBe(second.id)
      expect(readProjectManifest(source.dir).projectId).toBe(source.id)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects invalid paths and incomplete folders without residue', () => {
    const fixture = createFixture()
    try {
      expectImportFailure(fixture, '', 'INVALID_INPUT', '请选择项目文件夹')
      expectImportFailure(fixture, '   ', 'INVALID_INPUT', '请选择项目文件夹')
      expectImportFailure(
        fixture,
        join(fixture.root, 'missing-source'),
        'NOT_FOUND',
        '项目文件夹不存在'
      )

      const filePath = join(fixture.root, 'not-a-directory.txt')
      writeFileSync(filePath, 'plain file')
      expectImportFailure(fixture, filePath, 'NOT_FOUND', '项目文件夹不存在')

      const missingManifestDir = join(fixture.root, 'missing-manifest')
      mkdirSync(missingManifestDir, { recursive: true })
      expectImportFailure(
        fixture,
        missingManifestDir,
        'NOT_FOUND',
        '项目文件夹缺少 project.json'
      )

      const invalidJsonDir = join(fixture.root, 'invalid-json-manifest')
      mkdirSync(invalidJsonDir, { recursive: true })
      writeFileSync(join(invalidJsonDir, PROJECT_MANIFEST_FILE), '{ not valid json')
      expectImportFailure(fixture, invalidJsonDir, 'INVALID_INPUT', '项目清单无效')

      const invalidSchemaDir = join(fixture.root, 'invalid-schema-manifest')
      mkdirSync(invalidSchemaDir, { recursive: true })
      writeFileSync(
        join(invalidSchemaDir, PROJECT_MANIFEST_FILE),
        JSON.stringify({ schemaVersion: 1, projectId: 'source-id' })
      )
      expectImportFailure(fixture, invalidSchemaDir, 'INVALID_INPUT', '项目清单无效')

      const whitespaceTitleDir = join(fixture.root, 'whitespace-title-manifest')
      mkdirSync(whitespaceTitleDir, { recursive: true })
      writeProjectManifest(whitespaceTitleDir, {
        schemaVersion: 1,
        projectId: 'whitespace-title-source',
        title: '   ',
        genre: null,
        premise: '',
        createdAt: SOURCE_CREATED_AT
      })
      writeFileSync(join(whitespaceTitleDir, PROJECT_DB_FILE), 'not opened before validation')
      expectImportFailure(fixture, whitespaceTitleDir, 'INVALID_INPUT', '项目清单无效')

      const missingDatabaseDir = join(fixture.root, 'missing-database')
      mkdirSync(missingDatabaseDir, { recursive: true })
      writeProjectManifest(missingDatabaseDir, {
        schemaVersion: 1,
        projectId: 'missing-db-source',
        title: '缺少数据库',
        genre: null,
        premise: '',
        createdAt: SOURCE_CREATED_AT
      })
      expectImportFailure(fixture, missingDatabaseDir, 'NOT_FOUND', '项目文件夹缺少 project.db')
    } finally {
      dispose(fixture)
    }
  })

  it('rejects the workspace root and folders inside the workspace', () => {
    const fixture = createFixture()
    try {
      const existing = fixture.registry.create(input({ title: '已有项目' }))
      const nestedDir = join(fixture.workspaceDir, 'nested')
      mkdirSync(nestedDir, { recursive: true })
      const listingBefore = workspaceListing(fixture.workspaceDir)
      const countBefore = libraryProjectCount(fixture.library)
      const sourcePaths = [
        fixture.workspaceDir,
        `${fixture.workspaceDir}${sep}`,
        nestedDir,
        `${nestedDir}${sep}`,
        existing.folderPath
      ]
      if (process.platform === 'win32') {
        sourcePaths.push(nestedDir.toUpperCase())
      }

      for (const sourcePath of sourcePaths) {
        const error = captureError(() => fixture.registry.importFolder(sourcePath))
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('INVALID_INPUT')
        expect((error as AppError).message).toBe('不能导入工作区内的项目文件夹')
      }

      expect(workspaceListing(fixture.workspaceDir)).toEqual(listingBefore)
      expect(libraryProjectCount(fixture.library)).toBe(countBefore)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a source folder that contains the workspace without leaving residue', () => {
    const fixture = createFixture()
    try {
      fixture.registry.create(input({ title: '已有项目' }))
      const listingBefore = workspaceListing(fixture.workspaceDir)
      const countBefore = libraryProjectCount(fixture.library)
      const sourcePaths = [fixture.root, `${fixture.root}${sep}`]
      if (process.platform === 'win32') {
        sourcePaths.push(fixture.root.toUpperCase())
      }

      for (const sourcePath of sourcePaths) {
        const error = captureError(() => fixture.registry.importFolder(sourcePath))
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('INVALID_INPUT')
        expect((error as AppError).message).toBe('不能导入包含工作区的项目文件夹')
      }

      expect(workspaceListing(fixture.workspaceDir)).toEqual(listingBefore)
      expect(libraryProjectCount(fixture.library)).toBe(countBefore)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects corrupt or uninitialized project databases and removes the copied folder', () => {
    const fixture = createFixture()
    try {
      const corruptDir = join(fixture.root, 'corrupt-database')
      mkdirSync(corruptDir, { recursive: true })
      writeProjectManifest(corruptDir, {
        schemaVersion: 1,
        projectId: 'corrupt-source',
        title: '损坏数据库',
        genre: null,
        premise: '',
        createdAt: SOURCE_CREATED_AT
      })
      writeFileSync(join(corruptDir, PROJECT_DB_FILE), 'not a sqlite database')

      const corruptError = captureError(() => fixture.registry.importFolder(corruptDir))
      expect(corruptError).toBeInstanceOf(AppError)
      expect((corruptError as AppError).code).toBe('INVALID_INPUT')
      expect((corruptError as AppError).message).toBe('项目数据库无效')
      expect(workspaceListing(fixture.workspaceDir)).toEqual([])
      expect(libraryProjectCount(fixture.library)).toBe(0)

      const zeroByteDir = join(fixture.root, 'zero-byte-database')
      mkdirSync(zeroByteDir, { recursive: true })
      writeProjectManifest(zeroByteDir, {
        schemaVersion: 1,
        projectId: 'zero-byte-source',
        title: '零字节数据库',
        genre: null,
        premise: '',
        createdAt: SOURCE_CREATED_AT
      })
      writeFileSync(join(zeroByteDir, PROJECT_DB_FILE), '')
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const zeroError = captureError(() => fixture.registry.importFolder(zeroByteDir))
        expect(zeroError).toBeInstanceOf(AppError)
        expect((zeroError as AppError).code).toBe('INVALID_INPUT')
        expect((zeroError as AppError).message).toBe('项目数据库无效')
        expect(workspaceListing(fixture.workspaceDir)).toEqual([])
        expect(libraryProjectCount(fixture.library)).toBe(0)
      }

      const noRowDir = join(fixture.root, 'no-project-row')
      mkdirSync(noRowDir, { recursive: true })
      writeProjectManifest(noRowDir, {
        schemaVersion: 1,
        projectId: 'empty-row-source',
        title: '缺少项目行',
        genre: null,
        premise: '',
        createdAt: SOURCE_CREATED_AT
      })
      const noRowDatabase = openSqlite(join(noRowDir, PROJECT_DB_FILE))
      try {
        applyProjectMigrations(noRowDatabase)
      } finally {
        noRowDatabase.close()
      }

      const rowError = captureError(() => fixture.registry.importFolder(noRowDir))
      expect(rowError).toBeInstanceOf(AppError)
      expect((rowError as AppError).code).toBe('INVALID_INPUT')
      expect((rowError as AppError).message).toBe('项目数据库无效')
      expect(workspaceListing(fixture.workspaceDir)).toEqual([])
      expect(libraryProjectCount(fixture.library)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects header-valid corrupt databases with typed errors and cleans up twice', () => {
    const fixture = createFixture()
    try {
      const source = createSourceFolder({
        dir: join(fixture.root, 'header-corrupt-source'),
        chapters: [{ id: 'chapter-1', title: '第一章', wordCount: 300, content: '正文' }]
      })
      const databasePath = join(source.dir, PROJECT_DB_FILE)
      const validBytes = readFileSync(databasePath)

      const corruptPage = Buffer.from(validBytes)
      corruptPage[100] = 0x41
      writeFileSync(databasePath, corruptPage)
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const error = captureError(() => fixture.registry.importFolder(source.dir))
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('INVALID_INPUT')
        expect((error as AppError).message).toBe('项目数据库无效')
        expect(workspaceListing(fixture.workspaceDir)).toEqual([])
        expect(libraryProjectCount(fixture.library)).toBe(0)
      }

      const invalidFormat = Buffer.from(validBytes)
      invalidFormat[18] = 0
      invalidFormat[19] = 0
      writeFileSync(databasePath, invalidFormat)
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const error = captureError(() => fixture.registry.importFolder(source.dir))
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('INVALID_INPUT')
        expect((error as AppError).message).toBe('项目数据库无效')
        expect(workspaceListing(fixture.workspaceDir)).toEqual([])
        expect(libraryProjectCount(fixture.library)).toBe(0)
      }

      writeFileSync(databasePath, validBytes)
      const imported = fixture.registry.importFolder(source.dir)
      expect(imported).toMatchObject({ wordCount: 300, chapterCount: 1 })
      expect(findLibraryRow(fixture.library, imported.id)).toBeDefined()
    } finally {
      dispose(fixture)
    }
  })

  it('migrates an older-schema source database and imports zero chapters', () => {
    const fixture = createFixture()
    try {
      const sourceDir = join(fixture.root, 'old-schema-source')
      mkdirSync(sourceDir, { recursive: true })
      writeProjectManifest(sourceDir, {
        schemaVersion: 1,
        projectId: 'old-schema-source',
        title: '旧架构项目',
        genre: '悬疑',
        premise: '',
        createdAt: SOURCE_CREATED_AT
      })
      const oldDatabase = openSqlite(join(sourceDir, PROJECT_DB_FILE))
      try {
        applyMigrationList(
          oldDatabase,
          PROJECT_MIGRATIONS.filter((migration) => migration.version === 1),
          'project'
        )
        oldDatabase
          .prepare<[string, string, string, string]>(
            `INSERT INTO project (id, title, genre, created_at, updated_at)
             VALUES (?, ?, '悬疑', ?, ?)`
          )
          .run('old-schema-source', '旧架构项目', SOURCE_CREATED_AT, SOURCE_CREATED_AT)
      } finally {
        oldDatabase.close()
      }

      fixture.nowRef.value = IMPORTED_AT
      const imported = fixture.registry.importFolder(sourceDir)

      expect(imported).toMatchObject({
        name: '旧架构项目',
        genre: '悬疑',
        wordCount: 0,
        chapterCount: 0,
        lastOpenedAt: null,
        createdAt: IMPORTED_AT
      })
      expect(libraryRow(fixture.library, imported.id)).toMatchObject({
        word_count: 0,
        chapter_count: 0,
        schema_version: 1
      })
      expect(projectRow(imported.folderPath)).toMatchObject({
        id: imported.id,
        title: '旧架构项目'
      })

      fixture.registry.open(imported.id)
      const active = fixture.registry.getActive()
      expect(
        active?.db
          .prepare<[], { version: number }>(
            'SELECT version FROM schema_migrations ORDER BY version'
          )
          .all()
      ).toEqual([
        { version: 1 },
        { version: 2 },
        { version: 3 },
        { version: 4 },
        { version: 5 },
        { version: 6 },
        { version: 7 },
        { version: 8 },
        { version: 9 }
      ])
      expect(
        active?.db
          .prepare<[], { name: string }>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chapters'"
          )
          .get()
      ).toEqual({ name: 'chapters' })
    } finally {
      dispose(fixture)
    }
  })

  it('rejects junctions into the workspace and allows shared-prefix sibling folders', () => {
    const fixture = createFixture()
    try {
      const existing = fixture.registry.create(input({ title: '已有项目' }))
      const listingBefore = workspaceListing(fixture.workspaceDir)
      const countBefore = libraryProjectCount(fixture.library)

      const linkPath = join(fixture.root, 'workspace-junction')
      let linkCreated = false
      try {
        symlinkSync(
          fixture.workspaceDir,
          linkPath,
          process.platform === 'win32' ? 'junction' : 'dir'
        )
        linkCreated = true
      } catch {
        // Symlink/junction creation may be unavailable in this environment.
      }
      if (linkCreated) {
        const error = captureError(() => fixture.registry.importFolder(linkPath))
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('INVALID_INPUT')
        expect((error as AppError).message).toBe('不能导入工作区内的项目文件夹')
        expect(workspaceListing(fixture.workspaceDir)).toEqual(listingBefore)
        expect(libraryProjectCount(fixture.library)).toBe(countBefore)
      }

      const siblingDir = `${fixture.workspaceDir}-evil`
      const sibling = createSourceFolder({
        dir: siblingDir,
        chapters: [{ id: 'chapter-1', title: '第一章', wordCount: 120, content: '正文' }]
      })
      const siblingSnapshot = snapshotFiles(sibling.dir)
      const sourceLink = join(fixture.root, 'source-junction')
      let sourceLinkCreated = false
      try {
        symlinkSync(
          siblingDir,
          sourceLink,
          process.platform === 'win32' ? 'junction' : 'dir'
        )
        sourceLinkCreated = true
      } catch {
        // Symlink/junction creation may be unavailable in this environment.
      }
      const imported = fixture.registry.importFolder(sourceLinkCreated ? sourceLink : sibling.dir)

      expect(imported).toMatchObject({
        name: sibling.title,
        wordCount: 120,
        chapterCount: 1
      })
      expect(imported.folderPath).toBe(
        join(fixture.workspaceDir, makeProjectFolderName(sibling.title, imported.id))
      )
      expect(lstatSync(imported.folderPath).isSymbolicLink()).toBe(false)
      expect(snapshotFiles(sibling.dir)).toEqual(siblingSnapshot)
      expect(existsSync(existing.folderPath)).toBe(true)
      expect(libraryRow(fixture.library, existing.id).status).toBe('active')
      expect(libraryProjectCount(fixture.library)).toBe(2)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a newer project schema and removes the copied folder', () => {
    const fixture = createFixture()
    try {
      const source = createSourceFolder({ dir: join(fixture.root, 'future-schema-source') })
      const sourceDatabase = openSqlite(join(source.dir, PROJECT_DB_FILE))
      try {
        sourceDatabase
          .prepare<[number, string, string]>(
            'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
          )
          .run(999, 'future', source.createdAt)
      } finally {
        sourceDatabase.close()
      }

      const error = captureError(() => fixture.registry.importFolder(source.dir))
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('SCHEMA_TOO_NEW')
      expect((error as AppError).message).toContain('999')
      expect(workspaceListing(fixture.workspaceDir)).toEqual([])
      expect(libraryProjectCount(fixture.library)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('removes the copied folder when recording the library row fails', () => {
    const fixture = createFixture()
    try {
      const source = createSourceFolder({
        dir: join(fixture.root, 'library-failure-source'),
        chapters: [{ id: 'chapter-1', title: '第一章', wordCount: 100, content: '正文' }]
      })
      fixture.library.exec(
        `CREATE TRIGGER fail_import
         BEFORE INSERT ON projects
         BEGIN
           SELECT RAISE(ABORT, 'import blocked');
         END`
      )

      const error = captureError(() => fixture.registry.importFolder(source.dir))
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toMatch(/import blocked/)
      expect(workspaceListing(fixture.workspaceDir)).toEqual([])
      expect(libraryProjectCount(fixture.library)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })
})

describe('ProjectRegistry.syncProjectSummary', () => {
  it('keeps current and canon counts separate across revisions, failures and reopen', () => {
    const fixture = createFixture()
    try {
      const { registry, library } = fixture
      const created = registry.create(input())
      registry.open(created.id)
      const db = registry.getActive()!.db
      insertChapter(db, { id: 'one', title: '甲', order: 1, content: '旧稿', wordCount: 2 })
      insertChapter(db, { id: 'two', title: '乙', order: 2, status: 'drafting', wordCount: 5 })
      db.exec("UPDATE chapters SET status='drafting', word_count=8 WHERE id='one'")
      const counts = { chapterCount: 2, wordCount: 13, canonChapterCount: 1, canonWordCount: 2 }
      expect(registry.list()[0]).toMatchObject(counts)
      registry.close()
      expect(registry.list()[0]).toMatchObject(counts)
      library.exec('UPDATE projects SET word_count=0')
      expect(registry.open(created.id)).toMatchObject(counts)
      library.exec("CREATE TRIGGER fail_counts BEFORE UPDATE OF word_count ON projects BEGIN SELECT RAISE(FAIL, 'busy'); END")
      const active = registry.getActive()!.db
      active.exec("UPDATE chapters SET word_count=9 WHERE id='one'")
      expect(registry.list()[0]?.wordCount).toBe(14)
      expect(active.prepare("SELECT word_count FROM chapters WHERE id='one'").get()).toEqual({ word_count: 9 })
      library.exec('DROP TRIGGER fail_counts')
      expect(registry.list()[0]?.wordCount).toBe(14)
    } finally {
      dispose(fixture)
    }
  })

  it('updates counts and updated_at from the project database', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      fixture.registry.open(created.id)
      const active = fixture.registry.getActive()
      if (active === null) {
        throw new Error('expected an active project')
      }
      insertChapter(active.db, {
        id: 'chapter-1',
        title: '第一章',
        wordCount: 700,
        order: 1
      })
      insertChapter(active.db, {
        id: 'chapter-2',
        title: '第二章',
        wordCount: 1300,
        order: 2,
        status: 'planned'
      })

      fixture.nowRef.value = '2026-12-13T02:00:00.000Z'
      const synced = fixture.registry.syncProjectSummary(created.id)

      expect(synced).toMatchObject({
        id: created.id,
        name: created.name,
        genre: created.genre,
        status: 'active',
        folderPath: created.folderPath,
        wordCount: 2000,
        chapterCount: 2,
        lastOpenedAt: START,
        createdAt: START,
        pinned: false
      })
      expect(libraryRow(fixture.library, created.id)).toMatchObject({
        word_count: 2000,
        chapter_count: 2,
        last_opened_at: START,
        updated_at: '2026-12-13T02:00:00.000Z'
      })
      expect(fixture.registry.getActive()?.summary).toEqual(synced)

      active.db.prepare<[number, string]>('UPDATE chapters SET word_count = ? WHERE id = ?').run(
        500,
        'chapter-1'
      )
      insertChapter(active.db, {
        id: 'chapter-3',
        title: '第三章',
        wordCount: 250,
        order: 3,
        status: 'drafting'
      })
      fixture.nowRef.value = '2026-12-13T03:00:00.000Z'
      const refreshed = fixture.registry.syncProjectSummary(created.id)

      expect(refreshed).toMatchObject({
        wordCount: 2050,
        chapterCount: 3,
        lastOpenedAt: START
      })
      expect(libraryRow(fixture.library, created.id)).toMatchObject({
        word_count: 2050,
        chapter_count: 3,
        updated_at: '2026-12-13T03:00:00.000Z'
      })
    } finally {
      dispose(fixture)
    }
  })

  it('rejects missing projects, trashed projects, and missing project files', () => {
    const fixture = createFixture()
    try {
      const missing = captureError(() => fixture.registry.syncProjectSummary('missing-project'))
      expect(missing).toBeInstanceOf(AppError)
      expect((missing as AppError).code).toBe('NOT_FOUND')
      expect((missing as AppError).message).toBe('项目不存在')

      const created = fixture.registry.create(input())
      removeDatabaseFiles(join(created.folderPath, PROJECT_DB_FILE))
      const lost = captureError(() => fixture.registry.syncProjectSummary(created.id))
      expect(lost).toBeInstanceOf(AppError)
      expect((lost as AppError).code).toBe('NOT_FOUND')
      expect((lost as AppError).message).toBe('项目文件已丢失')

      const corrupt = fixture.registry.create(input({ title: '损坏项目' }))
      removeDatabaseFiles(join(corrupt.folderPath, PROJECT_DB_FILE))
      writeFileSync(join(corrupt.folderPath, PROJECT_DB_FILE), 'not a sqlite database')
      const corruptError = captureError(() => fixture.registry.syncProjectSummary(corrupt.id))
      expect(corruptError).toBeInstanceOf(AppError)
      expect((corruptError as AppError).code).toBe('INVALID_INPUT')
      expect((corruptError as AppError).message).toBe('项目数据库无效')

      fixture.registry.delete(created.id)
      const trashed = captureError(() => fixture.registry.syncProjectSummary(created.id))
      expect(trashed).toBeInstanceOf(AppError)
      expect((trashed as AppError).code).toBe('NOT_FOUND')
      expect((trashed as AppError).message).toBe('项目不存在')
    } finally {
      dispose(fixture)
    }
  })

  it('rejects 0-byte and header-valid corrupt databases with typed errors and closed handles', () => {
    const fixture = createFixture()
    try {
      const valid = fixture.registry.create(input({ title: '有效项目' }))
      const validBytes = readFileSync(join(valid.folderPath, PROJECT_DB_FILE))

      const zeroByte = fixture.registry.create(input({ title: '零字节项目' }))
      removeDatabaseFiles(join(zeroByte.folderPath, PROJECT_DB_FILE))
      writeFileSync(join(zeroByte.folderPath, PROJECT_DB_FILE), '')
      const zeroError = captureError(() => fixture.registry.syncProjectSummary(zeroByte.id))
      expect(zeroError).toBeInstanceOf(AppError)
      expect((zeroError as AppError).code).toBe('INVALID_INPUT')
      expect((zeroError as AppError).message).toBe('项目数据库无效')
      fixture.registry.discardNewProject(zeroByte.id)
      expect(existsSync(zeroByte.folderPath)).toBe(false)

      const corrupt = fixture.registry.create(input({ title: '页损坏项目' }))
      removeDatabaseFiles(join(corrupt.folderPath, PROJECT_DB_FILE))
      const corruptBytes = Buffer.from(validBytes)
      corruptBytes[100] = 0x41
      writeFileSync(join(corrupt.folderPath, PROJECT_DB_FILE), corruptBytes)
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const corruptError = captureError(() => fixture.registry.syncProjectSummary(corrupt.id))
        expect(corruptError).toBeInstanceOf(AppError)
        expect((corruptError as AppError).code).toBe('INVALID_INPUT')
        expect((corruptError as AppError).message).toBe('项目数据库无效')
      }
      fixture.registry.discardNewProject(corrupt.id)
      expect(existsSync(corrupt.folderPath)).toBe(false)

      expect(fixture.registry.syncProjectSummary(valid.id)).toMatchObject({
        wordCount: 0,
        chapterCount: 0
      })
    } finally {
      dispose(fixture)
    }
  })
})

describe('ProjectRegistry.discardNewProject', () => {
  it('closes the active project and removes its folder and library row', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input())
      const other = fixture.registry.create(input({ title: '另一个项目' }))
      fixture.registry.open(created.id)
      const activeDatabase = fixture.registry.getActive()?.db
      expect(activeDatabase?.open).toBe(true)

      fixture.registry.discardNewProject(created.id)

      expect(activeDatabase?.open).toBe(false)
      expect(fixture.registry.getActive()).toBeNull()
      expect(existsSync(created.folderPath)).toBe(false)
      expect(findLibraryRow(fixture.library, created.id)).toBeUndefined()
      expect(libraryProjectCount(fixture.library)).toBe(1)
      expect(existsSync(other.folderPath)).toBe(true)
      expect(libraryRow(fixture.library, other.id).status).toBe('active')
      expect(() => fixture.registry.discardNewProject(created.id)).not.toThrow()
    } finally {
      dispose(fixture)
    }
  })

  it('tolerates a missing folder or library row and leaves another active project open', () => {
    const fixture = createFixture()
    try {
      const activeProject = fixture.registry.create(input({ title: '活跃项目' }))
      const missingFolder = fixture.registry.create(input({ title: '缺文件夹项目' }))
      fixture.registry.open(activeProject.id)
      const activeDatabase = fixture.registry.getActive()?.db
      rmSync(missingFolder.folderPath, { recursive: true, force: true })

      expect(() => fixture.registry.discardNewProject(missingFolder.id)).not.toThrow()

      expect(findLibraryRow(fixture.library, missingFolder.id)).toBeUndefined()
      expect(fixture.registry.getActive()?.summary.id).toBe(activeProject.id)
      expect(activeDatabase?.open).toBe(true)
      expect(existsSync(activeProject.folderPath)).toBe(true)
      expect(libraryProjectCount(fixture.library)).toBe(1)

      expect(() => fixture.registry.discardNewProject('never-created')).not.toThrow()
      expect(libraryProjectCount(fixture.library)).toBe(1)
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
          { version: 8 },
          { version: 9 }
        ])
        // VACUUM INTO takes a WAL-consistent snapshot, including committed writes.
        expect(copy.prepare<[], { name: string }>('SELECT name FROM entities').all()).toEqual([
          { name: '林澈' }
        ])
      } finally {
        copy.close()
      }

      const rows = fixture.library.prepare<[], BackupRow>('SELECT * FROM backups').all()
      // Opening the project already took an automatic daily snapshot.
      expect(rows.map((row) => row.reason).sort()).toEqual(['daily', 'manual'])
      const manualRow = rows.find((row) => row.reason === 'manual')
      expect(manualRow).toMatchObject({
        project_id: created.id,
        path: backupPath,
        reason: 'manual',
        schema_version: 9,
        size_bytes: statSync(backupPath).size
      })
      expect(Number.isFinite(Date.parse(manualRow?.created_at ?? ''))).toBe(true)

      const second = fixture.registry.backup(created.id, 'pre_migration')
      expect(second).not.toBe(backupPath)
      expect(fixture.library.prepare<[], BackupRow>('SELECT * FROM backups').all()).toHaveLength(3)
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

describe('ProjectRegistry.exportArchive', () => {
  it('exports a consistent snapshot with manifest, assets, and custom files while excluding runtime artifacts', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '星海', genre: '奇幻' }))
      fixture.registry.open(created.id)
      const active = fixture.registry.getActive()
      if (active === null) throw new Error('expected active project')
      active.db
        .prepare<[string, string]>(
          `INSERT INTO entities (id, type, name, created_at, updated_at)
           VALUES ('entity-wal', 'character', '林澈', ?, ?)`
        )
        .run(START, START)

      mkdirSync(join(created.folderPath, 'assets', 'sub'), { recursive: true })
      writeFileSync(join(created.folderPath, 'assets', 'cover.txt'), '封面说明')
      writeFileSync(join(created.folderPath, 'assets', 'sub', 'map.txt'), '地图')
      writeFileSync(join(created.folderPath, 'notes.txt'), '作者笔记')
      writeFileSync(join(created.folderPath, 'backups', 'old.db'), 'stale backup')
      mkdirSync(join(created.folderPath, 'exports', 'snap'), { recursive: true })
      writeFileSync(join(created.folderPath, 'exports', 'snap', 'x.md'), 'export')
      writeFileSync(join(created.folderPath, '.project.json.123.tmp'), 'temp')
      writeFileSync(join(created.folderPath, '.restore-abc.db'), 'temp')
      writeFileSync(join(created.folderPath, PROJECT_LOCK_FILE), '{"pid":1,"host":"h","startedAt":"x"}')

      const destinationDir = join(fixture.root, 'dest')
      mkdirSync(destinationDir)
      const contentSnapshot = (dir: string): Record<string, string> => {
        const files = snapshotFiles(dir)
        delete files['project.db-shm']
        delete files['project.db-wal']
        return files
      }
      const before = contentSnapshot(created.folderPath)

      const result = fixture.registry.exportArchive(created.id, `  ${destinationDir}  `)
      const expectedName = `${makeProjectFolderName(created.name, created.id)}.zip`
      expect(result.path).toBe(join(destinationDir, expectedName))
      expect(existsSync(result.path)).toBe(true)
      expect(result.sizeBytes).toBe(statSync(result.path).size)
      expect(contentSnapshot(created.folderPath)).toEqual(before)

      const entries = readZip(readFileSync(result.path))
      expect(entries.map((entry) => entry.path)).toEqual([
        'project.json',
        'project.db',
        'assets/cover.txt',
        'assets/sub/map.txt',
        'notes.txt'
      ])
      expect(entries[0]?.content.toString('utf8')).toBe(
        readFileSync(join(created.folderPath, PROJECT_MANIFEST_FILE), 'utf8')
      )
      expect(entries[4]?.content.toString('utf8')).toBe('作者笔记')

      const snapshotPath = join(fixture.root, 'snapshot.db')
      writeFileSync(snapshotPath, entries[1]?.content ?? Buffer.alloc(0))
      const snapshot = openSqlite(snapshotPath)
      try {
        expect(snapshot.prepare<[], { name: string }>('SELECT name FROM entities').all()).toEqual([
          { name: '林澈' }
        ])
        expect(snapshot.prepare<[], { id: string }>('SELECT id FROM project').get()).toEqual({
          id: created.id
        })
      } finally {
        snapshot.close()
      }

      const second = fixture.registry.exportArchive(created.id, destinationDir)
      expect(second.path).toBe(join(destinationDir, expectedName.replace(/\.zip$/, '-1.zip')))
      expect(existsSync(second.path)).toBe(true)
      expect(readdirSync(destinationDir).sort()).toEqual(
        [expectedName, expectedName.replace(/\.zip$/, '-1.zip')].sort()
      )
    } finally {
      dispose(fixture)
    }
  })

  it('exports a closed project snapshot too', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '闭书' }))
      fixture.registry.open(created.id)
      fixture.registry.close()
      const destinationDir = join(fixture.root, 'dest')
      mkdirSync(destinationDir)

      const result = fixture.registry.exportArchive(created.id, destinationDir)
      const entries = readZip(readFileSync(result.path))
      expect(entries.map((entry) => entry.path)).toEqual(['project.json', 'project.db'])
    } finally {
      dispose(fixture)
    }
  })

  it('rejects invalid projects, destinations, manifests, and database failures without partial archives', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '星海' }))
      const destinationDir = join(fixture.root, 'dest')
      mkdirSync(destinationDir)

      const missingError = captureError(() =>
        fixture.registry.exportArchive('missing-project', destinationDir)
      )
      expect((missingError as AppError).code).toBe('NOT_FOUND')
      expect((missingError as AppError).message).toBe('项目不存在')

      const blankError = captureError(() => fixture.registry.exportArchive(created.id, '   '))
      expect((blankError as AppError).code).toBe('INVALID_INPUT')
      expect((blankError as AppError).message).toBe('请选择导出目录')

      const missingDest = captureError(() =>
        fixture.registry.exportArchive(created.id, join(fixture.root, 'nope'))
      )
      expect((missingDest as AppError).code).toBe('NOT_FOUND')
      expect((missingDest as AppError).message).toBe('导出目录不存在')

      const fileDest = join(fixture.root, 'dest-file')
      writeFileSync(fileDest, 'x')
      const fileDestError = captureError(() => fixture.registry.exportArchive(created.id, fileDest))
      expect((fileDestError as AppError).code).toBe('INVALID_INPUT')
      expect((fileDestError as AppError).message).toBe('导出目录无效')

      const manifestPath = join(created.folderPath, PROJECT_MANIFEST_FILE)
      const originalManifest = readFileSync(manifestPath)
      rmSync(manifestPath)
      const missingManifest = captureError(() =>
        fixture.registry.exportArchive(created.id, destinationDir)
      )
      expect((missingManifest as AppError).code).toBe('NOT_FOUND')
      expect((missingManifest as AppError).message).toBe('项目文件夹缺少 project.json')

      writeFileSync(manifestPath, '{not json')
      const invalidManifest = captureError(() =>
        fixture.registry.exportArchive(created.id, destinationDir)
      )
      expect((invalidManifest as AppError).code).toBe('INVALID_INPUT')
      expect((invalidManifest as AppError).message).toBe('项目清单无效')
      writeFileSync(manifestPath, originalManifest)

      writeFileSync(join(created.folderPath, PROJECT_DB_FILE), 'not a database')
      const badDb = captureError(() => fixture.registry.exportArchive(created.id, destinationDir))
      expect((badDb as AppError).code).toBe('INTERNAL')
      expect((badDb as AppError).message).toBe('导出项目压缩包失败，请稍后重试')
      expect(readdirSync(destinationDir)).toEqual([])

      rmSync(join(created.folderPath, PROJECT_DB_FILE))
      const missingDb = captureError(() =>
        fixture.registry.exportArchive(created.id, destinationDir)
      )
      expect((missingDb as AppError).code).toBe('NOT_FOUND')
      expect((missingDb as AppError).message).toBe('项目文件已丢失')
    } finally {
      dispose(fixture)
    }
  })
})

describe('ProjectRegistry.importArchive', () => {
  it('imports an archive as a fresh project, preserves content/assets, skips lock, and keeps the source untouched', () => {
    const fixture = createFixture()
    try {
      const sourceDir = join(fixture.root, 'source-project')
      const source = createSourceFolder({
        dir: sourceDir,
        id: 'source-id-1234',
        title: '星海',
        genre: '奇幻',
        chapters: [
          { id: 'ch1', title: '第一章 雨夜', wordCount: 8, content: '雨落在城墙。' },
          { id: 'ch2', title: '第二章 归途', wordCount: 6, content: '少年归来了。' }
        ],
        assets: { 'cover.txt': '封面说明' },
        lock: true
      })
      const archiveBuffer = buildZip([
        {
          path: PROJECT_MANIFEST_FILE,
          content: readFileSync(join(sourceDir, PROJECT_MANIFEST_FILE))
        },
        { path: PROJECT_DB_FILE, content: readFileSync(join(sourceDir, PROJECT_DB_FILE)) },
        { path: 'assets/cover.txt', content: '封面说明' },
        { path: 'notes.txt', content: '分享附带的作者笔记' },
        { path: PROJECT_LOCK_FILE, content: '{"pid":1,"host":"other","startedAt":"x"}' }
      ])
      const archivePath = join(fixture.root, '星海.zip')
      writeFileSync(archivePath, archiveBuffer)
      const sourceBefore = snapshotFiles(sourceDir)
      const archiveBefore = createHash('sha256').update(archiveBuffer).digest('hex')

      const imported = fixture.registry.importArchive(`  ${archivePath}  `)

      expect(imported.id).not.toBe(source.id)
      expect(imported.name).toBe('星海')
      expect(imported.genre).toBe('奇幻')
      expect(imported.folderPath).toBe(
        join(fixture.workspaceDir, makeProjectFolderName('星海', imported.id))
      )
      expect(imported.chapterCount).toBe(2)
      expect(imported.wordCount).toBe(14)
      expect(imported.createdAt).toBe(START)
      expect(fixture.registry.list()).toHaveLength(1)
      expect(libraryProjectCount(fixture.library)).toBe(1)
      expect(libraryRow(fixture.library, imported.id)).toMatchObject({
        name: '星海',
        folder_path: imported.folderPath,
        genre: '奇幻',
        word_count: 14,
        chapter_count: 2
      })

      expect(existsSync(join(imported.folderPath, PROJECT_LOCK_FILE))).toBe(false)
      expect(readFileSync(join(imported.folderPath, 'assets', 'cover.txt'), 'utf8')).toBe(
        '封面说明'
      )
      expect(readFileSync(join(imported.folderPath, 'notes.txt'), 'utf8')).toBe(
        '分享附带的作者笔记'
      )
      expect(readProjectManifest(imported.folderPath)).toMatchObject({
        projectId: imported.id,
        title: '星海'
      })
      expect(workspaceListing(fixture.workspaceDir)).toEqual([
        makeProjectFolderName('星海', imported.id)
      ])

      const database = openSqlite(join(imported.folderPath, PROJECT_DB_FILE))
      try {
        expect(database.prepare<[], { id: string; title: string }>('SELECT id, title FROM project').get()).toEqual({
          id: imported.id,
          title: '星海'
        })
        const chapters = database
          .prepare<[], { title: string; content_text: string }>(
            `SELECT c.title, r.content_text FROM chapters c
             JOIN chapter_revisions r ON r.id = c.canon_revision_id
             ORDER BY c."order"`
          )
          .all()
        expect(chapters).toEqual([
          { title: '第一章 雨夜', content_text: '雨落在城墙。' },
          { title: '第二章 归途', content_text: '少年归来了。' }
        ])
        expect(database.prepare<[], { name: string }>('SELECT name FROM entities').all()).toEqual([
          { name: '林澈' }
        ])
      } finally {
        database.close()
      }

      expect(snapshotFiles(sourceDir)).toEqual(sourceBefore)
      expect(createHash('sha256').update(readFileSync(archivePath)).digest('hex')).toBe(
        archiveBefore
      )

      const second = fixture.registry.importArchive(archivePath)
      expect(second.id).not.toBe(imported.id)
      expect(second.folderPath).not.toBe(imported.folderPath)
      expect(fixture.registry.list()).toHaveLength(2)
      expect(libraryProjectCount(fixture.library)).toBe(2)
      expect(workspaceListing(fixture.workspaceDir).some((name) => name.startsWith('.archive-import-'))).toBe(
        false
      )

      expect(fixture.registry.open(second.id).id).toBe(second.id)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects blank, missing, wrong-extension, and invalid archives with typed errors and no residue', () => {
    const fixture = createFixture()
    try {
      const validManifest = {
        schemaVersion: 1,
        projectId: 'x',
        title: '书',
        genre: null,
        premise: '',
        createdAt: SOURCE_CREATED_AT
      }
      const manifestBuffer = Buffer.from(JSON.stringify(validManifest), 'utf8')

      const blank = captureError(() => fixture.registry.importArchive('   '))
      expect((blank as AppError).code).toBe('INVALID_INPUT')
      expect((blank as AppError).message).toBe('请选择项目压缩包')

      const missing = captureError(() =>
        fixture.registry.importArchive(join(fixture.root, 'missing.zip'))
      )
      expect((missing as AppError).code).toBe('NOT_FOUND')
      expect((missing as AppError).message).toBe('项目压缩包不存在')

      const directoryPath = join(fixture.root, 'folder.zip')
      mkdirSync(directoryPath)
      const directory = captureError(() => fixture.registry.importArchive(directoryPath))
      expect((directory as AppError).code).toBe('NOT_FOUND')
      expect((directory as AppError).message).toBe('项目压缩包不存在')

      const wrongExt = join(fixture.root, 'archive.tar')
      writeFileSync(wrongExt, buildZip([{ path: PROJECT_MANIFEST_FILE, content: manifestBuffer }]))
      const wrongExtError = captureError(() => fixture.registry.importArchive(wrongExt))
      expect((wrongExtError as AppError).code).toBe('INVALID_INPUT')
      expect((wrongExtError as AppError).message).toBe('只支持导入 .zip 项目压缩包')

      const invalidZip = join(fixture.root, 'invalid.zip')
      writeFileSync(invalidZip, 'not a zip')
      expectArchiveImportFailure(fixture, invalidZip, 'INVALID_INPUT', '项目压缩包无效')

      const encryptedZip = Buffer.from(
        buildZip([{ path: PROJECT_MANIFEST_FILE, content: manifestBuffer }])
      )
      const eocd = encryptedZip.length - 22
      const central = encryptedZip.readUInt32LE(eocd + 16)
      encryptedZip.writeUInt16LE(0x0001, central + 8)
      const encryptedPath = join(fixture.root, 'encrypted.zip')
      writeFileSync(encryptedPath, encryptedZip)
      expectArchiveImportFailure(fixture, encryptedPath, 'INVALID_INPUT', '项目压缩包无效')

      const unsafeZip = replaceBytes(
        buildZip([{ path: 'aaaaaaa', content: 'x' }]),
        'aaaaaaa',
        Buffer.from('../evil')
      )
      const unsafePath = join(fixture.root, 'unsafe.zip')
      writeFileSync(unsafePath, unsafeZip)
      expectArchiveImportFailure(fixture, unsafePath, 'INVALID_INPUT', '项目压缩包无效')

      const missingManifestPath = join(fixture.root, 'missing-manifest.zip')
      writeFileSync(
        missingManifestPath,
        buildZip([{ path: 'assets/a.txt', content: 'x' }])
      )
      expectArchiveImportFailure(
        fixture,
        missingManifestPath,
        'NOT_FOUND',
        '项目压缩包缺少 project.json'
      )

      const missingDbPath = join(fixture.root, 'missing-db.zip')
      writeFileSync(
        missingDbPath,
        buildZip([{ path: PROJECT_MANIFEST_FILE, content: manifestBuffer }])
      )
      expectArchiveImportFailure(
        fixture,
        missingDbPath,
        'NOT_FOUND',
        '项目压缩包缺少 project.db'
      )

      const badManifestPath = join(fixture.root, 'bad-manifest.zip')
      writeFileSync(
        badManifestPath,
        buildZip([
          { path: PROJECT_MANIFEST_FILE, content: '{not json' },
          { path: PROJECT_DB_FILE, content: 'x' }
        ])
      )
      expectArchiveImportFailure(fixture, badManifestPath, 'INVALID_INPUT', '项目清单无效')

      const badSchemaPath = join(fixture.root, 'bad-schema.zip')
      writeFileSync(
        badSchemaPath,
        buildZip([
          { path: PROJECT_MANIFEST_FILE, content: '{ "title": "" }' },
          { path: PROJECT_DB_FILE, content: 'x' }
        ])
      )
      expectArchiveImportFailure(fixture, badSchemaPath, 'INVALID_INPUT', '项目清单无效')

      const corruptDbPath = join(fixture.root, 'corrupt-db.zip')
      writeFileSync(
        corruptDbPath,
        buildZip([
          { path: PROJECT_MANIFEST_FILE, content: manifestBuffer },
          { path: PROJECT_DB_FILE, content: 'garbage bytes' }
        ])
      )
      expectArchiveImportFailure(fixture, corruptDbPath, 'INVALID_INPUT', '项目数据库无效')

      const newerDir = join(fixture.root, 'newer-source')
      createSourceFolder({ dir: newerDir })
      const newerDb = openSqlite(join(newerDir, PROJECT_DB_FILE))
      try {
        newerDb
          .prepare<[number, string, string]>(
            'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
          )
          .run(999, 'future', START)
      } finally {
        newerDb.close()
      }
      const newerPath = join(fixture.root, 'newer.zip')
      writeFileSync(
        newerPath,
        buildZip([
          {
            path: PROJECT_MANIFEST_FILE,
            content: readFileSync(join(newerDir, PROJECT_MANIFEST_FILE))
          },
          { path: PROJECT_DB_FILE, content: readFileSync(join(newerDir, PROJECT_DB_FILE)) }
        ])
      )
      const newerError = captureError(() => fixture.registry.importArchive(newerPath))
      expect((newerError as AppError).code).toBe('SCHEMA_TOO_NEW')
      expect((newerError as AppError).message).toContain('999')
      expect(workspaceListing(fixture.workspaceDir)).toEqual([])
      expect(libraryProjectCount(fixture.library)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a staging destination failure without leaving workspace residue', () => {
    const fixture = createFixture()
    try {
      const sourceDir = join(fixture.root, 'source-zip')
      createSourceFolder({ dir: sourceDir, title: '压缩书' })
      const archivePath = join(fixture.root, 'book.zip')
      writeFileSync(
        archivePath,
        buildZip([
          {
            path: PROJECT_MANIFEST_FILE,
            content: readFileSync(join(sourceDir, PROJECT_MANIFEST_FILE))
          },
          { path: PROJECT_DB_FILE, content: readFileSync(join(sourceDir, PROJECT_DB_FILE)) },
          { path: 'conflict', content: 'file' },
          { path: 'conflict/child.txt', content: 'cannot exist under a file' }
        ])
      )

      expectArchiveImportFailure(fixture, archivePath, 'INVALID_INPUT', '项目压缩包无效')
    } finally {
      dispose(fixture)
    }
  })
})

describe('ProjectRegistry backup lifecycle', () => {
  it('creates daily, auto_close, and auto_open backups with deterministic clocks and prunes by retention', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '备份书' }))
      expect(fixture.registry.listBackups(created.id)).toEqual([])

      fixture.registry.open(created.id)
      let backups = fixture.registry.listBackups(created.id)
      expect(backups.map((backup) => backup.reason)).toEqual(['daily'])
      expect(backups[0]).toMatchObject({
        projectId: created.id,
        reason: 'daily',
        schemaVersion: 9,
        createdAt: START,
        exists: true
      })
      expect(backups[0]?.path.startsWith(join(created.folderPath, 'backups'))).toBe(true)
      expect(statSync(backups[0]?.path ?? '').size).toBe(backups[0]?.sizeBytes)

      fixture.registry.close()
      backups = fixture.registry.listBackups(created.id)
      expect(backups.map((backup) => backup.reason)).toEqual(['auto_close', 'daily'])

      fixture.nowRef.value = '2026-12-13T05:00:00.000Z'
      fixture.registry.open(created.id)
      backups = fixture.registry.listBackups(created.id)
      expect(backups.map((backup) => backup.reason)).toEqual(['auto_open', 'auto_close', 'daily'])

      fixture.registry.close()
      fixture.nowRef.value = '2026-12-14T00:00:00.000Z'
      fixture.registry.open(created.id)
      backups = fixture.registry.listBackups(created.id)
      expect(backups.map((backup) => backup.reason)).toEqual([
        'daily',
        'auto_close',
        'auto_open',
        'auto_close',
        'daily'
      ])

      fixture.registry.setBackupRetention(3)
      fixture.registry.close()
      backups = fixture.registry.listBackups(created.id)
      expect(backups.map((backup) => backup.reason)).toEqual(['auto_close', 'daily', 'auto_close'])
      expect(backups.every((backup) => backup.exists)).toBe(true)
      const files = readdirSync(join(created.folderPath, 'backups')).filter((name) =>
        name.endsWith('.db')
      )
      expect(files).toHaveLength(3)
    } finally {
      dispose(fixture)
    }
  })

  it('validates and persists retention, prunes oldest backups, and isolates projects', () => {
    const fixture = createFixture()
    try {
      const first = fixture.registry.create(input({ title: '甲书' }))
      const second = fixture.registry.create(input({ title: '乙书' }))
      expect(fixture.registry.getBackupRetention()).toBe(5)

      for (const invalid of [0, 51, 2.5, Number.NaN]) {
        expectRegistryError(
          () => fixture.registry.setBackupRetention(invalid),
          'INVALID_INPUT',
          '备份保留数量必须是 1 到 50 之间的整数'
        )
      }

      expect(fixture.registry.setBackupRetention(2)).toBe(2)
      expect(newRegistry(fixture).getBackupRetention()).toBe(2)
      const stored = fixture.library
        .prepare<[string], { value_json: string }>(
          'SELECT value_json FROM app_settings WHERE key = ?'
        )
        .get('backup_retention')
      expect(stored?.value_json).toBe('2')

      for (const invalidStored of ['"oops"', '0', '51', '2.5', 'null']) {
        fixture.library
          .prepare<[string]>(
            "UPDATE app_settings SET value_json = ? WHERE key = 'backup_retention'"
          )
          .run(invalidStored)
        expect(fixture.registry.getBackupRetention()).toBe(5)
      }
      fixture.registry.setBackupRetention(2)

      const paths: string[] = []
      for (let index = 0; index < 5; index += 1) {
        fixture.nowRef.value = `2026-12-15T00:00:0${index}.000Z`
        paths.push(fixture.registry.backup(first.id, 'manual'))
      }
      fixture.registry.backup(second.id, 'manual')

      const backups = fixture.registry.listBackups(first.id)
      expect(backups).toHaveLength(2)
      expect(backups.map((backup) => backup.createdAt)).toEqual([
        '2026-12-15T00:00:04.000Z',
        '2026-12-15T00:00:03.000Z'
      ])
      expect(paths.slice(0, 3).map((backupPath) => existsSync(backupPath))).toEqual([
        false,
        false,
        false
      ])
      expect(paths.slice(3).map((backupPath) => existsSync(backupPath))).toEqual([true, true])
      expect(
        fixture.library
          .prepare<[string], { count: number }>(
            'SELECT COUNT(*) AS count FROM backups WHERE project_id = ?'
          )
          .get(first.id)?.count
      ).toBe(2)
      expect(fixture.registry.listBackups(second.id)).toHaveLength(1)
    } finally {
      dispose(fixture)
    }
  })

  it('creates a pre_migration backup before migrating older projects', () => {
    const fixture = createFixture()
    try {
      const legacyId = 'legacy-project-1'
      createLegacyProject(fixture, { id: legacyId, title: '旧书', version: 6 })

      expect(fixture.registry.open(legacyId).id).toBe(legacyId)
      const active = fixture.registry.getActive()
      if (active === null) throw new Error('expected active project')
      expect(
        active.db
          .prepare<[], { version: number }>('SELECT version FROM schema_migrations ORDER BY version')
          .all()
          .map((row) => row.version)
      ).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])

      const backups = fixture.registry.listBackups(legacyId)
      expect(backups).toHaveLength(1)
      expect(backups[0]).toMatchObject({
        reason: 'pre_migration',
        schemaVersion: 6,
        exists: true,
        createdAt: START
      })
      const backupDb = openSqlite(backups[0]?.path ?? '')
      try {
        expect(
          backupDb
            .prepare<[], { version: number }>(
              'SELECT version FROM schema_migrations ORDER BY version'
            )
            .all()
            .map((row) => row.version)
        ).toEqual([1, 2, 3, 4, 5, 6])
        expect(backupDb.prepare<[], { title: string }>('SELECT title FROM project').get()).toEqual({
          title: '旧书'
        })
      } finally {
        backupDb.close()
      }
    } finally {
      dispose(fixture)
    }
  })

  it('aborts open and leaves the database untouched when the pre-migration backup fails', () => {
    const fixture = createFixture()
    try {
      const legacyId = 'legacy-project-2'
      const folderPath = createLegacyProject(fixture, {
        id: legacyId,
        title: '旧书二',
        version: 6
      })
      rmSync(join(folderPath, 'backups'), { recursive: true, force: true })
      writeFileSync(join(folderPath, 'backups'), 'not a directory')

      const error = captureError(() => fixture.registry.open(legacyId))
      expect(error).toBeInstanceOf(Error)
      expect(fixture.registry.getActive()).toBeNull()
      expect(existsSync(join(folderPath, PROJECT_LOCK_FILE))).toBe(false)
      expect(libraryRow(fixture.library, legacyId).last_error).not.toBeNull()
      expect(
        fixture.library
          .prepare<[string], { count: number }>(
            'SELECT COUNT(*) AS count FROM backups WHERE project_id = ?'
          )
          .get(legacyId)?.count
      ).toBe(0)

      const database = openSqlite(join(folderPath, PROJECT_DB_FILE))
      try {
        expect(
          database
            .prepare<[], { version: number }>(
              'SELECT MAX(version) AS version FROM schema_migrations'
            )
            .get()
        ).toEqual({ version: 6 })
        expect(database.prepare<[], { title: string }>('SELECT title FROM project').get()).toEqual({
          title: '旧书二'
        })
      } finally {
        database.close()
      }
    } finally {
      dispose(fixture)
    }
  })

  it('treats automatic backup failures on open and close as best-effort', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '容错书' }))
      const backupsDir = join(created.folderPath, 'backups')
      rmSync(backupsDir, { recursive: true, force: true })
      writeFileSync(backupsDir, 'not a directory')

      expect(() => fixture.registry.open(created.id)).not.toThrow()
      expect(fixture.registry.getActive()?.summary.id).toBe(created.id)
      expect(() => fixture.registry.close()).not.toThrow()
      expect(existsSync(join(created.folderPath, PROJECT_LOCK_FILE))).toBe(false)
      expect(fixture.registry.listBackups(created.id)).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('does not create auto_close backups when deleting a project', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '删除书' }))
      fixture.registry.open(created.id)
      expect(fixture.registry.listBackups(created.id).map((backup) => backup.reason)).toEqual([
        'daily'
      ])

      fixture.registry.delete(created.id)

      const rows = fixture.library
        .prepare<[string], BackupRow>('SELECT * FROM backups WHERE project_id = ?')
        .all(created.id)
      expect(rows.map((row) => row.reason)).toEqual(['daily'])
    } finally {
      dispose(fixture)
    }
  })

  it('restores a backup into active and closed projects, dropping newer WAL changes and syncing counts', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '恢复书' }))
      fixture.registry.open(created.id)
      const active = fixture.registry.getActive()
      if (active === null) throw new Error('expected active project')
      insertChapter(active.db, {
        id: 'ch-1',
        title: '第一章',
        wordCount: 12,
        order: 1,
        status: 'canon',
        content: '恢复正文一'
      })
      fixture.nowRef.value = '2026-12-13T01:00:00.000Z'
      const backupPath = fixture.registry.backup(created.id, 'manual')
      const manual = fixture.registry
        .listBackups(created.id)
        .find((backup) => backup.reason === 'manual')
      if (manual === undefined) throw new Error('expected manual backup')
      expect(manual.path).toBe(backupPath)

      insertChapter(active.db, {
        id: 'ch-2',
        title: '第二章',
        wordCount: 8,
        order: 2,
        status: 'canon',
        content: '恢复正文二'
      })
      active.db
        .prepare<[string, string]>(
          `INSERT INTO entities (id, type, name, created_at, updated_at)
           VALUES ('entity-after', 'character', '后来者', ?, ?)`
        )
        .run(START, START)
      const backupsBefore = fixture.registry.listBackups(created.id).length

      const restored = fixture.registry.restoreBackup(manual.id)
      expect(restored.id).toBe(created.id)
      expect(restored.chapterCount).toBe(1)
      expect(restored.wordCount).toBe(12)
      expect(fixture.registry.getActive()?.summary.id).toBe(created.id)
      const reopened = fixture.registry.getActive()
      if (reopened === null) throw new Error('expected active project after restore')
      expect(
        reopened.db
          .prepare<[], { id: string }>('SELECT id FROM chapters ORDER BY "order"')
          .all()
      ).toEqual([{ id: 'ch-1' }])
      expect(reopened.db.prepare<[], { id: string }>('SELECT id FROM entities').all()).toEqual([])
      const backupsAfterRestore = fixture.registry.listBackups(created.id)
      expect(backupsAfterRestore).toHaveLength(backupsBefore + 1)
      expect(backupsAfterRestore[0]).toMatchObject({
        reason: 'pre_restore',
        pinned: false,
        exists: true
      })
      expect(libraryRow(fixture.library, created.id)).toMatchObject({
        chapter_count: 1,
        word_count: 12,
        schema_version: 9
      })
      expect(existsSync(join(created.folderPath, PROJECT_LOCK_FILE))).toBe(true)

      fixture.registry.close()
      const manualDb = openSqlite(join(created.folderPath, PROJECT_DB_FILE))
      try {
        insertChapter(manualDb, {
          id: 'ch-9',
          title: '第九章',
          wordCount: 3,
          order: 9,
          status: 'canon',
          content: '九'
        })
      } finally {
        manualDb.close()
      }

      const secondRestore = fixture.registry.restoreBackup(manual.id)
      expect(secondRestore.chapterCount).toBe(1)
      expect(secondRestore.wordCount).toBe(12)
      expect(fixture.registry.getActive()).toBeNull()
      expect(existsSync(join(created.folderPath, PROJECT_LOCK_FILE))).toBe(false)
      const database = openSqlite(join(created.folderPath, PROJECT_DB_FILE))
      try {
        expect(
          database.prepare<[], { id: string }>('SELECT id FROM chapters ORDER BY "order"').all()
        ).toEqual([{ id: 'ch-1' }])
      } finally {
        database.close()
      }
    } finally {
      dispose(fixture)
    }
  })

  it('migrates older backups on restore and rejects corrupt, newer, mismatched, missing, and trashed targets', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '恢复校验' }))
      const backupsDir = join(created.folderPath, 'backups')
      const insertBackupRow = (
        id: string,
        backupPath: string,
        schemaVersion: number
      ): void => {
        let sizeBytes = 0
        try {
          sizeBytes = statSync(backupPath).size
        } catch {
          sizeBytes = 0
        }
        fixture.library
          .prepare<[string, string, string, number, number, string]>(
            `INSERT INTO backups (id, project_id, path, reason, schema_version, size_bytes, created_at)
             VALUES (?, ?, ?, 'manual', ?, ?, ?)`
          )
          .run(id, created.id, backupPath, schemaVersion, sizeBytes, START)
      }

      const legacyPath = join(backupsDir, 'manual-legacy.db')
      buildLegacyDatabase(legacyPath, created.id, '恢复校验', 6)
      insertBackupRow('backup-legacy', legacyPath, 6)

      const restored = fixture.registry.restoreBackup('backup-legacy')
      expect(restored.id).toBe(created.id)
      expect(libraryRow(fixture.library, created.id).schema_version).toBe(9)
      const migrated = openSqlite(join(created.folderPath, PROJECT_DB_FILE))
      try {
        expect(
          migrated
            .prepare<[], { version: number }>(
              'SELECT version FROM schema_migrations ORDER BY version'
            )
            .all()
            .map((row) => row.version)
        ).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
        expect(migrated.prepare<[], { id: string; title: string }>('SELECT id, title FROM project').get()).toEqual({
          id: created.id,
          title: '恢复校验'
        })
      } finally {
        migrated.close()
      }

      fixture.registry.open(created.id)
      const corruptPath = join(backupsDir, 'manual-corrupt.db')
      writeFileSync(corruptPath, 'garbage')
      insertBackupRow('backup-corrupt', corruptPath, 8)
      expectRegistryError(
        () => fixture.registry.restoreBackup('backup-corrupt'),
        'INVALID_INPUT',
        '备份数据库无效'
      )

      const newerPath = join(backupsDir, 'manual-newer.db')
      cpSync(join(created.folderPath, PROJECT_DB_FILE), newerPath)
      const newerDb = openSqlite(newerPath)
      try {
        newerDb
          .prepare<[number, string, string]>(
            'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
          )
          .run(999, 'future', START)
      } finally {
        newerDb.close()
      }
      insertBackupRow('backup-newer', newerPath, 999)
      const newerError = captureError(() => fixture.registry.restoreBackup('backup-newer'))
      expect(newerError).toBeInstanceOf(AppError)
      expect((newerError as AppError).code).toBe('SCHEMA_TOO_NEW')
      expect((newerError as AppError).message).toContain('999')

      const mismatchPath = join(backupsDir, 'manual-mismatch.db')
      buildLegacyDatabase(mismatchPath, 'another-project-id', '别的书', 8)
      insertBackupRow('backup-mismatch', mismatchPath, 8)
      expectRegistryError(
        () => fixture.registry.restoreBackup('backup-mismatch'),
        'INVALID_INPUT',
        '备份与项目不匹配'
      )

      expectRegistryError(
        () => fixture.registry.restoreBackup('missing-backup'),
        'NOT_FOUND',
        '备份不存在'
      )
      insertBackupRow('backup-missing', join(backupsDir, 'missing-file.db'), 8)
      expectRegistryError(
        () => fixture.registry.restoreBackup('backup-missing'),
        'NOT_FOUND',
        '备份文件不存在'
      )

      const active = fixture.registry.getActive()
      if (active === null) throw new Error('expected active project untouched by failed restores')
      expect(
        active.db
          .prepare<[], { version: number }>(
            'SELECT MAX(version) AS version FROM schema_migrations'
          )
          .get()
      ).toEqual({ version: 9 })
      expect(readdirSync(created.folderPath).some((name) => name.startsWith('.restore-'))).toBe(
        false
      )

      fixture.registry.delete(created.id)
      expectRegistryError(
        () => fixture.registry.restoreBackup('backup-legacy'),
        'NOT_FOUND',
        '项目不存在'
      )
    } finally {
      dispose(fixture)
    }
  })

  it('deletes backup files and rows safely, tolerating missing files and outside paths', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '删除备份书' }))
      const firstPath = fixture.registry.backup(created.id, 'manual')
      fixture.nowRef.value = '2026-12-13T01:00:00.000Z'
      const secondPath = fixture.registry.backup(created.id, 'manual')
      const backups = fixture.registry.listBackups(created.id)
      expect(backups).toHaveLength(2)
      const first = backups.find((backup) => backup.path === firstPath)
      if (first === undefined) throw new Error('expected first backup')

      fixture.registry.deleteBackup(first.id)
      expect(existsSync(firstPath)).toBe(false)
      expect(fixture.registry.listBackups(created.id)).toHaveLength(1)
      expectRegistryError(
        () => fixture.registry.deleteBackup(first.id),
        'NOT_FOUND',
        '备份不存在'
      )

      rmSync(secondPath, { force: true })
      const remaining = fixture.registry.listBackups(created.id)[0]
      if (remaining === undefined) throw new Error('expected remaining backup')
      expect(remaining.exists).toBe(false)
      fixture.registry.deleteBackup(remaining.id)
      expect(fixture.registry.listBackups(created.id)).toEqual([])

      const outsidePath = join(fixture.root, 'outside.db')
      writeFileSync(outsidePath, 'keep me')
      fixture.library
        .prepare<[string, string, string, string]>(
          `INSERT INTO backups (id, project_id, path, reason, schema_version, size_bytes, created_at)
           VALUES (?, ?, ?, 'manual', 8, 7, ?)`
        )
        .run('backup-outside', created.id, outsidePath, START)
      fixture.registry.deleteBackup('backup-outside')
      expect(existsSync(outsidePath)).toBe(true)
      expect(fixture.registry.listBackups(created.id)).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('lists backups with retention and requires a non-trash project', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '列表书' }))
      expect(fixture.registry.getBackupListView(created.id)).toEqual({
        backups: [],
        retention: 5
      })
      fixture.registry.setBackupRetention(3)
      fixture.registry.backup(created.id, 'manual')
      const view = fixture.registry.getBackupListView(created.id)
      expect(view.retention).toBe(3)
      expect(view.backups).toHaveLength(1)
      expect(view.backups[0]).toMatchObject({
        projectId: created.id,
        reason: 'manual',
        exists: true
      })

      expectRegistryError(
        () => fixture.registry.listBackups('missing-project'),
        'NOT_FOUND',
        '项目不存在'
      )
      fixture.registry.delete(created.id)
      expectRegistryError(
        () => fixture.registry.listBackups(created.id),
        'NOT_FOUND',
        '项目不存在'
      )
    } finally {
      dispose(fixture)
    }
  })

  it('pins backups against retention pruning and unpins them again', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '锁定书' }))
      fixture.registry.setBackupRetention(1)
      fixture.nowRef.value = '2026-12-15T00:00:01.000Z'
      const pinnedPath = fixture.registry.backup(created.id, 'manual')
      const pinned = fixture.registry.listBackups(created.id)[0]
      if (pinned === undefined) throw new Error('expected pinned backup')
      expect(pinned.pinned).toBe(false)

      fixture.registry.setBackupPinned(pinned.id, true)
      expect(fixture.registry.listBackups(created.id)[0]?.pinned).toBe(true)
      expect(newRegistry(fixture).listBackups(created.id)[0]?.pinned).toBe(true)

      // Unpinned backups still follow retention; the pinned one is never pruned.
      fixture.nowRef.value = '2026-12-15T00:00:02.000Z'
      const secondPath = fixture.registry.backup(created.id, 'manual')
      fixture.nowRef.value = '2026-12-15T00:00:03.000Z'
      const thirdPath = fixture.registry.backup(created.id, 'manual')
      let backups = fixture.registry.listBackups(created.id)
      expect(backups.map((backup) => ({ path: backup.path, pinned: backup.pinned }))).toEqual([
        { path: thirdPath, pinned: false },
        { path: pinnedPath, pinned: true }
      ])
      expect(existsSync(secondPath)).toBe(false)
      expect(existsSync(pinnedPath)).toBe(true)
      expect(existsSync(thirdPath)).toBe(true)
      expect(
        readdirSync(join(created.folderPath, 'backups')).filter((name) => name.endsWith('.db'))
      ).toHaveLength(2)

      // Unpinning makes the backup eligible for the next prune again.
      fixture.registry.setBackupPinned(pinned.id, false)
      fixture.nowRef.value = '2026-12-15T00:00:04.000Z'
      const fourthPath = fixture.registry.backup(created.id, 'manual')
      backups = fixture.registry.listBackups(created.id)
      expect(backups.map((backup) => backup.path)).toEqual([fourthPath])
      expect(backups[0]?.pinned).toBe(false)
      expect(existsSync(pinnedPath)).toBe(false)
      expect(existsSync(thirdPath)).toBe(false)

      // Manual delete still removes a pinned backup.
      const fourth = backups[0]
      if (fourth === undefined) throw new Error('expected fourth backup')
      fixture.registry.setBackupPinned(fourth.id, true)
      expect(fixture.registry.listBackups(created.id)[0]?.pinned).toBe(true)
      fixture.registry.deleteBackup(fourth.id)
      expect(existsSync(fourthPath)).toBe(false)
      expect(fixture.registry.listBackups(created.id)).toEqual([])

      expectRegistryError(
        () => fixture.registry.setBackupPinned('missing-backup', true),
        'NOT_FOUND',
        '备份不存在'
      )
    } finally {
      dispose(fixture)
    }
  })

  it('snapshots the current database before restoring so a restore can be undone', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '恢复前快照书' }))
      fixture.registry.open(created.id)
      const active = fixture.registry.getActive()
      if (active === null) throw new Error('expected active project')
      insertChapter(active.db, {
        id: 'ch-1',
        title: '第一章',
        wordCount: 4,
        order: 1,
        status: 'canon',
        content: '最初正文'
      })
      fixture.nowRef.value = '2026-12-15T01:00:00.000Z'
      fixture.registry.backup(created.id, 'manual')
      const manual = fixture.registry.listBackups(created.id).find((b) => b.reason === 'manual')
      if (manual === undefined) throw new Error('expected manual backup')

      insertChapter(active.db, {
        id: 'ch-2',
        title: '第二章',
        wordCount: 4,
        order: 2,
        status: 'drafting',
        content: '后来正文'
      })
      expect(chapterCount(active.db)).toBe(2)

      fixture.nowRef.value = '2026-12-15T01:05:00.000Z'
      fixture.registry.restoreBackup(manual.id)
      const afterRestore = fixture.registry.listBackups(created.id)
      expect(afterRestore.map((backup) => backup.reason)).toEqual([
        'pre_restore',
        'manual',
        'daily'
      ])
      const snapshot = afterRestore[0]
      if (snapshot === undefined) throw new Error('expected pre-restore snapshot')
      expect(snapshot).toMatchObject({ pinned: false, exists: true })
      expect(existsSync(snapshot.path)).toBe(true)
      const restoredActive = fixture.registry.getActive()
      if (restoredActive === null) throw new Error('expected active project after restore')
      expect(chapterCount(restoredActive.db)).toBe(1)

      // Restoring the pre-restore snapshot brings the overwritten state back.
      fixture.nowRef.value = '2026-12-15T01:10:00.000Z'
      fixture.registry.restoreBackup(snapshot.id)
      const afterUndo = fixture.registry.getActive()
      if (afterUndo === null) throw new Error('expected active project after undo')
      expect(chapterCount(afterUndo.db)).toBe(2)
      expect(fixture.registry.listBackups(created.id).map((backup) => backup.reason)).toEqual([
        'pre_restore',
        'pre_restore',
        'manual',
        'daily'
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('aborts a restore when the pre-restore snapshot cannot be written', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '快照失败书' }))
      fixture.registry.open(created.id)
      const active = fixture.registry.getActive()
      if (active === null) throw new Error('expected active project')
      insertChapter(active.db, {
        id: 'ch-1',
        title: '第一章',
        wordCount: 4,
        order: 1,
        status: 'canon',
        content: '保留正文'
      })
      fixture.nowRef.value = '2026-12-15T02:00:00.000Z'
      fixture.registry.backup(created.id, 'manual')
      const manual = fixture.registry.listBackups(created.id).find((b) => b.reason === 'manual')
      if (manual === undefined) throw new Error('expected manual backup')
      fixture.registry.close()

      // Relocate the backup outside the backups directory and replace the
      // directory with a regular file so `pre_restore` snapshot creation fails.
      const backupsDir = join(created.folderPath, 'backups')
      const relocatedDir = join(created.folderPath, 'backups-relocated')
      renameSync(backupsDir, relocatedDir)
      const relocatedPath = join(relocatedDir, manual.fileName)
      fixture.library
        .prepare<[string, string]>('UPDATE backups SET path = ? WHERE id = ?')
        .run(relocatedPath, manual.id)
      writeFileSync(backupsDir, 'not a directory')

      let error: unknown
      try {
        fixture.registry.restoreBackup(manual.id)
      } catch (caught) {
        error = caught
      }
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('INTERNAL')
      expect((error as AppError).message).toBe('恢复前自动备份失败，已取消恢复')

      // The current database was not touched and no row or temp file was left.
      expect(fixture.registry.listBackups(created.id)).toHaveLength(3)
      expect(readdirSync(created.folderPath).some((name) => name.startsWith('.restore-'))).toBe(
        false
      )
      fixture.registry.open(created.id)
      const reopened = fixture.registry.getActive()
      if (reopened === null) throw new Error('expected project to stay intact')
      expect(chapterCount(reopened.db)).toBe(1)
      expect(
        reopened.db
          .prepare<[], { id: string }>('SELECT id FROM chapters ORDER BY "order"')
          .all()
      ).toEqual([{ id: 'ch-1' }])
    } finally {
      dispose(fixture)
    }
  })


  it('toggles automatic open/close/daily backups while keeping manual, pre-restore, and migration backups', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '自动备份开关书' }))
      expect(fixture.registry.getBackupAutoBackup()).toBe(true)
      for (const invalid of ['no', 1, null, undefined]) {
        expectRegistryError(
          () => fixture.registry.setBackupAutoBackup(invalid as unknown as boolean),
          'INVALID_INPUT',
          '自动备份设置无效'
        )
      }

      fixture.nowRef.value = '2026-12-15T03:00:00.000Z'
      fixture.registry.open(created.id)
      expect(fixture.registry.listBackups(created.id).map((b) => b.reason)).toEqual(['daily'])
      fixture.registry.close()
      expect(fixture.registry.listBackups(created.id).map((b) => b.reason)).toEqual([
        'auto_close',
        'daily'
      ])

      // Disabling stops automatic backups on open and close.
      expect(fixture.registry.setBackupAutoBackup(false)).toBe(false)
      expect(
        fixture.library
          .prepare<[], { value_json: string }>(
            "SELECT value_json FROM app_settings WHERE key = 'backup.autoEnabled'"
          )
          .get()
      ).toEqual({ value_json: 'false' })
      expect(newRegistry(fixture).getBackupAutoBackup()).toBe(false)

      fixture.nowRef.value = '2026-12-16T03:00:00.000Z'
      fixture.registry.open(created.id)
      fixture.registry.close()
      expect(fixture.registry.listBackups(created.id).map((b) => b.reason)).toEqual([
        'auto_close',
        'daily'
      ])

      // Manual backups and the pre-restore snapshot still work while disabled.
      fixture.nowRef.value = '2026-12-16T04:00:00.000Z'
      fixture.registry.backup(created.id, 'manual')
      const manual = fixture.registry.listBackups(created.id).find((b) => b.reason === 'manual')
      if (manual === undefined) throw new Error('expected manual backup')
      fixture.nowRef.value = '2026-12-16T05:00:00.000Z'
      fixture.registry.restoreBackup(manual.id)
      expect(fixture.registry.listBackups(created.id).map((b) => b.reason)).toEqual([
        'pre_restore',
        'manual',
        'auto_close',
        'daily'
      ])

      // The strict pre-migration backup is taken even while auto backups are off.
      createLegacyProject(fixture, { id: 'legacy-auto-off', title: '关闭自动旧书', version: 6 })
      fixture.registry.open('legacy-auto-off')
      expect(fixture.registry.listBackups('legacy-auto-off').map((b) => b.reason)).toEqual([
        'pre_migration'
      ])
      fixture.registry.close()

      // Re-enabling resumes automatic backups on the next open.
      fixture.registry.setBackupAutoBackup(true)
      fixture.nowRef.value = '2026-12-17T03:00:00.000Z'
      fixture.registry.open(created.id)
      const reasons = fixture.registry.listBackups(created.id).map((b) => b.reason)
      expect(reasons[0]).toBe('daily')
      expect(reasons).toHaveLength(5)

      // Malformed stored values fall back to enabled.
      for (const raw of ['"oops"', '0', 'null', '{}']) {
        fixture.library
          .prepare<[string]>(
            "UPDATE app_settings SET value_json = ? WHERE key = 'backup.autoEnabled'"
          )
          .run(raw)
        expect(fixture.registry.getBackupAutoBackup()).toBe(true)
      }
    } finally {
      dispose(fixture)
    }
  })


  it('records restore audit rows for successful restores without recording failed ones', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '恢复审计书' }))
      fixture.registry.open(created.id)
      const active = fixture.registry.getActive()
      if (active === null) throw new Error('expected active project')
      insertChapter(active.db, {
        id: 'ch-1',
        title: '第一章',
        wordCount: 4,
        order: 1,
        status: 'canon',
        content: '最初正文'
      })
      fixture.nowRef.value = '2026-12-15T01:00:00.000Z'
      fixture.registry.backup(created.id, 'manual')
      const openBackups = fixture.registry.listBackups(created.id)
      const manual = openBackups.find((backup) => backup.reason === 'manual')
      const daily = openBackups.find((backup) => backup.reason === 'daily')
      if (manual === undefined || daily === undefined) {
        throw new Error('expected manual and daily backups')
      }
      expect(fixture.registry.listRestoreAudit(created.id)).toEqual([])

      // A failed restore (corrupt target) is never recorded.
      const corruptPath = join(created.folderPath, 'backups', 'manual-corrupt.db')
      writeFileSync(corruptPath, 'garbage')
      fixture.library
        .prepare<[string, string, string, string]>(
          `INSERT INTO backups (id, project_id, path, reason, schema_version, size_bytes, created_at)
           VALUES (?, ?, ?, 'manual', 8, 7, ?)`
        )
        .run('backup-corrupt', created.id, corruptPath, '2026-12-15T01:30:00.000Z')
      expectRegistryError(
        () => fixture.registry.restoreBackup('backup-corrupt'),
        'INVALID_INPUT',
        '备份数据库无效'
      )
      expect(fixture.registry.listRestoreAudit(created.id)).toEqual([])

      fixture.nowRef.value = '2026-12-15T02:00:00.000Z'
      fixture.registry.restoreBackup(manual.id)
      const firstAudit = fixture.registry.listRestoreAudit(created.id)
      expect(firstAudit).toHaveLength(1)
      expect(firstAudit[0]).toMatchObject({
        projectId: created.id,
        backupId: manual.id,
        backupReason: 'manual',
        backupFileName: manual.fileName,
        backupCreatedAt: manual.createdAt,
        restoredAt: '2026-12-15T02:00:00.000Z'
      })
      expect(firstAudit[0]?.id).toEqual(expect.any(String))
      const preRestore = fixture.registry
        .listBackups(created.id)
        .find((backup) => backup.reason === 'pre_restore')
      if (preRestore === undefined) throw new Error('expected pre-restore backup')
      expect(firstAudit[0]?.preRestoreBackupId).toBe(preRestore.id)

      // Deleting the restored backup and its pre-restore snapshot keeps history.
      fixture.registry.deleteBackup(manual.id)
      fixture.registry.deleteBackup(preRestore.id)
      expect(fixture.registry.listRestoreAudit(created.id)).toHaveLength(1)

      // A second restore is listed newest first alongside the first.
      fixture.nowRef.value = '2026-12-15T03:00:00.000Z'
      fixture.registry.restoreBackup(daily.id)
      const secondAudit = fixture.registry.listRestoreAudit(created.id)
      expect(secondAudit).toHaveLength(2)
      expect(secondAudit.map((row) => row.backupId)).toEqual([daily.id, manual.id])
      expect(secondAudit.map((row) => row.restoredAt)).toEqual([
        '2026-12-15T03:00:00.000Z',
        '2026-12-15T02:00:00.000Z'
      ])
      expect(secondAudit[0]).toMatchObject({
        backupReason: 'daily',
        backupFileName: daily.fileName,
        backupCreatedAt: daily.createdAt
      })
      expect(secondAudit[1]?.backupFileName).toBe(manual.fileName)

      expectRegistryError(
        () => fixture.registry.listRestoreAudit('missing-project'),
        'NOT_FOUND',
        '项目不存在'
      )
    } finally {
      dispose(fixture)
    }
  })


  it('spaces daily backups every K UTC days and validates the interval setting', () => {
    const fixture = createFixture()
    try {
      const created = fixture.registry.create(input({ title: '每日间隔书' }))
      expect(fixture.registry.getBackupDailyIntervalDays()).toBe(1)
      for (const invalid of [0, 31, 1.5, Number.NaN, '3' as unknown as number, null as unknown as number]) {
        expectRegistryError(
          () => fixture.registry.setBackupDailyIntervalDays(invalid),
          'INVALID_INPUT',
          '每日备份间隔必须是 1 到 30 之间的整数'
        )
      }
      fixture.registry.setBackupRetention(50)
      expect(fixture.registry.setBackupDailyIntervalDays(3)).toBe(3)
      expect(
        fixture.library
          .prepare<[], { value_json: string }>(
            "SELECT value_json FROM app_settings WHERE key = 'backup.dailyIntervalDays'"
          )
          .get()
      ).toEqual({ value_json: '3' })
      expect(newRegistry(fixture).getBackupDailyIntervalDays()).toBe(3)

      // Day 1: no recent daily backup → daily.
      fixture.nowRef.value = '2026-12-15T03:00:00.000Z'
      fixture.registry.open(created.id)
      expect(fixture.registry.listBackups(created.id).map((backup) => backup.reason)).toEqual([
        'daily'
      ])
      fixture.registry.close()

      // Days 2 and 3: a daily exists within the last 3 UTC days → auto_open instead.
      fixture.nowRef.value = '2026-12-16T03:00:00.000Z'
      fixture.registry.open(created.id)
      expect(fixture.registry.listBackups(created.id).map((backup) => backup.reason)).toEqual([
        'auto_open',
        'auto_close',
        'daily'
      ])
      fixture.registry.close()
      fixture.nowRef.value = '2026-12-17T03:00:00.000Z'
      fixture.registry.open(created.id)
      expect(fixture.registry.listBackups(created.id).map((backup) => backup.reason)).toEqual([
        'auto_open',
        'auto_close',
        'auto_open',
        'auto_close',
        'daily'
      ])
      fixture.registry.close()

      // Day 4: the day-1 daily is outside the 3-day window → a new daily is created.
      fixture.nowRef.value = '2026-12-18T03:00:00.000Z'
      fixture.registry.open(created.id)
      const backups = fixture.registry.listBackups(created.id)
      expect(backups[0]).toMatchObject({ reason: 'daily', createdAt: '2026-12-18T03:00:00.000Z' })
      expect(backups.filter((backup) => backup.reason === 'daily')).toHaveLength(2)
      expect(backups.filter((backup) => backup.reason === 'auto_open')).toHaveLength(2)

      // Manual backups remain available regardless of the interval.
      fixture.nowRef.value = '2026-12-18T04:00:00.000Z'
      fixture.registry.backup(created.id, 'manual')
      expect(fixture.registry.listBackups(created.id)[0]?.reason).toBe('manual')

      // Malformed stored values fall back to daily (1 day).
      for (const raw of ['"oops"', '0', '31', '1.5', 'null', '{}']) {
        fixture.library
          .prepare<[string]>(
            "UPDATE app_settings SET value_json = ? WHERE key = 'backup.dailyIntervalDays'"
          )
          .run(raw)
        expect(fixture.registry.getBackupDailyIntervalDays()).toBe(1)
      }
    } finally {
      dispose(fixture)
    }
  })

})
