import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type ExportFormat,
  type ExportResultView
} from '@novel-studio/core'
import type { ExportRecordRepository } from '../repositories/exportRecordRepository'
import type {
  ExportRepository,
  ExportSnapshotData
} from '../repositories/exportRepository'
import type { ImpactRepository } from '../repositories/impactRepository'

/** Dependencies for `ExportService`. */
export interface ExportServiceDeps {
  projectId: string
  projectFolder: string
  exports: ExportRecordRepository
  repository: ExportRepository
  impact: ImpactRepository
}

interface ExportFile {
  relativePath: string
  content: string
}

const UNSUPPORTED_FORMAT_MESSAGE = '只支持导出 Markdown 或 JSON 快照'
const BLOCKER_GATE_MESSAGE = '存在未解决的高严重度一致性影响项，暂不能导出'
const NO_CANON_CHAPTERS_MESSAGE = '没有可导出的已定稿章节'
const EXPORT_FAILED_MESSAGE = '导出失败，请稍后重试'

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
    await writeFile(target, content, 'utf8')
  }
}

/**
 * M6 canon export snapshot service. Validates the format and consistency gate,
 * writes a self-contained Markdown or JSON snapshot inside
 * `<projectFolder>/exports/<exportId>`, and records every attempt in the
 * library export ledger.
 */
export class ExportService {
  private readonly projectId: string
  private readonly projectFolder: string
  private readonly records: ExportRecordRepository
  private readonly repository: ExportRepository
  private readonly impact: ImpactRepository

  constructor(deps: ExportServiceDeps) {
    this.projectId = deps.projectId
    this.projectFolder = deps.projectFolder
    this.records = deps.exports
    this.repository = deps.repository
    this.impact = deps.impact
  }

  /** Writes a canon snapshot in the requested format and records the result. */
  async exportSnapshot(input: { format: ExportFormat }): Promise<ExportResultView> {
    const { format } = input
    if (format !== 'markdown' && format !== 'json') {
      throw new AppError('INVALID_INPUT', UNSUPPORTED_FORMAT_MESSAGE)
    }

    const overview = this.impact.getOverview()
    if (
      overview.impactItems.some(
        (item) => item.status === 'pending' && item.severity === 'blocker'
      )
    ) {
      throw new AppError('INVALID_INPUT', BLOCKER_GATE_MESSAGE)
    }

    const snapshot = this.repository.collectSnapshot()
    if (snapshot.chapters.length === 0) {
      throw new AppError('INVALID_INPUT', NO_CANON_CHAPTERS_MESSAGE)
    }

    const exportId = newId()
    const dir = join(this.projectFolder, 'exports', exportId)
    const exportedAt = nowIso()

    try {
      const files =
        format === 'markdown'
          ? buildMarkdownFiles(snapshot, this.projectId, exportedAt)
          : buildJsonFiles(snapshot, this.projectId, exportedAt)
      await writeExportFiles(dir, files)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
      try {
        this.records.record({
          projectId: this.projectId,
          format,
          path: dir,
          status: 'error',
          error: message
        })
      } catch {
        // Preserve the typed export failure if recording the error also fails.
      }
      throw new AppError('INTERNAL', EXPORT_FAILED_MESSAGE)
    }

    const row = this.records.record({
      projectId: this.projectId,
      format,
      path: dir,
      status: 'done',
      error: null
    })
    return {
      id: row.id,
      format: row.format,
      path: row.path,
      status: 'done',
      createdAt: row.createdAt
    }
  }
}
