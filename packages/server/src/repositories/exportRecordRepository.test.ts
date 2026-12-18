import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppError } from '@novel-studio/core'
import { afterEach, describe, expect, it } from 'vitest'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { ExportRecordRepository } from './exportRecordRepository'

const DEFAULT_LAYOUT = { bodyFontSize: 12, marginX: 64, marginY: 72 }

interface LayoutFixture {
  dir: string
  library: SqliteDatabase
  repository: ExportRecordRepository
}

const fixtures: LayoutFixture[] = []

function createFixture(): LayoutFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-export-layout-'))
  const library = openSqlite(join(dir, 'library.db'))
  applyLibraryMigrations(library)
  const fixture: LayoutFixture = {
    dir,
    library,
    repository: new ExportRecordRepository(library)
  }
  fixtures.push(fixture)
  return fixture
}

afterEach(() => {
  for (const fixture of fixtures.splice(0)) {
    fixture.library.close()
    rmSync(fixture.dir, { recursive: true, force: true })
  }
})

function readStoredRaw(library: SqliteDatabase): string | undefined {
  return library
    .prepare<[], { value_json: string }>(
      "SELECT value_json FROM app_settings WHERE key = 'export.pdfLayout'"
    )
    .get()?.value_json
}

function writeStoredRaw(library: SqliteDatabase, raw: string): void {
  library
    .prepare<[string]>(
      `INSERT INTO app_settings (key, value_json, updated_at) VALUES ('export.pdfLayout', ?, '2026-01-01T00:00:00.000Z')
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
    )
    .run(raw)
}

function captureError(run: () => unknown): AppError {
  try {
    run()
  } catch (error) {
    if (error instanceof AppError) {
      return error
    }
    throw error
  }
  throw new Error('expected an AppError')
}

describe('ExportRecordRepository PDF layout preferences', () => {
  it('returns the default layout when nothing is stored and persists saved layouts', () => {
    const fixture = createFixture()
    expect(fixture.repository.getPdfLayout()).toEqual(DEFAULT_LAYOUT)

    const saved = { bodyFontSize: 16, marginX: 40, marginY: 40 }
    expect(fixture.repository.savePdfLayout(saved)).toEqual(saved)
    expect(JSON.parse(readStoredRaw(fixture.library) ?? 'null')).toEqual(saved)
    expect(fixture.repository.getPdfLayout()).toEqual(saved)

    const fresh = new ExportRecordRepository(fixture.library)
    expect(fresh.getPdfLayout()).toEqual(saved)

    const next = { bodyFontSize: 10, marginX: 100, marginY: 120 }
    expect(fresh.savePdfLayout(next)).toEqual(next)
    expect(fresh.getPdfLayout()).toEqual(next)
  })

  it('rejects invalid layout values without overwriting the stored layout', () => {
    const fixture = createFixture()
    const stored = { bodyFontSize: 14, marginX: 50, marginY: 60 }
    fixture.repository.savePdfLayout(stored)

    const invalidLayouts: unknown[] = [
      { bodyFontSize: 9, marginX: 64, marginY: 72 },
      { bodyFontSize: 19, marginX: 64, marginY: 72 },
      { bodyFontSize: 12.5, marginX: 64, marginY: 72 },
      { bodyFontSize: Number.NaN, marginX: 64, marginY: 72 },
      { bodyFontSize: 12, marginX: 39, marginY: 72 },
      { bodyFontSize: 12, marginX: 101, marginY: 72 },
      { bodyFontSize: 12, marginX: 64, marginY: 39 },
      { bodyFontSize: 12, marginX: 64, marginY: 121 },
      { bodyFontSize: '12', marginX: 64, marginY: 72 },
      { bodyFontSize: 12, marginX: 64 },
      null
    ]
    for (const layout of invalidLayouts) {
      const error = captureError(() =>
        fixture.repository.savePdfLayout(layout as never)
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('PDF 版式参数无效')
    }
    expect(fixture.repository.getPdfLayout()).toEqual(stored)
  })

  it('falls back to the default layout when the stored value is malformed or out of range', () => {
    const fixture = createFixture()
    for (const raw of [
      'not json',
      '[]',
      'null',
      '{}',
      '{"bodyFontSize":9,"marginX":64,"marginY":72}',
      '{"bodyFontSize":12,"marginX":64,"marginY":121}',
      '{"bodyFontSize":12.5,"marginX":64,"marginY":72}',
      '{"bodyFontSize":"12","marginX":64,"marginY":72}',
      '{"bodyFontSize":12,"marginX":64}'
    ]) {
      writeStoredRaw(fixture.library, raw)
      expect(fixture.repository.getPdfLayout()).toEqual(DEFAULT_LAYOUT)
    }

    writeStoredRaw(fixture.library, JSON.stringify({ bodyFontSize: 15, marginX: 50, marginY: 80 }))
    expect(fixture.repository.getPdfLayout()).toEqual({
      bodyFontSize: 15,
      marginX: 50,
      marginY: 80
    })
  })
})
