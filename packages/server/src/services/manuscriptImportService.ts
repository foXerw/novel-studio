import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import {
  AppError,
  type BlueprintDraft,
  type ImportManuscriptInput,
  type ManuscriptPreviewView,
  type ProjectCreateInput,
  type ProjectSummary
} from '@novel-studio/core'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { PROJECT_DB_FILE } from '../projects/workspace'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { convertDocxToManuscriptText } from './docxManuscript'
import {
  combineManuscriptFiles,
  type ParsedManuscriptChapter,
  type ParseManuscriptFile
} from './manuscriptParser'

const SUPPORTED_EXTENSIONS: readonly string[] = ['.md', '.markdown', '.txt', '.docx']
const SUMMARY_MAX_CHARACTERS = 200
const MAX_TITLE_LENGTH = 100
const MAX_GENRE_LENGTH = 50
const MAX_SOURCE_PATH_LENGTH = 4096
const INVALID_UTF8_MESSAGE = '手稿文件不是有效的 UTF-8 编码'

/** Structural registry face used by manuscript import so tests can fake it. */
export interface ManuscriptImportRegistry {
  create(input: ProjectCreateInput): ProjectSummary
  syncProjectSummary(projectId: string): ProjectSummary
  discardNewProject(projectId: string): void
}

export interface ManuscriptImportServiceDeps {
  registry: ManuscriptImportRegistry
}

interface ParsedManuscriptSource {
  preview: ManuscriptPreviewView
  chapters: ParsedManuscriptChapter[]
}

/** Decodes a manuscript buffer strictly as UTF-8; invalid bytes are rejected. */
function decodeUtf8Manuscript(buffer: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    throw new AppError('INVALID_INPUT', INVALID_UTF8_MESSAGE)
  }
}

/** Maps a file name's lowercase extension to the parser kind, or null if unsupported. */
function manuscriptKindFor(fileName: string): ParseManuscriptFile['kind'] | null {
  const extension = extname(fileName).toLowerCase()
  if (!SUPPORTED_EXTENSIONS.includes(extension)) {
    return null
  }
  if (extension === '.docx') {
    return 'docx'
  }
  return extension === '.txt' ? 'text' : 'markdown'
}

/** Reads one manuscript file: DOCX is converted to text; Markdown/text must be UTF-8. */
function readManuscriptContent(filePath: string, kind: ParseManuscriptFile['kind']): string {
  const buffer = readFileSync(filePath)
  return kind === 'docx' ? convertDocxToManuscriptText(buffer) : decodeUtf8Manuscript(buffer)
}

const fileCollator = new Intl.Collator('zh-CN', { numeric: true })

/** Deterministic file ordering: zh-CN collation with a code-unit tie-break. */
function compareFileNames(left: string, right: string): number {
  const collated = fileCollator.compare(left, right)
  if (collated !== 0) {
    return collated
  }
  if (left < right) {
    return -1
  }
  return left > right ? 1 : 0
}

/**
 * Collapses whitespace and truncates a chapter body to a deterministic active
 * summary, falling back to the chapter title if the body has no visible text.
 */
function buildImportSummary(content: string, fallbackTitle: string): string {
  const normalized = content.replace(/\s+/g, ' ').trim()
  const summary = Array.from(normalized).slice(0, SUMMARY_MAX_CHARACTERS).join('')
  if (summary.length > 0) {
    return summary
  }
  const fallback = Array.from(fallbackTitle.trim()).slice(0, SUMMARY_MAX_CHARACTERS).join('')
  return fallback.length > 0 ? fallback : '导入章节'
}

/**
 * Builds the minimal approved-ready blueprint for an imported manuscript: one
 * plan volume holding one chapter per parsed chapter, plus a single `must`
 * anchor spanning the whole book. No entities or Bible entries are invented.
 */
function buildImportDraft(
  title: string,
  genre: string | null,
  chapterTitles: readonly string[]
): BlueprintDraft {
  return {
    premise: `导入的手稿《${title}》`,
    storyContract: {
      genre: genre ?? '',
      tone: '',
      themes: [],
      audience: '',
      endingDirection: ''
    },
    entities: [],
    bibleEntries: [],
    anchors: [
      {
        title: '导入手稿',
        description: '手稿已作为定稿章节导入',
        type: 'event',
        hardness: 'must',
        targetChapterStart: 1,
        targetChapterEnd: chapterTitles.length
      }
    ],
    plan: [
      {
        key: 'import-volume-1',
        level: 'volume',
        title: '正文',
        summary: '导入的手稿正文',
        beats: [],
        children: chapterTitles.map((chapterTitle, index) => ({
          key: `import-chapter-${index + 1}`,
          level: 'chapter',
          title: chapterTitle,
          summary: '',
          beats: [],
          children: []
        }))
      }
    ]
  }
}

function parseSourcePreview(
  sourceName: string,
  files: readonly ParseManuscriptFile[],
  sourceKind: ManuscriptPreviewView['sourceKind']
): ParsedManuscriptSource {
  const combined = combineManuscriptFiles(sourceName, files)
  if (combined.chapters.length === 0) {
    throw new AppError('INVALID_INPUT', '手稿内容为空')
  }
  return {
    preview: {
      ...(sourceKind === 'folder'
        ? { previewId: createHash('sha256').update(JSON.stringify(combined.chapters)).digest('hex') }
        : {}),
      suggestedTitle: combined.suggestedTitle,
      chapters: combined.chapters.map(({ title, wordCount }) => ({ title, wordCount })),
      totalWords: combined.totalWords,
      sourceKind
    },
    chapters: combined.chapters
  }
}

/**
 * Imports a Markdown/text/DOCX manuscript file or a flat folder of such files
 * into a new project: validates and parses the source, creates the project, builds
 * and approves the minimal blueprint, materializes planned chapters, and
 * stores every parsed chapter as canon with a deterministic active summary.
 * No AI calls or consistency ledger rows are produced.
 */
export class ManuscriptImportService {
  private readonly registry: ManuscriptImportRegistry

  constructor(deps: ManuscriptImportServiceDeps) {
    this.registry = deps.registry
  }

  /** Validates a manuscript source and returns its parsed chapter preview. */
  previewManuscript(sourcePath: string): ManuscriptPreviewView {
    return this.readParsedManuscript(sourcePath).preview
  }

  /**
   * Imports a manuscript as a new project. Preview/parse failures throw before
   * any project is created; any failure after creation closes the database and
   * discards the new project before rethrowing the original error.
   */
  importManuscript(input: ImportManuscriptInput): ProjectSummary {
    const trimmedTitle = input.title?.trim()
    if (
      trimmedTitle !== undefined &&
      trimmedTitle.length > MAX_TITLE_LENGTH
    ) {
      throw new AppError('INVALID_INPUT', '项目标题不能超过 100 字')
    }
    const trimmedGenre = input.genre?.trim() ?? ''
    if (trimmedGenre.length > MAX_GENRE_LENGTH) {
      throw new AppError('INVALID_INPUT', '类型不能超过 50 字')
    }

    const parsed = this.readParsedManuscript(input.path)
    if (input.previewId !== undefined && input.previewId !== parsed.preview.previewId) {
      throw new AppError('INVALID_INPUT', '手稿已变化，请重新解析后确认顺序')
    }
    if (input.order !== undefined) {
      const { order } = input
      const original = parsed.chapters
      if (!input.previewId || order.length !== original.length || new Set(order).size !== order.length ||
          order.some(i => !Number.isInteger(i) || i < 0 || i >= original.length)) {
        throw new AppError('INVALID_INPUT', '章节顺序无效，请重新解析手稿')
      }
      parsed.chapters = order.map(i => original[i]!)
    }
    const title = trimmedTitle || parsed.preview.suggestedTitle
    if (title.trim().length === 0) {
      throw new AppError('INVALID_INPUT', '项目标题不能为空')
    }
    if (title.length > MAX_TITLE_LENGTH) {
      throw new AppError('INVALID_INPUT', '项目标题不能超过 100 字')
    }
    const genre = trimmedGenre.length > 0 ? trimmedGenre : null

    const summary = this.registry.create({
      title,
      genre: genre ?? undefined,
      permissionMode: 'director',
      reviewPreset: 'standard'
    })

    let db: SqliteDatabase | null = null
    try {
      db = openSqlite(join(summary.folderPath, PROJECT_DB_FILE))
      const blueprints = new BlueprintRepository(db)
      const chapters = new ChapterRepository(db)

      blueprints.saveDraft(
        buildImportDraft(
          title,
          genre,
          parsed.chapters.map((chapter) => chapter.title)
        )
      )
      const view = blueprints.get()
      if (view === null) {
        throw new AppError('INTERNAL', '蓝图数据不存在')
      }
      const mustAnchor = view.anchors.find((anchor) => anchor.hardness === 'must')
      if (mustAnchor === undefined) {
        throw new AppError('INTERNAL', '缺少必选锚点')
      }
      blueprints.approveAnchor(mustAnchor.id)
      blueprints.approve()

      chapters.materializeFromPlan()
      const materialized = chapters.list()
      if (materialized.length !== parsed.chapters.length) {
        throw new AppError('INTERNAL', '章节导入数量不匹配')
      }

      chapters.importCanonChapters(
        materialized.map((chapter, index) => {
          const parsedChapter = parsed.chapters[index]!
          return {
            chapterId: chapter.id,
            content: parsedChapter.content,
            summary: buildImportSummary(parsedChapter.content, parsedChapter.title)
          }
        })
      )

      db.close()
      db = null
      // The manuscript is committed. A failed cache update must never delete it.
      try {
        return this.registry.syncProjectSummary(summary.id)
      } catch {
        return {
          ...summary, wordCount: parsed.preview.totalWords, chapterCount: parsed.chapters.length,
          canonWordCount: parsed.preview.totalWords, canonChapterCount: parsed.chapters.length
        }
      }
    } catch (error) {
      if (db !== null) {
        try {
          db.close()
        } catch {
          // Preserve the original failure.
        }
      }
      try {
        this.registry.discardNewProject(summary.id)
      } catch {
        // Best-effort cleanup; preserve the original failure.
      }
      throw error
    }
  }

  private readParsedManuscript(sourcePath: string): ParsedManuscriptSource {
    const trimmedPath = sourcePath.trim()
    if (trimmedPath.length === 0) {
      throw new AppError('INVALID_INPUT', '请选择手稿文件或文件夹')
    }
    if (trimmedPath.length > MAX_SOURCE_PATH_LENGTH) {
      throw new AppError('INVALID_INPUT', '路径不能超过 4096 个字符')
    }
    if (!existsSync(trimmedPath)) {
      throw new AppError('NOT_FOUND', '手稿路径不存在')
    }

    const stats = statSync(trimmedPath)
    if (stats.isDirectory()) {
      return this.readFolder(trimmedPath)
    }
    if (!stats.isFile()) {
      throw new AppError('INVALID_INPUT', '只支持 Markdown、纯文本或 DOCX 手稿')
    }
    return this.readFile(trimmedPath)
  }

  private readFile(filePath: string): ParsedManuscriptSource {
    const kind = manuscriptKindFor(filePath)
    if (kind === null) {
      throw new AppError('INVALID_INPUT', '只支持 Markdown、纯文本或 DOCX 手稿')
    }
    const fileName = basename(filePath)
    const content = readManuscriptContent(filePath, kind)
    return parseSourcePreview(fileName, [{ fileName, content, kind }], 'file')
  }

  private readFolder(directoryPath: string): ParsedManuscriptSource {
    const files: ParseManuscriptFile[] = readdirSync(directoryPath, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => ({ fileName: entry.name, kind: manuscriptKindFor(entry.name) }))
      .filter(
        (entry): entry is { fileName: string; kind: ParseManuscriptFile['kind'] } =>
          entry.kind !== null
      )
      .sort((left, right) => compareFileNames(left.fileName, right.fileName))
      .map(({ fileName, kind }) => ({
        fileName,
        content: readManuscriptContent(join(directoryPath, fileName), kind),
        kind
      }))

    if (files.length === 0) {
      throw new AppError('INVALID_INPUT', '只支持 Markdown、纯文本或 DOCX 手稿')
    }
    return parseSourcePreview(basename(directoryPath), files, 'folder')
  }
}
