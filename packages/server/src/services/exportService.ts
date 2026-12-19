import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type ExportFormat,
  type ExportRecordView,
  type ExportResultView,
  type ExportSnapshotInput,
  type PdfLayoutOptions
} from '@novel-studio/core'
import type { ExportRecordRepository } from '../repositories/exportRecordRepository'
import type {
  ExportRepository,
  ExportSnapshotData
} from '../repositories/exportRepository'
import type { ImpactRepository } from '../repositories/impactRepository'
import { discoverPdfFont } from './pdfFont'
import { DEFAULT_PDF_LAYOUT, buildPdfBuffer } from './pdfExport'
import {
  buildDocxBuffer,
  buildEpubBuffer,
  safeBookFileName
} from './publishingExport'
import type { TrueTypeFont } from './truetypeFont'

/** Dependencies for `ExportService`. */
export interface ExportServiceDeps {
  projectId: string
  projectFolder: string
  exports: ExportRecordRepository
  repository: ExportRepository
  impact: ImpactRepository
  /** Injectable PDF font loader (defaults to system TrueType font discovery). */
  loadPdfFont?: () => TrueTypeFont
}

interface ExportFile {
  relativePath: string
  content: string | Buffer
}

const UNSUPPORTED_FORMAT_MESSAGE = '只支持导出 Markdown、JSON、DOCX、ePub 或 PDF 快照'
const SUPPORTED_FORMATS: ReadonlySet<ExportFormat> = new Set([
  'markdown',
  'json',
  'docx',
  'epub',
  'pdf'
])
const BLOCKER_GATE_MESSAGE = '存在未解决的高严重度一致性影响项，暂不能导出'
const NO_CANON_CHAPTERS_MESSAGE = '没有可导出的已定稿章节'
const EXPORT_FAILED_MESSAGE = '导出失败，请稍后重试'
const ERROR_ROW_FALLBACK_MESSAGE = '导出失败'
const PDF_LAYOUT_INVALID_MESSAGE = 'PDF 版式参数无效'
const PDF_LAYOUT_FORMAT_MESSAGE = 'PDF 版式仅适用于 PDF 导出'
const MAX_ERROR_MESSAGE_LENGTH = 1000

function isLayoutInteger(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

/** Validates PDF layout overrides before any ledger row or directory is created. */
function validatePdfLayout(format: ExportFormat, pdfLayout: PdfLayoutOptions | undefined): void {
  if (pdfLayout === undefined) {
    return
  }
  if (format !== 'pdf') {
    throw new AppError('INVALID_INPUT', PDF_LAYOUT_FORMAT_MESSAGE)
  }
  if (
    (pdfLayout.paper !== undefined && pdfLayout.paper !== 'A4' && pdfLayout.paper !== 'A5') ||
    (pdfLayout.orientation !== undefined &&
      pdfLayout.orientation !== 'portrait' &&
      pdfLayout.orientation !== 'landscape') ||
    !isLayoutInteger(pdfLayout.bodyFontSize, 10, 18) ||
    !isLayoutInteger(pdfLayout.marginX, 40, 100) ||
    !isLayoutInteger(pdfLayout.marginY, 40, 120)
  ) {
    throw new AppError('INVALID_INPUT', PDF_LAYOUT_INVALID_MESSAGE)
  }
}

/** Original failure text for the error ledger row, bounded and non-empty. */
function exportErrorMessage(error: unknown): string {
  let raw = ''
  if (error instanceof Error) {
    raw = error.message
  } else if (typeof error === 'string') {
    raw = error
  } else if (error !== null && error !== undefined) {
    raw = String(error)
  }
  const trimmed = raw.trim()
  return trimmed === ''
    ? ERROR_ROW_FALLBACK_MESSAGE
    : trimmed.slice(0, MAX_ERROR_MESSAGE_LENGTH)
}

function prettyJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`
}

const UNSAFE_FILENAME_CHARS = new Set([
  '\\',
  '/',
  ':',
  '*',
  '?',
  '"',
  '<',
  '>',
  '|'
])

/** Replaces path separators, Windows-reserved characters, and control chars. */
function replaceUnsafeFilenameChars(title: string): string {
  let result = ''
  for (const char of title) {
    const code = char.codePointAt(0) ?? 0
    result += code <= 0x1f || UNSAFE_FILENAME_CHARS.has(char) ? '_' : char
  }
  return result
}

/** Turns a chapter title into a cross-platform safe filename stem. */
function safeTitle(title: string, order: number): string {
  const cleaned = replaceUnsafeFilenameChars(title)
    .trim()
    .replace(/[. ]+$/, '')
  const base = cleaned === '' ? `chapter-${order}` : cleaned
  return base.slice(0, 60)
}

function buildMarkdownFiles(
  snapshot: ExportSnapshotData,
  projectId: string,
  exportedAt: string
): ExportFile[] {
  const chapters = snapshot.chapters.map((chapter) => {
    const fileName = `${String(chapter.order).padStart(3, '0')}-${safeTitle(
      chapter.title,
      chapter.order
    )}.md`
    return {
      order: chapter.order,
      title: chapter.title,
      file: `manuscript/${fileName}`,
      wordCount: chapter.wordCount,
      content: chapter.content
    }
  })
  const files = [...chapters.map((chapter) => chapter.file), 'manifest.json'].sort()
  const manifest = {
    schemaVersion: 1,
    projectId,
    title: snapshot.project.title,
    format: 'markdown',
    exportedAt,
    chapters: chapters.map((chapter) => ({
      order: chapter.order,
      title: chapter.title,
      file: chapter.file,
      wordCount: chapter.wordCount
    })),
    files
  }
  return [
    ...chapters.map((chapter) => ({
      relativePath: chapter.file,
      content: chapter.content
    })),
    { relativePath: 'manifest.json', content: prettyJson(manifest) }
  ]
}

function buildJsonFiles(
  snapshot: ExportSnapshotData,
  projectId: string,
  exportedAt: string
): ExportFile[] {
  const contentFiles: ExportFile[] = [
    {
      relativePath: 'bible.json',
      content: prettyJson({
        entities: snapshot.entities,
        bibleEntries: snapshot.bibleEntries,
        anchors: snapshot.anchors
      })
    },
    {
      relativePath: 'plan.json',
      content: prettyJson({
        volumes: snapshot.volumes,
        planItems: snapshot.planItems
      })
    },
    {
      relativePath: 'facts.jsonl',
      content: snapshot.facts.map((fact) => `${JSON.stringify(fact)}\n`).join('')
    },
    {
      relativePath: 'foreshadows.json',
      content: prettyJson({ foreshadows: snapshot.foreshadows })
    },
    {
      relativePath: 'summaries.json',
      content: prettyJson({ summaries: snapshot.summaries })
    }
  ]
  const files = [
    ...contentFiles.map((file) => file.relativePath),
    'manifest.json'
  ].sort()
  const manifest = {
    schemaVersion: 1,
    projectId,
    title: snapshot.project.title,
    format: 'json',
    exportedAt,
    files
  }
  return [
    ...contentFiles,
    { relativePath: 'manifest.json', content: prettyJson(manifest) }
  ]
}

function buildDocxFiles(
  snapshot: ExportSnapshotData,
  projectId: string,
  exportedAt: string
): ExportFile[] {
  const bookFile = safeBookFileName(snapshot.project.title, 'docx')
  const book = buildDocxBuffer({
    title: snapshot.project.title,
    chapters: snapshot.chapters.map((chapter) => ({
      order: chapter.order,
      title: chapter.title,
      content: chapter.content
    })),
    modifiedAt: new Date(exportedAt)
  })
  const files = [bookFile, 'manifest.json'].sort()
  const manifest = {
    schemaVersion: 1,
    projectId,
    title: snapshot.project.title,
    format: 'docx',
    exportedAt,
    files
  }
  return [
    { relativePath: bookFile, content: book },
    { relativePath: 'manifest.json', content: prettyJson(manifest) }
  ]
}

function buildEpubFiles(
  snapshot: ExportSnapshotData,
  projectId: string,
  exportedAt: string
): ExportFile[] {
  const bookFile = safeBookFileName(snapshot.project.title, 'epub')
  const book = buildEpubBuffer({
    projectId,
    title: snapshot.project.title,
    language: 'zh-CN',
    chapters: snapshot.chapters.map((chapter) => ({
      order: chapter.order,
      title: chapter.title,
      content: chapter.content
    })),
    modifiedAt: new Date(exportedAt)
  })
  const files = [bookFile, 'manifest.json'].sort()
  const manifest = {
    schemaVersion: 1,
    projectId,
    title: snapshot.project.title,
    format: 'epub',
    exportedAt,
    files
  }
  return [
    { relativePath: bookFile, content: book },
    { relativePath: 'manifest.json', content: prettyJson(manifest) }
  ]
}

function buildPdfFiles(
  snapshot: ExportSnapshotData,
  projectId: string,
  exportedAt: string,
  loadPdfFont: () => TrueTypeFont,
  pdfLayout: PdfLayoutOptions | undefined
): ExportFile[] {
  const bookFile = safeBookFileName(snapshot.project.title, 'pdf')
  const layout: Required<PdfLayoutOptions> = {
    paper: pdfLayout?.paper ?? DEFAULT_PDF_LAYOUT.paper,
    orientation: pdfLayout?.orientation ?? DEFAULT_PDF_LAYOUT.orientation,
    bodyFontSize: pdfLayout?.bodyFontSize ?? DEFAULT_PDF_LAYOUT.bodyFontSize,
    marginX: pdfLayout?.marginX ?? DEFAULT_PDF_LAYOUT.marginX,
    marginY: pdfLayout?.marginY ?? DEFAULT_PDF_LAYOUT.marginY
  }
  const font = loadPdfFont()
  const book = buildPdfBuffer({
    title: snapshot.project.title,
    chapters: snapshot.chapters.map((chapter) => ({
      order: chapter.order,
      title: chapter.title,
      content: chapter.content
    })),
    font,
    modifiedAt: new Date(exportedAt),
    layout
  })
  const files = [bookFile, 'manifest.json'].sort()
  const manifest = {
    schemaVersion: 1,
    projectId,
    title: snapshot.project.title,
    format: 'pdf',
    exportedAt,
    files,
    pdfLayout: {
      paper: layout.paper,
      orientation: layout.orientation,
      bodyFontSize: layout.bodyFontSize,
      marginX: layout.marginX,
      marginY: layout.marginY
    }
  }
  return [
    { relativePath: bookFile, content: book },
    { relativePath: 'manifest.json', content: prettyJson(manifest) }
  ]
}

function buildSnapshotFiles(
  format: ExportFormat,
  snapshot: ExportSnapshotData,
  projectId: string,
  exportedAt: string,
  loadPdfFont: () => TrueTypeFont,
  pdfLayout: PdfLayoutOptions | undefined
): ExportFile[] {
  switch (format) {
    case 'markdown':
      return buildMarkdownFiles(snapshot, projectId, exportedAt)
    case 'json':
      return buildJsonFiles(snapshot, projectId, exportedAt)
    case 'docx':
      return buildDocxFiles(snapshot, projectId, exportedAt)
    case 'epub':
      return buildEpubFiles(snapshot, projectId, exportedAt)
    case 'pdf':
      return buildPdfFiles(snapshot, projectId, exportedAt, loadPdfFont, pdfLayout)
    default:
      throw new AppError('INVALID_INPUT', UNSUPPORTED_FORMAT_MESSAGE)
  }
}

async function writeExportFiles(
  dir: string,
  files: readonly ExportFile[]
): Promise<void> {
  const targets = files.map((file) => ({
    target: join(dir, ...file.relativePath.split('/')),
    content: file.content
  }))
  await mkdir(dir, { recursive: true })
  const parents = [...new Set(targets.map(({ target }) => dirname(target)))]
  for (const parent of parents) {
    await mkdir(parent, { recursive: true })
  }
  for (const { target, content } of targets) {
    if (typeof content === 'string') {
      await writeFile(target, content, 'utf8')
    } else {
      await writeFile(target, content)
    }
  }
}

/**
 * M6 canon export snapshot service. Validates the format and consistency gate,
 * writes a self-contained Markdown, JSON, DOCX, or ePub snapshot inside
 * `<projectFolder>/exports/<exportId>`, and records every attempt in the
 * library export ledger.
 */
export class ExportService {
  private readonly projectId: string
  private readonly projectFolder: string
  private readonly records: ExportRecordRepository
  private readonly repository: ExportRepository
  private readonly impact: ImpactRepository
  private readonly loadPdfFont: () => TrueTypeFont

  constructor(deps: ExportServiceDeps) {
    this.projectId = deps.projectId
    this.projectFolder = deps.projectFolder
    this.records = deps.exports
    this.repository = deps.repository
    this.impact = deps.impact
    this.loadPdfFont = deps.loadPdfFont ?? discoverPdfFont
  }

  /**
   * Every attempt starts by inserting a `running` ledger row, then preflights
   * (format, blocker gate, snapshot collection, canon presence), writes a
   * self-contained snapshot, and transitions the row to `done` or `error`.
   * Preflight rejections keep their exact `INVALID_INPUT` message and create no
   * directory; any collection/write/ledger failure removes the directory,
   * best-effort records the original message, and throws a typed `INTERNAL`.
   * The returned `id`/`createdAt`/`format` come from the started ledger row;
   * `path` is the snapshot directory.
   */
  async exportSnapshot(input: ExportSnapshotInput): Promise<ExportResultView> {
    const { format, pdfLayout } = input
    if (!SUPPORTED_FORMATS.has(format)) {
      throw new AppError('INVALID_INPUT', UNSUPPORTED_FORMAT_MESSAGE)
    }
    validatePdfLayout(format, pdfLayout)
    const exportId = newId()
    const dir = join(this.projectFolder, 'exports', exportId)
    const exportedAt = nowIso()

    let started: ExportRecordView
    try {
      started = this.records.start({
        projectId: this.projectId,
        format,
        path: dir
      })
    } catch {
      throw new AppError('INTERNAL', EXPORT_FAILED_MESSAGE)
    }

    const finishWithError = (message: string): void => {
      try {
        this.records.finish(started.id, { status: 'error', error: message })
      } catch {
        // Preserve the export failure if error ledger bookkeeping also fails.
      }
    }

    const failInternal = async (error: unknown): Promise<never> => {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
      finishWithError(exportErrorMessage(error))
      throw new AppError('INTERNAL', EXPORT_FAILED_MESSAGE)
    }

    type PreflightResult = { snapshot: ExportSnapshotData } | { rejection: string }
    let preflight: PreflightResult
    try {
      const overview = this.impact.getOverview()
      if (
        overview.impactItems.some(
          (item) => item.status === 'pending' && item.severity === 'blocker'
        )
      ) {
        preflight = { rejection: BLOCKER_GATE_MESSAGE }
      } else {
        const collected = this.repository.collectSnapshot()
        preflight =
          collected.chapters.length === 0
            ? { rejection: NO_CANON_CHAPTERS_MESSAGE }
            : { snapshot: collected }
      }
    } catch (error) {
      return failInternal(error)
    }

    if ('rejection' in preflight) {
      finishWithError(preflight.rejection)
      throw new AppError('INVALID_INPUT', preflight.rejection)
    }
    const snapshot = preflight.snapshot

    try {
      const files = buildSnapshotFiles(
        format,
        snapshot,
        this.projectId,
        exportedAt,
        this.loadPdfFont,
        pdfLayout
      )
      await writeExportFiles(dir, files)
      this.records.finish(started.id, { status: 'done', error: null })
    } catch (error) {
      return failInternal(error)
    }

    return {
      id: started.id,
      format: started.format,
      path: dir,
      status: 'done',
      createdAt: started.createdAt
    }
  }
}
