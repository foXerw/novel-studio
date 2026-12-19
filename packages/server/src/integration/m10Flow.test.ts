import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  AppError,
  IpcChannels,
  newId,
  nowIso,
  type ExportFormat
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { BudgetService } from '../ai/budget'
import { PricingService } from '../ai/pricing'
import { AiSettingsService } from '../ai/settings'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { createIpcHandlers, type IpcHandlers } from '../ipc/handlers'
import { ProjectRegistry } from '../projects/registry'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ExportRecordRepository } from '../repositories/exportRecordRepository'
import { ExportRepository } from '../repositories/exportRepository'
import { ImpactRepository } from '../repositories/impactRepository'
import { MemorySecretStore } from '../secrets/memorySecretStore'
import { ExportService } from '../services/exportService'
import { ImpactService } from '../services/impactService'
import { ManuscriptImportService } from '../services/manuscriptImportService'
import { PDF_FONT_NOT_FOUND_MESSAGE } from '../services/pdfFont'
import {
  buildTestTrueTypeFont,
  decodePdfTextForTest,
  readPdfStreamForTest
} from '../services/pdfTestUtils'
import { parseTrueTypeFont, type TrueTypeFont } from '../services/truetypeFont'

const TEST_PDF_FONT: TrueTypeFont = parseTrueTypeFont(buildTestTrueTypeFont())
const BLOCKER_GATE_MESSAGE = '存在未解决的高严重度一致性影响项，暂不能导出'
const UNSUPPORTED_FORMAT_MESSAGE = '只支持导出 Markdown、JSON、DOCX、ePub 或 PDF 快照'
const EXPORT_FAILED_MESSAGE = '导出失败，请稍后重试'

const CH1_P1 = '雨落在无光之城的城墙上。'
const CH1_P2 = '少年听见影子低语，雨声像一封没有署名的长信。'
const CH1_ASCII = 'A long English sentence with supercalifragilistic words wraps cleanly.'
const CH1_CONTENT = `${CH1_P1}\n\n${CH1_P2}\n\n${CH1_ASCII}`
const CH2_CONTENT = '少年推开城门，走进无光之城。'
const DRAFT_MARKER = '草稿内容不应进入出版导出：DRAFT_MARKER_林昼尚未归来。'
const MANUSCRIPT_TEXT = `# 雨夜\n\n${CH1_P1}\n\n${CH1_P2}\n\n${CH1_ASCII}\n\n# 归途\n\n${CH2_CONTENT}\n`

function normalize(text: string): string {
  return text.replace(/\s+/g, '')
}

interface BaseEnvironment {
  root: string
  workspaceDir: string
  library: SqliteDatabase
  registry: ProjectRegistry
  importer: ManuscriptImportService
  dispose(): void
}

function createEnvironment(): BaseEnvironment {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m10-'))
  const workspaceDir = join(root, 'workspace')
  const library = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(library)
  const registry = new ProjectRegistry({
    library,
    workspaceDir,
    now: () => '2026-12-18T00:00:00.000Z'
  })
  const importer = new ManuscriptImportService({ registry })
  return {
    root,
    workspaceDir,
    library,
    registry,
    importer,
    dispose(): void {
      try {
        registry.close()
      } finally {
        library.close()
      }
    }
  }
}

function disposeEnvironment(env: BaseEnvironment): void {
  try {
    env.dispose()
  } catch {
    // Preserve the test failure.
  }
  try {
    rmSync(env.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Best-effort temp cleanup on Windows.
  }
}

function writeManuscript(root: string): string {
  const path = join(root, '星海.md')
  writeFileSync(path, MANUSCRIPT_TEXT, 'utf8')
  return path
}

async function captureRejection(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof AppError) {
      return error
    }
    throw error
  }
  throw new Error('expected an AppError')
}

function seedPendingBlocker(db: SqliteDatabase, targetChapterId: string): string {
  const changeSetId = newId()
  const impactItemId = newId()
  const now = nowIso()
  db.prepare<[string, string, string, string]>(
    `INSERT INTO change_sets (
       id, scope, target_id, base_revision_id, new_revision_id, status,
       summary, created_at, applied_at
     ) VALUES (?, 'chapter', ?, NULL, NULL, 'ready', ?, ?, NULL)`
  ).run(changeSetId, targetChapterId, '测试：下游章节需要修复', now)
  db.prepare<[string, string, string, string, string, string, string]>(
    `INSERT INTO impact_items (
       id, change_set_id, target_type, target_id, severity, reason,
       suggested_fix, auto_fixable, status, created_at, updated_at,
       resolution_reason, resolved_at
     ) VALUES (?, ?, 'chapter', ?, 'blocker', ?, ?, 0, 'pending', ?, ?, NULL, NULL)`
  ).run(
    impactItemId,
    changeSetId,
    targetChapterId,
    '测试：存在未解决的阻断影响项',
    '修复下游章节后重试',
    now,
    now
  )
  return impactItemId
}

describe('M10 PDF export flow', () => {
  it('exports a canon-only PDF with embedded font, honors blockers, and records ledger failures', async () => {
    const env = createEnvironment()
    try {
      const manuscriptPath = writeManuscript(env.root)
      const project = env.importer.importManuscript({ path: manuscriptPath, genre: '奇幻' })
      env.registry.open(project.id)
      const active = env.registry.getActive()
      if (active === null) throw new Error('expected active project')
      const db = active.db
      const chapters = new ChapterRepository(db)
      const chapterList = chapters.list()
      expect(chapterList).toHaveLength(2)
      const ch1 = chapterList[0]!
      const ch2 = chapterList[1]!
      expect(ch1).toMatchObject({ title: '雨夜', status: 'canon' })
      expect(ch2).toMatchObject({ title: '归途', status: 'canon' })

      const drafted = chapters.startRevision(ch2.id)
      chapters.updateDraft(ch2.id, drafted.revision!.id, DRAFT_MARKER)

      const impact = new ImpactRepository(db)
      const impactService = new ImpactService({ chapters, impact })
      const exportRecords = new ExportRecordRepository(env.library)
      const exportsDir = join(project.folderPath, 'exports')
      const exportService = new ExportService({
        projectId: project.id,
        projectFolder: project.folderPath,
        exports: exportRecords,
        repository: new ExportRepository(db),
        impact,
        loadPdfFont: () => TEST_PDF_FONT
      })
      expect(readdirSync(exportsDir)).toEqual([])

      const blockerId = seedPendingBlocker(db, ch1.id)
      const gateError = await captureRejection(
        exportService.exportSnapshot({ format: 'pdf' })
      )
      expect(gateError).toBeInstanceOf(AppError)
      expect(gateError.code).toBe('INVALID_INPUT')
      expect(gateError.message).toBe(BLOCKER_GATE_MESSAGE)
      const gatedRows = exportRecords.list(project.id)
      expect(gatedRows).toHaveLength(1)
      expect(gatedRows[0]).toMatchObject({
        format: 'pdf',
        status: 'error',
        error: BLOCKER_GATE_MESSAGE
      })
      expect(existsSync(gatedRows[0]!.path)).toBe(false)
      expect(readdirSync(exportsDir)).toEqual([])

      const resolved = impactService.resolveImpact(blockerId, 'dismiss', '测试驳回')
      expect(resolved.impactItems.find((item) => item.id === blockerId)).toMatchObject({
        status: 'dismissed',
        resolutionReason: '测试驳回'
      })

      const pdf = await exportService.exportSnapshot({ format: 'pdf' })
      expect(pdf).toMatchObject({ format: 'pdf', status: 'done' })
      expect(dirname(pdf.path)).toBe(exportsDir)
      const pdfFiles = readdirSync(pdf.path).sort()
      expect(pdfFiles).toEqual(['manifest.json', '星海.pdf'])

      const manifestRaw = readFileSync(join(pdf.path, 'manifest.json'), 'utf8')
      const manifest = JSON.parse(manifestRaw) as {
        schemaVersion: number
        projectId: string
        title: string
        format: string
        exportedAt: string
        files: string[]
      }
      expect(Number.isNaN(Date.parse(manifest.exportedAt))).toBe(false)
      const expectedManifest = {
        schemaVersion: 1,
        projectId: project.id,
        title: '星海',
        format: 'pdf',
        exportedAt: manifest.exportedAt,
        files: ['manifest.json', '星海.pdf'],
        pdfLayout: { paper: 'A4', orientation: 'portrait', bodyFontSize: 12, marginX: 64, marginY: 72 }
      }
      expect(manifest).toEqual(expectedManifest)
      expect(manifestRaw).toBe(`${JSON.stringify(expectedManifest, null, 2)}\n`)

      const pdfBook = readFileSync(join(pdf.path, '星海.pdf'))
      expect(pdfBook.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')
      expect(readPdfStreamForTest(pdfBook, 6).equals(TEST_PDF_FONT.data)).toBe(true)
      const decoded = decodePdfTextForTest(pdfBook)
      const normalized = normalize(decoded)
      expect(normalized).toContain('星海')
      expect(normalized).toContain('第1章雨夜')
      expect(normalized).toContain(normalize(CH1_CONTENT))
      expect(normalized).not.toContain('归途')
      expect(normalized).not.toContain('第2章')
      expect(normalized).not.toContain(normalize(CH2_CONTENT))
      expect(normalized).not.toContain('DRAFT_MARKER')
      expect(normalized).not.toContain(normalize(DRAFT_MARKER))

      const otherDirs: string[] = []
      for (const format of ['markdown', 'json', 'docx', 'epub'] as const) {
        const result = await exportService.exportSnapshot({ format })
        expect(result).toMatchObject({ format, status: 'done' })
        otherDirs.push(basename(result.path))
      }
      const rowsAfterAll = exportRecords.list(project.id)
      expect(rowsAfterAll).toHaveLength(6)
      expect(rowsAfterAll.filter((row) => row.status === 'done')).toHaveLength(5)
      expect(rowsAfterAll.filter((row) => row.status === 'error')).toHaveLength(1)
      expect(
        rowsAfterAll
          .filter((row) => row.status === 'done')
          .map((row) => row.format)
          .sort()
      ).toEqual(['docx', 'epub', 'json', 'markdown', 'pdf'])
      expect(readdirSync(exportsDir).sort()).toEqual(
        [basename(pdf.path), ...otherDirs].sort()
      )

      // Unknown format is rejected before the ledger starts and creates nothing.
      const unknownError = await captureRejection(
        exportService.exportSnapshot({ format: 'txt' as ExportFormat })
      )
      expect(unknownError.code).toBe('INVALID_INPUT')
      expect(unknownError.message).toBe(UNSUPPORTED_FORMAT_MESSAGE)
      expect(exportRecords.list(project.id)).toHaveLength(6)

      // Missing font records the discovery message and removes failed output.
      const noFontService = new ExportService({
        projectId: project.id,
        projectFolder: project.folderPath,
        exports: exportRecords,
        repository: new ExportRepository(db),
        impact,
        loadPdfFont: () => {
          throw new AppError('INVALID_INPUT', PDF_FONT_NOT_FOUND_MESSAGE)
        }
      })
      const fontError = await captureRejection(
        noFontService.exportSnapshot({ format: 'pdf' })
      )
      expect(fontError).toBeInstanceOf(AppError)
      expect(fontError.code).toBe('INTERNAL')
      expect(fontError.message).toBe(EXPORT_FAILED_MESSAGE)
      const rowsAfterFontFailure = exportRecords.list(project.id)
      expect(rowsAfterFontFailure).toHaveLength(7)
      const fontErrorRow = rowsAfterFontFailure.find(
        (row) => row.error === PDF_FONT_NOT_FOUND_MESSAGE
      )
      expect(fontErrorRow).toMatchObject({ format: 'pdf', status: 'error' })
      expect(existsSync(fontErrorRow!.path)).toBe(false)
      expect(readdirSync(exportsDir)).toHaveLength(5)
    } finally {
      disposeEnvironment(env)
    }
  })

  it('serves PDF exports and gate errors end-to-end through IPC handlers', async () => {
    const env = createEnvironment()
    try {
      const manuscriptPath = writeManuscript(env.root)
      const project = env.importer.importManuscript({ path: manuscriptPath, genre: '奇幻' })
      const buildHandlers = (loadPdfFont: () => TrueTypeFont): IpcHandlers =>
        createIpcHandlers({
          appInfo: { version: '0.1.0', platform: 'win32', workspaceDir: env.workspaceDir },
          registry: env.registry,
          aiSettings: new AiSettingsService({
            library: env.library,
            secretStore: new MemorySecretStore()
          }),
          usage: new UsageRepository(env.library),
          pricing: new PricingService(env.library),
          budget: new BudgetService(env.library),
          exportRecords: new ExportRecordRepository(env.library),
          pickPath: async () => null,
          loadPdfFont
        })
      const handlers = buildHandlers(() => TEST_PDF_FONT)

      expect(await handlers[IpcChannels.projectsOpen]({ projectId: project.id })).toMatchObject({
        ok: true
      })
      const chaptersResult = await handlers[IpcChannels.chaptersList](undefined)
      expect(chaptersResult.ok).toBe(true)
      if (!chaptersResult.ok) throw new Error('expected chapter list')
      const chapterId = (chaptersResult.data as Array<{ id: string }>)[0]!.id

      const pdfResult = await handlers[IpcChannels.exportsSnapshot]({ format: 'pdf' })
      expect(pdfResult.ok).toBe(true)
      if (!pdfResult.ok) throw new Error('expected pdf export to succeed')
      const pdfView = pdfResult.data as {
        id: string
        format: string
        status: string
        path: string
        createdAt: string
      }
      expect(pdfView).toMatchObject({ format: 'pdf', status: 'done' })
      expect(existsSync(join(pdfView.path, 'manifest.json'))).toBe(true)
      expect(existsSync(join(pdfView.path, '星海.pdf'))).toBe(true)
      const book = readFileSync(join(pdfView.path, '星海.pdf'))
      const decoded = normalize(decodePdfTextForTest(book))
      expect(decoded).toContain('第1章雨夜')
      expect(decoded).toContain(normalize(CH1_CONTENT))
      expect(decoded).toContain('第2章归途')
      expect(decoded).toContain(normalize(CH2_CONTENT))

      const db = env.registry.getActive()?.db
      if (db === undefined) throw new Error('expected active db')
      seedPendingBlocker(db, chapterId)
      expect(await handlers[IpcChannels.exportsSnapshot]({ format: 'pdf' })).toEqual({
        ok: false,
        error: { code: 'INVALID_INPUT', message: BLOCKER_GATE_MESSAGE }
      })
      expect(await handlers[IpcChannels.exportsSnapshot]({ format: 'markdown' })).toEqual({
        ok: false,
        error: { code: 'INVALID_INPUT', message: BLOCKER_GATE_MESSAGE }
      })
      expect(await handlers[IpcChannels.exportsSnapshot]({ format: 'txt' })).toEqual({
        ok: false,
        error: { code: 'INVALID_INPUT', message: '输入参数无效' }
      })

      const records = new ExportRecordRepository(env.library)
      const rows = records.list(project.id)
      expect(rows).toHaveLength(3)
      expect(rows.filter((row) => row.status === 'done')).toEqual([
        expect.objectContaining({
          id: pdfView.id,
          format: 'pdf',
          path: pdfView.path,
          error: null
        })
      ])
      expect(
        rows
          .filter((row) => row.status === 'error')
          .map((row) => row.format)
          .sort()
      ).toEqual(['markdown', 'pdf'])

      db.prepare<[]>("UPDATE impact_items SET status = 'dismissed' WHERE status = 'pending'").run()
      const noFontHandlers = buildHandlers(() => {
        throw new AppError('INVALID_INPUT', PDF_FONT_NOT_FOUND_MESSAGE)
      })
      expect(await noFontHandlers[IpcChannels.exportsSnapshot]({ format: 'pdf' })).toEqual({
        ok: false,
        error: { code: 'INTERNAL', message: EXPORT_FAILED_MESSAGE }
      })
      const afterNoFont = records.list(project.id)
      expect(afterNoFont).toHaveLength(4)
      expect(
        afterNoFont.find((row) => row.error === PDF_FONT_NOT_FOUND_MESSAGE)
      ).toMatchObject({ format: 'pdf', status: 'error' })
    } finally {
      disposeEnvironment(env)
    }
  })
})
