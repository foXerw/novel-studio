import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ExportRecordViewSchema } from '@novel-studio/core'
import { afterEach, describe, expect, it } from 'vitest'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { ExportRecordRepository } from './exportRecordRepository'

const BASE_TIME = '2026-01-01T00:00:00.000Z'

interface Fixture {
  dir: string
  sqlite: SqliteDatabase
  repo: ExportRecordRepository
}

const activeFixtures: Fixture[] = []

afterEach(() => {
  for (const fixture of activeFixtures.splice(0)) {
    fixture.sqlite.close()
    rmSync(fixture.dir, { recursive: true, force: true })
  }
})

function insertLibraryProject(
  sqlite: SqliteDatabase,
  projectId: string,
  folderName: string
): void {
  sqlite
    .prepare<[string, string, string, string, string]>(
      `INSERT INTO projects (id, name, folder_path, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(projectId, `项目 ${projectId}`, folderName, BASE_TIME, BASE_TIME)
}

function createFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-export-record-repo-'))
  const sqlite = openSqlite(join(dir, 'library.db'))
  applyLibraryMigrations(sqlite)
  insertLibraryProject(sqlite, 'project-1', join(dir, 'project-1'))
  insertLibraryProject(sqlite, 'project-2', join(dir, 'project-2'))
  const fixture: Fixture = {
    dir,
    sqlite,
    repo: new ExportRecordRepository(sqlite)
  }
  activeFixtures.push(fixture)
  return fixture
}

function setCreatedAt(sqlite: SqliteDatabase, id: string, createdAt: string): void {
  sqlite.prepare('UPDATE exports SET created_at = ? WHERE id = ?').run(createdAt, id)
}

describe('ExportRecordRepository', () => {
  it('records an export row and returns the persisted view', () => {
    const fixture = createFixture()

    const done = fixture.repo.record({
      projectId: 'project-1',
      format: 'markdown',
      path: '/exports/first',
      status: 'done'
    })
    expect(done.projectId).toBe('project-1')
    expect(done.format).toBe('markdown')
    expect(done.path).toBe('/exports/first')
    expect(done.status).toBe('done')
    expect(done.error).toBeNull()
    expect(done.id).not.toBe('')
    expect(Number.isNaN(Date.parse(done.createdAt))).toBe(false)
    expect(ExportRecordViewSchema.parse(done)).toEqual(done)

    const persisted = fixture.sqlite
      .prepare<
        [string],
        {
          id: string
          project_id: string
          format: string
          path: string
          status: string
          error: string | null
          created_at: string
        }
      >('SELECT * FROM exports WHERE id = ?')
      .get(done.id)
    expect(persisted).toEqual({
      id: done.id,
      project_id: 'project-1',
      format: 'markdown',
      path: '/exports/first',
      status: 'done',
      error: null,
      created_at: done.createdAt
    })

    const failed = fixture.repo.record({
      projectId: 'project-1',
      format: 'json',
      path: '/exports/second',
      status: 'error',
      error: '磁盘已满'
    })
    expect(failed.status).toBe('error')
    expect(failed.error).toBe('磁盘已满')
    expect(failed.id).not.toBe(done.id)
    expect(ExportRecordViewSchema.parse(failed)).toEqual(failed)
  })

  it('starts a running export row and finishes it as done or error', () => {
    const fixture = createFixture()

    const started = fixture.repo.start({
      projectId: 'project-1',
      format: 'markdown',
      path: '/exports/started'
    })
    expect(started).toMatchObject({
      projectId: 'project-1',
      format: 'markdown',
      path: '/exports/started',
      status: 'running',
      error: null
    })
    expect(started.id).not.toBe('')
    expect(Number.isNaN(Date.parse(started.createdAt))).toBe(false)
    expect(ExportRecordViewSchema.parse(started)).toEqual(started)
    expect(fixture.repo.list('project-1')).toEqual([started])

    const failed = fixture.repo.start({
      projectId: 'project-1',
      format: 'json',
      path: '/exports/failed'
    })
    fixture.repo.finish(started.id, { status: 'done', error: null })
    fixture.repo.finish(failed.id, { status: 'error', error: '磁盘已满' })
    expect(() =>
      fixture.repo.finish('missing', { status: 'error', error: '无此记录' })
    ).not.toThrow()

    const byId = new Map(fixture.repo.list('project-1').map((row) => [row.id, row]))
    expect(byId.get(started.id)).toEqual({ ...started, status: 'done', error: null })
    expect(byId.get(failed.id)).toEqual({
      ...failed,
      status: 'error',
      error: '磁盘已满'
    })
  })

  it('lists newest first with rowid tie-breaks and filters by project', () => {
    const fixture = createFixture()
    const first = fixture.repo.record({
      projectId: 'project-1',
      format: 'markdown',
      path: '/exports/a',
      status: 'done'
    })
    const second = fixture.repo.record({
      projectId: 'project-1',
      format: 'json',
      path: '/exports/b',
      status: 'error',
      error: '导出失败'
    })
    const third = fixture.repo.record({
      projectId: 'project-1',
      format: 'json',
      path: '/exports/c',
      status: 'running'
    })
    const other = fixture.repo.record({
      projectId: 'project-2',
      format: 'markdown',
      path: '/exports/d',
      status: 'done'
    })

    setCreatedAt(fixture.sqlite, first.id, '2026-01-02T00:00:00.000Z')
    setCreatedAt(fixture.sqlite, second.id, '2026-01-01T00:00:00.000Z')
    setCreatedAt(fixture.sqlite, third.id, '2026-01-02T00:00:00.000Z')
    setCreatedAt(fixture.sqlite, other.id, '2026-01-03T00:00:00.000Z')

    expect(fixture.repo.list('project-1').map((row) => row.id)).toEqual([
      third.id,
      first.id,
      second.id
    ])
    expect(fixture.repo.list('project-2').map((row) => row.id)).toEqual([other.id])
    expect(fixture.repo.list().map((row) => row.id)).toEqual([
      other.id,
      third.id,
      first.id,
      second.id
    ])
    expect(fixture.repo.list('missing-project')).toEqual([])

    const rows = fixture.repo.list('project-1')
    expect(rows[0]).toEqual({
      id: third.id,
      projectId: 'project-1',
      format: 'json',
      path: '/exports/c',
      status: 'running',
      error: null,
      createdAt: '2026-01-02T00:00:00.000Z'
    })
    expect(rows[2].error).toBe('导出失败')
  })
})
