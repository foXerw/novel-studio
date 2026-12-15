import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { JOB_TYPES, JobRepository, ORPHANED_JOB_ERROR } from './jobRepository'

const NOW = '2026-12-15T10:00:00.000Z'

interface RepoFixture {
  dir: string
  sqlite: SqliteDatabase
  repo: JobRepository
}

function createFixture(): RepoFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-job-repo-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)
  return { dir, sqlite, repo: new JobRepository(sqlite) }
}

function dispose(fixture: RepoFixture): void {
  fixture.sqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

interface RawJobRow {
  id: string
  type: string
  target_type: string | null
  target_id: string | null
  status: string
  priority: number
  progress: number
  input_json: string | null
  output_json: string | null
  model: string | null
  prompt_version_id: string | null
  input_tokens: number
  output_tokens: number
  cost_estimate: number | null
  error: string | null
  cancel_requested: number
  created_at: string
  started_at: string | null
  finished_at: string | null
}

function rawRow(sqlite: SqliteDatabase, id: string): RawJobRow {
  const row = sqlite.prepare<[string], RawJobRow>('SELECT * FROM jobs WHERE id = ?').get(id)
  if (row === undefined) {
    throw new Error(`missing job row ${id}`)
  }
  return row
}

/** Every column except the three `failOrphaned` is allowed to rewrite. */
function preservedColumns(row: RawJobRow): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...row }
  delete copy.status
  delete copy.error
  delete copy.finished_at
  return copy
}

describe('JobRepository.failOrphaned', () => {
  it('uses the exact restart interruption message', () => {
    expect(ORPHANED_JOB_ERROR).toBe('应用重启，任务已中断')
  })

  it('fails queued, running, and paused jobs and preserves every other field', () => {
    const fixture = createFixture()
    try {
      const queued = fixture.repo.create({
        type: 'blueprint',
        targetType: 'project',
        targetId: 'p1',
        inputJson: '{"seed":"queued"}'
      })
      const running = fixture.repo.create({
        type: 'generation',
        targetType: 'chapter',
        targetId: 'c1',
        inputJson: '{"chapterId":"c1"}'
      })
      fixture.repo.update(running.id, {
        status: 'running',
        progress: 0.4,
        outputJson: '{"partial":true}',
        cancelRequested: true,
        startedAt: '2026-12-15T09:00:00.000Z'
      })
      const paused = fixture.repo.create({ type: 'review', inputJson: '{"scope":"all"}' })
      fixture.repo.update(paused.id, {
        status: 'paused',
        progress: 0.6,
        startedAt: '2026-12-15T09:05:00.000Z'
      })

      const done = fixture.repo.create({ type: 'summary' })
      fixture.repo.update(done.id, {
        status: 'done',
        progress: 1,
        outputJson: '{"ok":true}',
        startedAt: '2026-12-15T08:00:00.000Z',
        finishedAt: '2026-12-15T08:01:00.000Z'
      })
      const errored = fixture.repo.create({ type: 'impact' })
      fixture.repo.update(errored.id, {
        status: 'error',
        error: 'original failure',
        startedAt: '2026-12-15T08:10:00.000Z',
        finishedAt: '2026-12-15T08:11:00.000Z'
      })
      const cancelled = fixture.repo.create({ type: 'export' })
      fixture.repo.update(cancelled.id, {
        status: 'cancelled',
        cancelRequested: true,
        startedAt: '2026-12-15T08:20:00.000Z',
        finishedAt: '2026-12-15T08:21:00.000Z'
      })

      const orphanIds = [queued.id, running.id, paused.id]
      const terminalIds = [done.id, errored.id, cancelled.id]
      const orphanBefore = new Map(
        orphanIds.map((id) => [id, preservedColumns(rawRow(fixture.sqlite, id))])
      )
      const terminalBefore = new Map(terminalIds.map((id) => [id, rawRow(fixture.sqlite, id)]))

      expect(fixture.repo.failOrphaned(NOW)).toBe(3)

      for (const id of orphanIds) {
        const after = rawRow(fixture.sqlite, id)
        expect(after.status).toBe('error')
        expect(after.error).toBe(ORPHANED_JOB_ERROR)
        expect(after.finished_at).toBe(NOW)
        expect(preservedColumns(after)).toEqual(orphanBefore.get(id))
      }
      for (const id of terminalIds) {
        expect(rawRow(fixture.sqlite, id)).toEqual(terminalBefore.get(id))
      }

      // Rows that are already terminal are not rewritten by a later cleanup pass.
      expect(fixture.repo.failOrphaned('2026-12-15T11:00:00.000Z')).toBe(0)
      for (const id of orphanIds) {
        expect(rawRow(fixture.sqlite, id).finished_at).toBe(NOW)
      }
    } finally {
      dispose(fixture)
    }
  })

  it('returns 0 when there are no orphaned jobs', () => {
    const fixture = createFixture()
    try {
      expect(fixture.repo.failOrphaned(NOW)).toBe(0)

      const done = fixture.repo.create({ type: 'blueprint' })
      fixture.repo.update(done.id, {
        status: 'done',
        finishedAt: '2026-12-15T08:01:00.000Z'
      })

      expect(fixture.repo.failOrphaned(NOW)).toBe(0)
      expect(fixture.repo.get(done.id)).toMatchObject({ status: 'done' })
    } finally {
      dispose(fixture)
    }
  })

  it('supports story_doctor jobs and rejects invalid job types', () => {
    const fixture = createFixture()
    try {
      expect(JOB_TYPES).toContain('story_doctor')
      const job = fixture.repo.create({
        type: 'story_doctor',
        targetType: 'project',
        targetId: 'p1',
        inputJson: '{"message":"修正主角能力"}'
      })
      expect(job).toMatchObject({ type: 'story_doctor', status: 'queued' })
      expect(rawRow(fixture.sqlite, job.id).type).toBe('story_doctor')

      expect(() =>
        fixture.sqlite
          .prepare<[string, string, string]>(
            'INSERT INTO jobs (id, type, created_at) VALUES (?, ?, ?)'
          )
          .run('job-bad', 'doctor', NOW)
      ).toThrow(/CHECK/)
    } finally {
      dispose(fixture)
    }
  })
})
