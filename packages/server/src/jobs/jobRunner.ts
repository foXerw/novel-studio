import { AppError, nowIso, type JobRecord } from '@novel-studio/core'
import type { SqliteDatabase } from '../db/sqlite'
import { JobRepository, type JobType } from './jobRepository'

/** Execution context passed to a job handler. */
export interface JobContext {
  signal: AbortSignal
  /** Persists progress, clamped to the DB's 0..1 range. */
  progress(value: number): void
}

export interface JobStartOptions {
  targetType?: string | null
  targetId?: string | null
}

interface QueuedJob {
  id: string
  handler: (ctx: JobContext) => Promise<unknown>
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function clampProgress(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Math.min(1, Math.max(0, value))
}

function serializeResult(result: unknown): string | null {
  if (result === undefined) {
    return null
  }
  return JSON.stringify(result) ?? null
}

/**
 * Persisted FIFO job queue with concurrency 1. Jobs are written to the
 * project DB's `jobs` table on `start`, become `running` one at a time, and end
 * as `done`, `error`, or `cancelled`. Handlers run in this process, so only
 * `get`/`cancel` state survives a restart (queued rows need a new handler).
 */
export class JobRunner {
  private readonly repo: JobRepository
  private readonly queue: QueuedJob[] = []
  private readonly controllers = new Map<string, AbortController>()
  private processing = false
  private pumpScheduled = false

  constructor(sqlite: SqliteDatabase) {
    this.repo = new JobRepository(sqlite)
  }

  /**
   * Persists and enqueues a job, returning its queued snapshot. The handler
   * starts on a microtask, after any queued jobs ahead of it have finished.
   */
  start<T>(
    type: JobType,
    input: unknown,
    handler: (ctx: JobContext) => Promise<T>,
    options: JobStartOptions = {}
  ): JobRecord {
    const inputJson = input === undefined ? null : (JSON.stringify(input) ?? null)
    const record = this.repo.create({
      type,
      targetType: options.targetType ?? null,
      targetId: options.targetId ?? null,
      inputJson
    })
    this.queue.push({ id: record.id, handler })
    this.schedulePump()
    return record
  }

  get(id: string): JobRecord | null {
    return this.repo.get(id)
  }

  /**
   * R6: fails persisted `queued`/`running`/`paused` rows from a previous
   * process. Callers invoke this when building a runtime, when no job is live
   * in this process.
   */
  failOrphaned(): number {
    return this.repo.failOrphaned(nowIso())
  }

  /**
   * R18: true only while this process owns a queued or running job. Persisted
   * rows left `queued`/`running` by a previous process are deliberately not
   * live: jobs are not resumed across a restart, so blocking project switches
   * on such orphans would dead-end navigation after an ordinary quit-mid-job.
   */
  hasLiveActive(): boolean {
    for (const queued of this.queue) {
      if (this.repo.get(queued.id)?.status === 'queued') {
        return true
      }
    }
    for (const id of this.controllers.keys()) {
      if (this.repo.get(id)?.status === 'running') {
        return true
      }
    }
    return false
  }

  /**
   * Requests cancellation. Queued jobs never invoke their handler; running
   * jobs get their signal aborted and are marked `cancelled` immediately.
   * Terminal jobs are returned unchanged.
   */
  cancel(id: string): JobRecord {
    const current = this.repo.get(id)
    if (current === null) {
      throw new AppError('NOT_FOUND', '任务不存在')
    }
    if (
      current.status === 'done' ||
      current.status === 'error' ||
      current.status === 'cancelled'
    ) {
      return current
    }

    this.repo.update(id, {
      status: 'cancelled',
      cancelRequested: true,
      finishedAt: nowIso()
    })
    this.controllers.get(id)?.abort()

    const updated = this.repo.get(id)
    if (updated === null) {
      throw new AppError('NOT_FOUND', '任务不存在')
    }
    return updated
  }

  private schedulePump(): void {
    if (this.pumpScheduled) {
      return
    }
    this.pumpScheduled = true
    queueMicrotask(() => {
      this.pumpScheduled = false
      // A closed/corrupt DB cannot be surfaced through a job row; never leave an
      // unhandled rejection behind. Handler failures are handled per job.
      void this.pump().catch(() => undefined)
    })
  }

  private async pump(): Promise<void> {
    if (this.processing) {
      return
    }
    this.processing = true
    try {
      for (;;) {
        const next = this.queue.shift()
        if (next === undefined) {
          return
        }

        const queued = this.repo.get(next.id)
        if (queued === null || queued.status !== 'queued') {
          continue
        }

        const controller = new AbortController()
        this.controllers.set(next.id, controller)
        this.repo.update(next.id, { status: 'running', startedAt: nowIso() })

        try {
          const result = await next.handler({
            signal: controller.signal,
            progress: (value) => this.reportProgress(next.id, value)
          })
          const latest = this.repo.get(next.id)
          if (latest?.status === 'running') {
            this.repo.update(next.id, {
              status: 'done',
              progress: 1,
              outputJson: serializeResult(result),
              finishedAt: nowIso()
            })
          }
        } catch (error) {
          const latest = this.repo.get(next.id)
          if (latest?.status === 'running') {
            const cancelled =
              controller.signal.aborted ||
              (error instanceof AppError && error.code === 'AI_CANCELLED')
            if (cancelled) {
              this.repo.update(next.id, { status: 'cancelled', finishedAt: nowIso() })
            } else {
              this.repo.update(next.id, {
                status: 'error',
                error: errorMessage(error),
                finishedAt: nowIso()
              })
            }
          }
        } finally {
          this.controllers.delete(next.id)
        }
      }
    } finally {
      this.processing = false
    }
  }

  private reportProgress(id: string, value: number): void {
    const current = this.repo.get(id)
    // Cancel/complete wins over late progress callbacks from an aborting handler.
    if (current === null || current.status !== 'running') {
      return
    }
    this.repo.update(id, { progress: clampProgress(value) })
  }
}
