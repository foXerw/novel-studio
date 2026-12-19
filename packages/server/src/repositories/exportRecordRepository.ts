import {
  AppError,
  newId,
  nowIso,
  type ExportFormat,
  type ExportRecordStatus,
  type ExportRecordView,
  type PdfLayoutOptions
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

export const EXPORT_PDF_LAYOUT_SETTING_KEY = 'export.pdfLayout'
export const EXPORT_PDF_LAYOUT_INVALID_MESSAGE = 'PDF 版式参数无效'
export const DEFAULT_EXPORT_PDF_LAYOUT: Readonly<Required<PdfLayoutOptions>> = {
  paper: 'A4',
  orientation: 'portrait',
  bodyFontSize: 12,
  marginX: 64,
  marginY: 72
}

function inLayoutRange(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

function isValidPdfLayoutValue(value: unknown): value is PdfLayoutOptions {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const record = value as Record<string, unknown>
  return (
    (record.paper === undefined || record.paper === 'A4' || record.paper === 'A5') &&
    (record.orientation === undefined ||
      record.orientation === 'portrait' ||
      record.orientation === 'landscape') &&
    inLayoutRange(record.bodyFontSize, 10, 18) &&
    inLayoutRange(record.marginX, 40, 100) &&
    inLayoutRange(record.marginY, 40, 120)
  )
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
  private readonly library: SqliteDatabase

  constructor(library: SqliteDatabase) {
    this.db = drizzle(library)
    this.library = library
  }

  /** Reads the library-wide default PDF layout preference, falling back to M10 defaults. */
  getPdfLayout(): PdfLayoutOptions {
    const row = this.library
      .prepare<[string], { value_json: string }>(
        'SELECT value_json FROM app_settings WHERE key = ?'
      )
      .get(EXPORT_PDF_LAYOUT_SETTING_KEY)
    if (row === undefined) {
      return { ...DEFAULT_EXPORT_PDF_LAYOUT }
    }
    try {
      const parsed: unknown = JSON.parse(row.value_json)
      if (isValidPdfLayoutValue(parsed)) {
        return {
          paper: parsed.paper === 'A5' ? 'A5' : 'A4',
          orientation: parsed.orientation === 'landscape' ? 'landscape' : 'portrait',
          bodyFontSize: parsed.bodyFontSize,
          marginX: parsed.marginX,
          marginY: parsed.marginY
        }
      }
    } catch {
      // Fall through to the default for malformed stored values.
    }
    return { ...DEFAULT_EXPORT_PDF_LAYOUT }
  }

  /** Validates and persists the library-wide default PDF layout preference. */
  savePdfLayout(layout: PdfLayoutOptions): PdfLayoutOptions {
    if (!isValidPdfLayoutValue(layout)) {
      throw new AppError('INVALID_INPUT', EXPORT_PDF_LAYOUT_INVALID_MESSAGE)
    }
    const canonical: Required<PdfLayoutOptions> = {
      paper: layout.paper === 'A5' ? 'A5' : 'A4',
      orientation: layout.orientation === 'landscape' ? 'landscape' : 'portrait',
      bodyFontSize: layout.bodyFontSize,
      marginX: layout.marginX,
      marginY: layout.marginY
    }
    this.library
      .prepare<[string, string, string]>(
        `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(EXPORT_PDF_LAYOUT_SETTING_KEY, JSON.stringify(canonical), nowIso())
    return canonical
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
