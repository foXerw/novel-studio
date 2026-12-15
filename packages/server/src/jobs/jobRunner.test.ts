import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppError, type JobRecord } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { JobRepository, ORPHANED_JOB_ERROR } from './jobRepository'
import { JobRunner } from './jobRunner'

interface RunnerFixture {
  dir: string
  sqlite: SqliteDatabase
  runner: JobRunner
}

function createFixture(): RunnerFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-jobs-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)
  return { dir, sqlite, runner: new JobRunner(sqlite) }
}

function dispose(fixture: RunnerFixture): void {
  fixture.sqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

interface Deferred {
  promise: Promise<void>
  resolve: () => void
}

function deferred(): Deferred {
  let resolve!: () => void
  const promise = new Promise<void>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

async function waitFor<T>(
  probe: () => T | null | undefined | false,
  label: string,
  timeoutMs = 3000
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = probe()
    if (value) {
      return value
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`等待超时：${label}`)
}

async function waitForStatus(
  runner: JobRunner,
  id: string,
  status: JobRecord['status']
): Promise<JobRecord> {
  return waitFor(() => {
    const job = runner.get(id)
    return job?.status === status ? job : null
  }, `任务状态 ${status}`)
}

function captureAppError(action: () => unknown): AppError {
  try {
    action()
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)
    return error as AppError
  }
  throw new Error('预期抛出 AppError，但没有抛出')
}

describe('JobRunner queue lifecycle', () => {
  it('runs queued jobs one at a time and records progress and output', async () => {
    const fixture = createFixture()
    try {
      const gateA = deferred()
      const order: string[] = []

      const jobA = fixture.runner.start('blueprint', { seed: 'A' }, async (ctx) => {
        order.push('a-start')
        ctx.progress(0.25)
        await gateA.promise
        order.push('a-end')
        return { result: 'a' }
      })
      expect(jobA).toMatchObject({ type: 'blueprint', status: 'queued', progress: 0 })
      expect(JSON.parse(jobA.inputJson ?? 'null')).toEqual({ seed: 'A' })

      const runningA = await waitForStatus(fixture.runner, jobA.id, 'running')
      expect(runningA.startedAt).toBeDefined()
      expect(runningA.progress).toBe(0.25)

      const jobB = fixture.runner.start('blueprint', { seed: 'B' }, async () => {
        order.push('b-start')
        return { result: 'b' }
      })
      expect(jobB.status).toBe('queued')
      expect(fixture.runner.get(jobB.id)?.status).toBe('queued')
      expect(order).toEqual(['a-start'])

      gateA.resolve()
      const doneA = await waitForStatus(fixture.runner, jobA.id, 'done')
      expect(doneA.progress).toBe(1)
      expect(doneA.finishedAt).toBeDefined()
      expect(JSON.parse(doneA.outputJson ?? 'null')).toEqual({ result: 'a' })

      const doneB = await waitForStatus(fixture.runner, jobB.id, 'done')
      expect(doneB.progress).toBe(1)
      expect(JSON.parse(doneB.outputJson ?? 'null')).toEqual({ result: 'b' })
      expect(order).toEqual(['a-start', 'a-end', 'b-start'])
    } finally {
      dispose(fixture)
    }
  })

  it('clamps progress updates to the 0..1 range', async () => {
    const fixture = createFixture()
    try {
      const firstGate = deferred()
      const secondGate = deferred()
      const job = fixture.runner.start('blueprint', {}, async (ctx) => {
        ctx.progress(0.5)
        await firstGate.promise
        ctx.progress(-1)
        await secondGate.promise
        ctx.progress(2)
        return 'done'
      })

      await waitFor(() => fixture.runner.get(job.id)?.progress === 0.5, '进度 0.5')
      firstGate.resolve()
      await waitFor(() => fixture.runner.get(job.id)?.progress === 0, '进度下限 0')
      secondGate.resolve()
      const done = await waitForStatus(fixture.runner, job.id, 'done')
      expect(done.progress).toBe(1)
    } finally {
      dispose(fixture)
    }
  })
})

describe('JobRunner failures and cancellation', () => {
  it('records a throwing handler as error', async () => {
    const fixture = createFixture()
    try {
      const job = fixture.runner.start('blueprint', {}, async () => {
        throw new Error('boom')
      })

      const errored = await waitForStatus(fixture.runner, job.id, 'error')
      expect(errored.error).toContain('boom')
      expect(errored.finishedAt).toBeDefined()
    } finally {
      dispose(fixture)
    }
  })

  it('treats a handler AI_CANCELLED error as cancelled', async () => {
    const fixture = createFixture()
    try {
      const job = fixture.runner.start('blueprint', {}, async () => {
        throw new AppError('AI_CANCELLED', 'AI 请求已取消')
      })

      const cancelled = await waitForStatus(fixture.runner, job.id, 'cancelled')
      expect(cancelled.error).toBeUndefined()
      expect(cancelled.finishedAt).toBeDefined()
    } finally {
      dispose(fixture)
    }
  })

  it('aborts a running job signal and marks it cancelled', async () => {
    const fixture = createFixture()
    try {
      let signal: AbortSignal | undefined
      const job = fixture.runner.start('blueprint', {}, async (ctx) => {
        signal = ctx.signal
        await new Promise<never>((_, reject) => {
          ctx.signal.addEventListener(
            'abort',
            () => reject(new AppError('AI_CANCELLED', 'AI 请求已取消')),
            { once: true }
          )
        })
        throw new Error('unreachable')
      })

      await waitFor(() => fixture.runner.get(job.id)?.status === 'running', '任务开始运行')
      expect(signal?.aborted).toBe(false)

      const cancelled = fixture.runner.cancel(job.id)
      expect(cancelled.status).toBe('cancelled')
      expect(signal?.aborted).toBe(true)

      const raw = fixture.sqlite
        .prepare<[string], { cancel_requested: number; finished_at: string | null }>(
          'SELECT cancel_requested, finished_at FROM jobs WHERE id = ?'
        )
        .get(job.id)
      expect(raw?.cancel_requested).toBe(1)
      expect(raw?.finished_at).not.toBeNull()

      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(fixture.runner.get(job.id)?.status).toBe('cancelled')
    } finally {
      dispose(fixture)
    }
  })

  it('cancels a queued job without running its handler', async () => {
    const fixture = createFixture()
    try {
      const gate = deferred()
      let secondHandlerRan = false

      const first = fixture.runner.start('blueprint', {}, async () => {
        await gate.promise
        return 'first'
      })
      await waitFor(() => fixture.runner.get(first.id)?.status === 'running', '第一个任务运行')

      const second = fixture.runner.start('blueprint', {}, async () => {
        secondHandlerRan = true
        return 'second'
      })
      await waitFor(() => fixture.runner.get(second.id)?.status === 'queued', '第二个任务排队')

      const cancelled = fixture.runner.cancel(second.id)
      expect(cancelled.status).toBe('cancelled')

      gate.resolve()
      await waitForStatus(fixture.runner, first.id, 'done')
      await new Promise((resolve) => setTimeout(resolve, 20))

      expect(secondHandlerRan).toBe(false)
      expect(fixture.runner.get(second.id)?.status).toBe('cancelled')
    } finally {
      dispose(fixture)
    }
  })

  it('throws NOT_FOUND when cancelling an unknown job', () => {
    const fixture = createFixture()
    try {
      expect(captureAppError(() => fixture.runner.cancel('missing')).code).toBe('NOT_FOUND')
    } finally {
      dispose(fixture)
    }
  })
})

describe('JobRunner live activity (R18)', () => {
  it('reports no live activity before any job is started', () => {
    const fixture = createFixture()
    try {
      expect(fixture.runner.hasLiveActive()).toBe(false)
    } finally {
      dispose(fixture)
    }
  })

  it('reports queued and running jobs owned by this runner as live', async () => {
    const fixture = createFixture()
    try {
      const gate = deferred()
      const job = fixture.runner.start('blueprint', {}, async () => {
        await gate.promise
        return 'done'
      })
      expect(fixture.runner.hasLiveActive()).toBe(true)

      await waitFor(() => fixture.runner.get(job.id)?.status === 'running', '任务运行')
      expect(fixture.runner.hasLiveActive()).toBe(true)

      gate.resolve()
      await waitForStatus(fixture.runner, job.id, 'done')
      expect(fixture.runner.hasLiveActive()).toBe(false)
    } finally {
      dispose(fixture)
    }
  })

  it('ignores persisted queued/running rows owned by another runner instance', async () => {
    const fixture = createFixture()
    try {
      const gate = deferred()
      const running = fixture.runner.start('blueprint', {}, async () => {
        await gate.promise
        return 'running'
      })
      const queued = fixture.runner.start('blueprint', {}, async () => 'queued')
      await waitFor(() => fixture.runner.get(running.id)?.status === 'running', '任务运行')
      expect(fixture.runner.get(queued.id)?.status).toBe('queued')

      const reopened = new JobRunner(fixture.sqlite)
      expect(reopened.get(running.id)?.status).toBe('running')
      expect(reopened.get(queued.id)?.status).toBe('queued')
      expect(reopened.hasLiveActive()).toBe(false)

      gate.resolve()
      await waitForStatus(fixture.runner, running.id, 'done')
      await waitForStatus(fixture.runner, queued.id, 'done')
    } finally {
      dispose(fixture)
    }
  })

  it('stops reporting a cancelled job as live immediately', async () => {
    const fixture = createFixture()
    try {
      const job = fixture.runner.start('blueprint', {}, async (ctx) => {
        await new Promise<never>((_, reject) => {
          const abort = () => reject(new AppError('AI_CANCELLED', 'AI 请求已取消'))
          if (ctx.signal.aborted) {
            abort()
            return
          }
          ctx.signal.addEventListener('abort', abort, { once: true })
        })
        throw new Error('unreachable')
      })
      await waitFor(() => fixture.runner.get(job.id)?.status === 'running', '任务运行')
      expect(fixture.runner.hasLiveActive()).toBe(true)

      fixture.runner.cancel(job.id)
      expect(fixture.runner.hasLiveActive()).toBe(false)

      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(fixture.runner.get(job.id)?.status).toBe('cancelled')
    } finally {
      dispose(fixture)
    }
  })
})

describe('JobRunner orphan cleanup (R6)', () => {
  it('fails persisted orphan jobs with the current time and reports the change count', () => {
    const fixture = createFixture()
    try {
      const repo = new JobRepository(fixture.sqlite)
      const queued = repo.create({ type: 'blueprint' })
      const running = repo.create({ type: 'blueprint' })
      repo.update(running.id, { status: 'running', startedAt: '2026-12-15T09:00:00.000Z' })
      const paused = repo.create({ type: 'blueprint' })
      repo.update(paused.id, { status: 'paused' })
      const done = repo.create({ type: 'blueprint' })
      repo.update(done.id, { status: 'done', finishedAt: '2026-12-15T08:00:00.000Z' })

      const before = Date.now()
      const changed = fixture.runner.failOrphaned()
      const after = Date.now()
      expect(changed).toBe(3)

      for (const id of [queued.id, running.id, paused.id]) {
        const failed = fixture.runner.get(id)
        expect(failed).toMatchObject({ status: 'error', error: ORPHANED_JOB_ERROR })
        expect(failed?.finishedAt).toBeDefined()
        const finishedAt = Date.parse(failed?.finishedAt ?? '')
        expect(finishedAt).toBeGreaterThanOrEqual(before)
        expect(finishedAt).toBeLessThanOrEqual(after)
      }
      expect(fixture.runner.get(done.id)).toMatchObject({ status: 'done' })
      expect(fixture.runner.get(done.id)?.finishedAt).toBe('2026-12-15T08:00:00.000Z')
      expect(fixture.runner.failOrphaned()).toBe(0)
    } finally {
      dispose(fixture)
    }
  })
})

describe('JobRunner persistence', () => {
  it('exposes a completed job to a new runner instance', async () => {
    const fixture = createFixture()
    try {
      const job = fixture.runner.start('blueprint', { seed: 'persisted' }, async () => {
        return { persisted: true }
      })
      const done = await waitForStatus(fixture.runner, job.id, 'done')

      const reopened = new JobRunner(fixture.sqlite)
      const loaded = reopened.get(job.id)
      expect(loaded).toEqual(done)
      expect(loaded).toMatchObject({
        id: job.id,
        type: 'blueprint',
        status: 'done',
        progress: 1
      })
      expect(loaded?.createdAt).toBe(done.createdAt)
      expect(loaded?.startedAt).toBeDefined()
      expect(loaded?.finishedAt).toBeDefined()
      expect(JSON.parse(loaded?.outputJson ?? 'null')).toEqual({ persisted: true })
      expect(reopened.get('missing')).toBeNull()
    } finally {
      dispose(fixture)
    }
  })
})
