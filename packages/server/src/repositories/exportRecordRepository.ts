import {
  newId,
  nowIso,
  type ExportFormat,
  type ExportRecordStatus,
  type ExportRecordView
} from '@novel-studio/core'
import { desc, eq, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { exportRecords } from '../db/librarySchema'
import type { SqliteDatabase } from '../db/sqlite'

/** Input for recording one export attempt in `library.db.exports`. */
export interface RecordExportInput {
  projectId: string
  format: ExportFormat
  path: string
  status: ExportRecordStatus
  error?: string | null
}

/** Input for starting one export attempt in `running` status. */
export interface StartExportInput {
  projectId: string
  format: ExportFormat
  path: string
}

/** Terminal transition for one export attempt. */
export interface FinishExportInput {
  status: 'done' | 'error'
  error: string | null
}

type ExportRecordRow = typeof exportRecords.$inferSelect

function toExportRecordView(row: ExportRecordRow): ExportRecordView {
  return {
    id: row.id,
    projectId: row.projectId,
    format: row.format,
    path: row.path,
    status: row.status,
    error: row.error,
    createdAt: row.createdAt
  }
}

/**
 * Ledger of export attempts stored in `library.db.exports` (M6,
 * docs/02-data-model.md §2.4). Every attempt starts as a `running` row and is
 * finished as `done`/`error`; rows are listed newest first, optionally scoped
 * to one project.
 */
export class ExportRecordRepository {
  private readonly db: BetterSQLite3Database

  constructor(library: SqliteDatabase) {
    this.db = drizzle(library)
  }

  /** Inserts a `running` export attempt row and returns its persisted view. */
  start(input: StartExportInput): ExportRecordView {
    const row: ExportRecordRow = {
      id: newId(),
      projectId: input.projectId,
      format: input.format,
      path: input.path,
      status: 'running',
      error: null,
      createdAt: nowIso()
    }
    this.db.insert(exportRecords).values(row).run()
    return toExportRecordView(row)
  }

  /** Transitions an export attempt row to its terminal status and error. */
  finish(id: string, input: FinishExportInput): void {
    this.db
      .update(exportRecords)
      .set({ status: input.status, error: input.error })
      .where(eq(exportRecords.id, id))
      .run()
  }

  /** Inserts a new export attempt row and returns its persisted view. */
  record(input: RecordExportInput): ExportRecordView {
    const row: ExportRecordRow = {
      id: newId(),
      projectId: input.projectId,
      format: input.format,
      path: input.path,
      status: input.status,
      error: input.error ?? null,
      createdAt: nowIso()
    }
    this.db.insert(exportRecords).values(row).run()
    return toExportRecordView(row)
  }

  /** Lists export attempts newest first; pass `projectId` to filter. */
  list(projectId?: string): ExportRecordView[] {
    const order = [desc(exportRecords.createdAt), sql`exports.rowid desc`]
    const rows =
      projectId === undefined
        ? this.db.select().from(exportRecords).orderBy(...order).all()
        : this.db
            .select()
            .from(exportRecords)
            .where(eq(exportRecords.projectId, projectId))
            .orderBy(...order)
            .all()
    return rows.map(toExportRecordView)
  }
}
