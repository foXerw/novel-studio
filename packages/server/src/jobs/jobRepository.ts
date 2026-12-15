import { newId, nowIso, type JobRecord, type JobStatus } from '@novel-studio/core'
import { eq, inArray } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { jobs } from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'

/** Job types accepted by the project DB's `jobs.type` CHECK constraint. */
export const JOB_TYPES = [
  'blueprint',
  'plan',
  'generation',
  'extraction',
  'review',
  'impact',
  'summary',
  'import',
  'export',
  'story_doctor'
] as const
export type JobType = (typeof JOB_TYPES)[number]

/** Error recorded on jobs whose process ended while they were still active. */
export const ORPHANED_JOB_ERROR = '应用重启，任务已中断'

const ORPHANED_JOB_STATUSES: JobStatus[] = ['queued', 'running', 'paused']

export interface NewJob {
  type: JobType
  targetType?: string | null
  targetId?: string | null
  inputJson?: string | null
}

export interface JobPatch {
  status?: JobStatus
  progress?: number
  outputJson?: string | null
  error?: string | null
  cancelRequested?: boolean
  startedAt?: string | null
  finishedAt?: string | null
}

type JobDbRow = typeof jobs.$inferSelect

function toJobRecord(row: JobDbRow): JobRecord {
  const record: JobRecord = {
    id: row.id,
    type: row.type,
    status: row.status,
    progress: row.progress,
    createdAt: row.createdAt
  }
  if (row.inputJson !== null) record.inputJson = row.inputJson
  if (row.outputJson !== null) record.outputJson = row.outputJson
  if (row.error !== null) record.error = row.error
  if (row.startedAt !== null) record.startedAt = row.startedAt
  if (row.finishedAt !== null) record.finishedAt = row.finishedAt
  return record
}

/** Typed access to the persisted `jobs` queue rows. */
export class JobRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  create(input: NewJob): JobRecord {
    const id = newId()
    this.db
      .insert(jobs)
      .values({
        id,
        type: input.type,
        targetType: input.targetType ?? null,
        targetId: input.targetId ?? null,
        status: 'queued',
        priority: 0,
        progress: 0,
        inputJson: input.inputJson ?? null,
        outputJson: null,
        inputTokens: 0,
        outputTokens: 0,
        error: null,
        cancelRequested: false,
        createdAt: nowIso(),
        startedAt: null,
        finishedAt: null
      })
      .run()

    const created = this.get(id)
    if (created === null) {
      throw new Error(`Job ${id} was not persisted`)
    }
    return created
  }

  get(id: string): JobRecord | null {
    const row = this.db.select().from(jobs).where(eq(jobs.id, id)).get()
    return row ? toJobRecord(row) : null
  }

  /**
   * R6: marks persisted `queued`/`running`/`paused` rows left behind by a
   * previous process as `error`, preserving every other column. Returns the
   * number of rows changed.
   */
  failOrphaned(now: string): number {
    const result = this.db
      .update(jobs)
      .set({ status: 'error', error: ORPHANED_JOB_ERROR, finishedAt: now })
      .where(inArray(jobs.status, ORPHANED_JOB_STATUSES))
      .run()
    return result.changes
  }

  update(id: string, patch: JobPatch): void {
    const values: Partial<typeof jobs.$inferInsert> = {}
    if (patch.status !== undefined) values.status = patch.status
    if (patch.progress !== undefined) values.progress = patch.progress
    if (patch.outputJson !== undefined) values.outputJson = patch.outputJson
    if (patch.error !== undefined) values.error = patch.error
    if (patch.cancelRequested !== undefined) values.cancelRequested = patch.cancelRequested
    if (patch.startedAt !== undefined) values.startedAt = patch.startedAt
    if (patch.finishedAt !== undefined) values.finishedAt = patch.finishedAt
    if (Object.keys(values).length === 0) {
      return
    }
    this.db.update(jobs).set(values).where(eq(jobs.id, id)).run()
  }
}
