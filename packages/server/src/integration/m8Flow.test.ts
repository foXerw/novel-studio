import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import {
  AppError,
  countCharacters,
  newId,
  nowIso,
  type AppErrorCode
} from '@novel-studio/core'
import { describe, expect, it, vi } from 'vitest'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { PROJECT_LOCK_FILE, acquireProjectLock } from '../projects/lock'
import { ProjectRegistry } from '../projects/registry'
import {
  PROJECT_DB_FILE,
  PROJECT_MANIFEST_FILE,
  readProjectManifest
} from '../projects/workspace'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { ExportRecordRepository } from '../repositories/exportRecordRepository'
import { ExportRepository } from '../repositories/exportRepository'
import { ImpactRepository } from '../repositories/impactRepository'
import { ChapterContextService } from '../services/chapterContext'
import { ExportService } from '../services/exportService'
import { ImpactService } from '../services/impactService'
import { ManuscriptImportService } from '../services/manuscriptImportService'
import { buildTestTrueTypeFont, decodePdfTextForTest } from '../services/pdfTestUtils'
import { parseTrueTypeFont, type TrueTypeFont } from '../services/truetypeFont'

const BLOCKER_GATE_MESSAGE = '存在未解决的高严重度一致性影响项，暂不能导出'

const CH1_PARAGRAPH_1 = '雨落在无光之城的城墙上。'
const CH1_PARAGRAPH_2 = '少年听见影子低语。'
const CH1_CONTENT = `${CH1_PARAGRAPH_1}\n\n${CH1_PARAGRAPH_2}`
const CH1_SUMMARY = '雨落在无光之城的城墙上。 少年听见影子低语。'
const CH2_CONTENT = '少年推开城门，走进无光之城。'
const DRAFT_MARKER = '草稿内容不应进入出版导出：DRAFT_MARKER_林昼尚未归来。'
const TEST_PDF_FONT: TrueTypeFont = parseTrueTypeFont(buildTestTrueTypeFont())

interface BaseWorkspace {
  root: string
  workspaceDir: string
  library: SqliteDatabase
  registry: ProjectRegistry
  service: ManuscriptImportService
  dispose(): void
}

function queryRows<T>(db: SqliteDatabase, sql: string, ...params: unknown[]): T[] {
  return db.prepare<unknown[], T>(sql).all(...params)
}

function queryRow<T>(
  db: SqliteDatabase,
  sql: string,
  ...params: unknown[]
): T | undefined {
  return db.prepare<unknown[], T>(sql).get(...params)
}

function countRows(db: SqliteDatabase, table: string): number {
  return (
    queryRow<{ count: number }>(db, `SELECT COUNT(*) AS count FROM ${table}`)?.count ??
    0
  )
}

function schemaVersion(db: SqliteDatabase): number {
  return (
    queryRow<{ version: number | null }>(
      db,
      'SELECT MAX(version) AS version FROM schema_migrations'
    )?.version ?? 0
  )
}

function captureError(action: () => unknown): AppError {
  try {
    action()
  } catch (error) {
    if (error instanceof AppError) {
      return error
    }
    throw error
  }
  throw new Error('Expected an AppError')
}

function expectAppError(action: () => unknown, code: AppErrorCode, message?: string): void {
  const error = captureError(action)
  expect(error).toBeInstanceOf(AppError)
  expect(error.code).toBe(code)
  if (message !== undefined) {
    expect(error.message).toBe(message)
  }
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
  throw new Error('Expected an AppError')
}

function createBaseWorkspace(prefix: string): BaseWorkspace {
  const root = mkdtempSync(join(tmpdir(), prefix))
  const workspaceDir = join(root, 'workspace')
  const library = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(library)
  const registry = new ProjectRegistry({ library, workspaceDir })
  return {
    root,
    workspaceDir,
    library,
    registry,
    service: new ManuscriptImportService({ registry }),
    dispose: () => {
      try {
        registry.close()
      } finally {
        try {
          library.close()
        } finally {
          rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
        }
      }
    }
  }
}

async function listRelativeFiles(root: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) {
      files.push(...(await listRelativeFiles(join(root, entry.name), relative)))
    } else {
      files.push(relative)
    }
  }
  return files.sort()
}

async function readAllFiles(root: string, files: readonly string[]): Promise<string> {
  const contents: string[] = []
  for (const file of files) {
    contents.push(await readFile(join(root, ...file.split('/')), 'utf8'))
  }
  return contents.join('\n')
}

function hashFile(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/**
 * Independently derives the workspace folder contract for titles that need no
 * sanitization: `<title>-<new id first 8 characters>`. Does not call the
 * production naming helper.
 */
function expectedImportedFolder(
  workspaceDir: string,
  title: string,
  id: string
): string {
  return join(workspaceDir, `${title}-${id.slice(0, 8)}`)
}

interface TestZipEntry {
  name: string
  method: number
  data: Buffer
}

function unzipEntryData(method: number, compressed: Buffer): Buffer {
  if (method === 0) {
    return Buffer.from(compressed)
  }
  if (method === 8) {
    return inflateRawSync(compressed)
  }
  throw new Error(`Unsupported compression method ${method}`)
}

/** Test-local ZIP reader: parses central directory/local headers via `zlib`. */
function readZipEntries(zip: Buffer): TestZipEntry[] {
  expect(zip.length).toBeGreaterThanOrEqual(22)
  const eocd = zip.length - 22
  expect(zip.readUInt32LE(eocd)).toBe(0x06054b50)
  const entryCount = zip.readUInt16LE(eocd + 10)
  const centralSize = zip.readUInt32LE(eocd + 12)
  const centralOffset = zip.readUInt32LE(eocd + 16)
  expect(centralOffset + centralSize).toBe(eocd)
  const entries: TestZipEntry[] = []
  let cursor = centralOffset
  for (let index = 0; index < entryCount; index += 1) {
    expect(zip.readUInt32LE(cursor)).toBe(0x02014b50)
    const method = zip.readUInt16LE(cursor + 10)
    const compressedSize = zip.readUInt32LE(cursor + 20)
    const nameLength = zip.readUInt16LE(cursor + 28)
    const extraLength = zip.readUInt16LE(cursor + 30)
    const commentLength = zip.readUInt16LE(cursor + 32)
    const localOffset = zip.readUInt32LE(cursor + 42)
    const name = zip
      .subarray(cursor + 46, cursor + 46 + nameLength)
      .toString('utf8')
    cursor += 46 + nameLength + extraLength + commentLength
    expect(zip.readUInt32LE(localOffset)).toBe(0x04034b50)
    const localNameLength = zip.readUInt16LE(localOffset + 26)
    const localExtraLength = zip.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const compressed = zip.subarray(dataStart, dataStart + compressedSize)
    entries.push({ name, method, data: unzipEntryData(method, compressed) })
  }
  expect(cursor).toBe(centralOffset + centralSize)
  return entries
}

function zipEntryText(entries: readonly TestZipEntry[], name: string): string {
  const entry = entries.find((item) => item.name === name)
  if (entry === undefined) {
    throw new Error(`Missing ZIP entry ${name}`)
  }
  return entry.data.toString('utf8')
}

/**
 * Direct SQL seed for a pending blocker impact item, mirroring `m6Flow`.
 * The test still exercises the real `ImpactService.resolveImpact` path and the
 * real `ExportService` gate.
 */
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

interface RawSummaryRow {
  id: string
  scope: string
  targetId: string
  level: number
  content: string
  sourceRevisionIdsJson: string | null
  version: number
  status: string
  model: string | null
}

interface RawAuditRow {
  entity_type: string
  entity_id: string | null
  action: string
  actor: string
  before_json: string | null
  after_json: string | null
  model: string | null
  prompt_version_id: string | null
  reason: string | null
}

interface RawProjectRow {
  id: string
  name: string
  folder_path: string
  manifest_hash: string | null
  genre: string | null
  status: string
  word_count: number
  chapter_count: number
  last_opened_at: string | null
}

const MANUSCRIPT_MARKDOWN = [
  '# 雨夜',
  '',
  CH1_PARAGRAPH_1,
  '',
  CH1_PARAGRAPH_2,
  '',
  '## 归途',
  '',
  CH2_CONTENT
].join('\n')

describe('M8 manuscript import, folder import, and publishing export flow', () => {
  it('previews and imports Markdown and plain-text manuscripts into approved canon projects', () => {
    const fixture = createBaseWorkspace('novel-studio-m8-manuscript-')
    const { root, workspaceDir, library, registry, service } = fixture
    const sourcesDir = join(root, 'sources')
    mkdirSync(sourcesDir, { recursive: true })
    try {
      expect(schemaVersion(library)).toBe(7)

      const markdownPath = join(sourcesDir, '星海.md')
      writeFileSync(markdownPath, MANUSCRIPT_MARKDOWN, 'utf8')
      const ch1Words = countCharacters(CH1_CONTENT)
      const ch2Words = countCharacters(CH2_CONTENT)
      const totalWords = ch1Words + ch2Words

      const expectedPreview = {
        suggestedTitle: '星海',
        chapters: [
          { title: '雨夜', wordCount: ch1Words },
          { title: '归途', wordCount: ch2Words }
        ],
        totalWords,
        sourceKind: 'file'
      }
      expect(service.previewManuscript(markdownPath)).toEqual(expectedPreview)
      // Preview is deterministic across repeated calls.
      expect(service.previewManuscript(markdownPath)).toEqual(expectedPreview)

      const plainFolder = join(sourcesDir, '短篇集')
      mkdirSync(join(plainFolder, 'nested'), { recursive: true })
      writeFileSync(join(plainFolder, '01-开篇.txt'), '第一章 启程\n启程正文。', 'utf8')
      writeFileSync(join(plainFolder, '02-归途.TXT'), '第二章 归途\n归途正文。', 'utf8')
      writeFileSync(join(plainFolder, 'notes.json'), '{}', 'utf8')
      writeFileSync(join(plainFolder, 'nested', '03-隐藏.md'), '# 隐藏\n\n不应出现。', 'utf8')
      expect(service.previewManuscript(plainFolder)).toEqual({
        suggestedTitle: '短篇集',
        chapters: [
          { title: '第一章 启程', wordCount: countCharacters('启程正文。') },
          { title: '第二章 归途', wordCount: countCharacters('归途正文。') }
        ],
        totalWords: countCharacters('启程正文。') + countCharacters('归途正文。'),
        previewId: expect.any(String),
        sourceKind: 'folder'
      })

      // Invalid inputs fail typed before any project or workspace folder exists.
      const unsupportedPath = join(sourcesDir, '手稿.pdf')
      writeFileSync(unsupportedPath, 'unsupported', 'utf8')
      const emptyPath = join(sourcesDir, '空.md')
      writeFileSync(emptyPath, '', 'utf8')
      const noSupportedFolder = join(sourcesDir, '无支持文件')
      mkdirSync(join(noSupportedFolder, 'nested'), { recursive: true })
      writeFileSync(join(noSupportedFolder, 'notes.json'), '{}', 'utf8')
      writeFileSync(join(noSupportedFolder, 'nested', 'inside.md'), '# 隐藏\n\n正文。', 'utf8')
      const emptyFolder = join(sourcesDir, '空文件夹')
      mkdirSync(emptyFolder, { recursive: true })
      writeFileSync(join(emptyFolder, '空.txt'), '\r\n\r\n', 'utf8')
      const missingPath = join(sourcesDir, '不存在.md')

      const invalidSources: {
        path: string
        code: AppErrorCode
        message: string
      }[] = [
        { path: '   ', code: 'INVALID_INPUT', message: '请选择手稿文件或文件夹' },
        { path: missingPath, code: 'NOT_FOUND', message: '手稿路径不存在' },
        { path: unsupportedPath, code: 'INVALID_INPUT', message: '只支持 Markdown、纯文本或 DOCX 手稿' },
        { path: noSupportedFolder, code: 'INVALID_INPUT', message: '只支持 Markdown、纯文本或 DOCX 手稿' },
        { path: emptyPath, code: 'INVALID_INPUT', message: '手稿内容为空' },
        { path: emptyFolder, code: 'INVALID_INPUT', message: '手稿内容为空' }
      ]
      for (const invalid of invalidSources) {
        expectAppError(() => service.previewManuscript(invalid.path), invalid.code, invalid.message)
        expectAppError(
          () => service.importManuscript({ path: invalid.path }),
          invalid.code,
          invalid.message
        )
      }
      expect(countRows(library, 'projects')).toBe(0)
      expect(existsSync(workspaceDir) ? readdirSync(workspaceDir) : []).toEqual([])

      // --- Default import: suggested title, no genre ---
      const summary = service.importManuscript({ path: markdownPath })
      expect(summary.id.length).toBeGreaterThan(0)
      expect(summary).toMatchObject({
        name: '星海',
        genre: null,
        status: 'active',
        folderPath: expectedImportedFolder(workspaceDir, '星海', summary.id),
        wordCount: totalWords,
        chapterCount: 2,
        lastOpenedAt: null,
        pinned: false
      })
      expect(registry.list()).toEqual([summary])
      const libraryRow = queryRow<RawProjectRow>(
        library,
        `SELECT id, name, folder_path, manifest_hash, genre, status, word_count,
                chapter_count, last_opened_at
         FROM projects WHERE id = ?`,
        summary.id
      )
      expect(libraryRow).toMatchObject({
        id: summary.id,
        name: '星海',
        folder_path: summary.folderPath,
        genre: null,
        status: 'active',
        word_count: totalWords,
        chapter_count: 2,
        last_opened_at: null
      })

      const opened = registry.open(summary.id)
      expect(opened.id).toBe(summary.id)
      expect(opened.lastOpenedAt).not.toBeNull()
      const active = registry.getActive()
      expect(active).not.toBeNull()
      const db = active!.db
      expect(schemaVersion(library)).toBe(7)
      expect(schemaVersion(db)).toBe(9)

      const blueprintRepo = new BlueprintRepository(db)
      const blueprint = blueprintRepo.get()
      expect(blueprint).not.toBeNull()
      expect(blueprint).toMatchObject({
        premise: '导入的手稿《星海》',
        approved: true,
        mustAnchorCount: 1,
        approvedMustAnchorCount: 1
      })
      expect(blueprint!.storyContract).toEqual({
        genre: '',
        tone: '',
        themes: [],
        audience: '',
        endingDirection: ''
      })
      expect(blueprint!.entities).toEqual([])
      expect(blueprint!.bibleEntries).toEqual([])
      expect(blueprint!.anchors).toHaveLength(1)
      expect(blueprint!.anchors[0]).toMatchObject({
        title: '导入手稿',
        description: '手稿已作为定稿章节导入',
        type: 'event',
        hardness: 'must',
        approvedAt: expect.any(String)
      })
      const rawAnchor = queryRow<{
        target_chapter_start: number | null
        target_chapter_end: number | null
      }>(
        db,
        'SELECT target_chapter_start, target_chapter_end FROM anchors LIMIT 1'
      )
      expect(rawAnchor).toEqual({ target_chapter_start: 1, target_chapter_end: 2 })
      expect(blueprint!.planItems).toHaveLength(3)
      expect(blueprint!.planItems.every((item) => item.status === 'approved')).toBe(true)
      const volumeItem = blueprint!.planItems.find((item) => item.level === 'volume')
      expect(volumeItem).toMatchObject({
        title: '正文',
        summary: '导入的手稿正文',
        parentId: null
      })
      const chapterItems = blueprint!.planItems.filter((item) => item.level === 'chapter')
      expect(chapterItems.map((item) => item.title)).toEqual(['雨夜', '归途'])
      expect(chapterItems.every((item) => item.parentId === volumeItem!.id)).toBe(true)

      const chapters = new ChapterRepository(db)
      const listed = chapters.list()
      expect(
        listed.map((chapter) => ({
          order: chapter.order,
          title: chapter.title,
          status: chapter.status,
          wordCount: chapter.wordCount
        }))
      ).toEqual([
        { order: 1, title: '雨夜', status: 'canon', wordCount: ch1Words },
        { order: 2, title: '归途', status: 'canon', wordCount: ch2Words }
      ])
      const ch1 = listed[0]!
      const ch2 = listed[1]!
      const ch1View = chapters.get(ch1.id)
      expect(ch1View.chapter).toMatchObject({
        id: ch1.id,
        order: 1,
        title: '雨夜',
        status: 'canon',
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: 0,
        wordCount: ch1Words
      })
      expect(ch1View.revision).toMatchObject({
        revisionNo: 1,
        parentRevisionId: null,
        format: 'markdown',
        source: 'human',
        model: null,
        promptVersionId: null,
        status: 'canon',
        wordCount: ch1Words,
        diffSummary: null,
        analysisStatus: 'none',
        analysisError: null,
        approvedAt: expect.any(String)
      })
      expect(ch1View.revision!.content).toBe(CH1_CONTENT)
      expect(ch1View.revision!.rootRevisionId).toBe(ch1View.revision!.id)
      expect(ch1View.chapter.canonRevisionId).toBe(ch1View.revision!.id)
      expect(ch1View.summary).toBe(CH1_SUMMARY)
      expect(ch1View.chapter.summaryId).not.toBeNull()

      const ch2View = chapters.get(ch2.id)
      expect(ch2View.chapter).toMatchObject({
        status: 'canon',
        consistencyStatus: 'ok',
        verifiedLedgerVersion: 0,
        wordCount: ch2Words
      })
      expect(ch2View.revision).toMatchObject({
        revisionNo: 1,
        source: 'human',
        status: 'canon',
        approvedAt: expect.any(String)
      })
      expect(ch2View.revision!.content).toBe(CH2_CONTENT)
      expect(ch2View.summary).toBe(CH2_CONTENT)

      const summaryRows = queryRows<RawSummaryRow>(
        db,
        `SELECT id, scope, target_id AS targetId, level, content,
                source_revision_ids_json AS sourceRevisionIdsJson, version,
                status, model
         FROM summaries ORDER BY rowid`
      )
      expect(summaryRows).toEqual([
        {
          id: ch1View.chapter.summaryId,
          scope: 'chapter',
          targetId: ch1.id,
          level: 1,
          content: CH1_SUMMARY,
          sourceRevisionIdsJson: JSON.stringify([ch1View.revision!.id]),
          version: 1,
          status: 'active',
          model: null
        },
        {
          id: ch2View.chapter.summaryId,
          scope: 'chapter',
          targetId: ch2.id,
          level: 1,
          content: CH2_CONTENT,
          sourceRevisionIdsJson: JSON.stringify([ch2View.revision!.id]),
          version: 1,
          status: 'active',
          model: null
        }
      ])

      for (const table of [
        'facts',
        'fact_reveals',
        'events',
        'knowledge',
        'foreshadows',
        'change_sets',
        'impact_items'
      ]) {
        expect(countRows(db, table)).toBe(0)
      }

      const chapterAudits = queryRows<RawAuditRow>(
        db,
        `SELECT entity_type, entity_id, action, actor, before_json, after_json,
                model, prompt_version_id, reason
         FROM audit_log WHERE entity_type = 'chapter' ORDER BY rowid`
      )
      expect(chapterAudits).toHaveLength(2)
      for (const [index, view] of [ch1View, ch2View].entries()) {
        expect(chapterAudits[index]).toMatchObject({
          entity_type: 'chapter',
          entity_id: view.chapter.id,
          action: 'create',
          actor: 'user',
          before_json: null,
          after_json: JSON.stringify({
            revisionId: view.revision!.id,
            summaryId: view.chapter.summaryId
          }),
          model: null,
          prompt_version_id: null,
          reason: '导入手稿'
        })
      }

      // The opened imported project supports normal context previews.
      const context = new ChapterContextService({
        blueprint: blueprintRepo,
        chapters,
        consistency: new ConsistencyRepository(db)
      })
      const preview = context.preview(ch2.id)
      const sectionIds = preview.sections.map((section) => section.id)
      expect(sectionIds).toEqual(
        expect.arrayContaining(['story', 'chapter-plan', 'anchors', `summary:${ch1.id}`, 'previous-ending'])
      )
      expect(preview.sections.find((section) => section.id === 'story')!.content).toContain(
        '导入的手稿《星海》'
      )
      expect(
        preview.sections.find((section) => section.id === 'chapter-plan')!.content
      ).toContain('归途')
      expect(
        preview.sections.find((section) => section.id === `summary:${ch1.id}`)!.content
      ).toBe(CH1_SUMMARY)
      expect(
        preview.sections.find((section) => section.id === 'previous-ending')!.content
      ).toBe(CH1_CONTENT)

      // --- Title and genre overrides (trimmed) ---
      const overridden = service.importManuscript({
        path: markdownPath,
        title: ' 我的书名 ',
        genre: ' 奇幻 '
      })
      expect(overridden).toMatchObject({
        name: '我的书名',
        genre: '奇幻',
        status: 'active',
        chapterCount: 2,
        wordCount: totalWords
      })
      expect(overridden.folderPath).not.toBe(summary.folderPath)
      expect(
        queryRow<RawProjectRow>(
          library,
          `SELECT id, name, folder_path, manifest_hash, genre, status, word_count,
                  chapter_count, last_opened_at
           FROM projects WHERE id = ?`,
          overridden.id
        )
      ).toMatchObject({
        id: overridden.id,
        name: '我的书名',
        genre: '奇幻',
        word_count: totalWords,
        chapter_count: 2
      })
      const overrideDb = openSqlite(join(overridden.folderPath, PROJECT_DB_FILE))
      try {
        const overrideBlueprint = new BlueprintRepository(overrideDb).get()
        expect(overrideBlueprint).toMatchObject({
          premise: '导入的手稿《我的书名》',
          approved: true
        })
        expect(overrideBlueprint!.storyContract.genre).toBe('奇幻')
        expect(
          queryRow<{ title: string; genre: string | null }>(
            overrideDb,
            'SELECT title, genre FROM project LIMIT 1'
          )
        ).toEqual({ title: '我的书名', genre: '奇幻' })
      } finally {
        overrideDb.close()
      }
      expect(registry.list().map((project) => project.id).sort()).toEqual(
        [summary.id, overridden.id].sort()
      )

      // Invalid inputs after successful imports still leave no residue.
      const projectsBeforeInvalid = countRows(library, 'projects')
      const workspaceBeforeInvalid = readdirSync(workspaceDir).sort()
      for (const invalid of invalidSources) {
        expectAppError(
          () => service.importManuscript({ path: invalid.path }),
          invalid.code,
          invalid.message
        )
      }
      expect(countRows(library, 'projects')).toBe(projectsBeforeInvalid)
      expect(readdirSync(workspaceDir).sort()).toEqual(workspaceBeforeInvalid)

      // --- Simulated population failure discards the created project ---
      const failingPath = join(sourcesDir, '失败.md')
      writeFileSync(failingPath, '# 残章\n\n正文。', 'utf8')
      const spy = vi
        .spyOn(ChapterRepository.prototype, 'importCanonChapters')
        .mockImplementation(() => {
          throw new AppError('INTERNAL', '模拟导入失败')
        })
      try {
        expectAppError(
          () => service.importManuscript({ path: failingPath }),
          'INTERNAL',
          '模拟导入失败'
        )
        expect(spy).toHaveBeenCalledTimes(1)
        expect(countRows(library, 'projects')).toBe(projectsBeforeInvalid)
        expect(readdirSync(workspaceDir).sort()).toEqual(workspaceBeforeInvalid)
        expect(registry.list().map((project) => project.id).sort()).toEqual(
          [summary.id, overridden.id].sort()
        )
      } finally {
        spy.mockRestore()
      }
    } finally {
      fixture.dispose()
    }
  })

  it('clones a standalone project folder with a new id and rejects unsafe sources without residue', async () => {
    const fixture = createBaseWorkspace('novel-studio-m8-folder-')
    const { root, workspaceDir, library, registry } = fixture
    const sourceRoot = mkdtempSync(join(tmpdir(), 'novel-studio-m8-folder-source-'))
    let sourceRegistry: ProjectRegistry | null = null
    let sourceLibrary: SqliteDatabase | null = null
    try {
      const sourceWorkspaceDir = join(sourceRoot, 'workspace')
      sourceLibrary = openSqlite(join(sourceRoot, 'library.db'))
      applyLibraryMigrations(sourceLibrary)
      sourceRegistry = new ProjectRegistry({
        library: sourceLibrary,
        workspaceDir: sourceWorkspaceDir
      })
      const sourceService = new ManuscriptImportService({ registry: sourceRegistry })
      const sourceManuscriptPath = join(root, 'sources', '源初之书.md')
      mkdirSync(dirname(sourceManuscriptPath), { recursive: true })
      writeFileSync(sourceManuscriptPath, MANUSCRIPT_MARKDOWN, 'utf8')
      const sourceSummary = sourceService.importManuscript({
        path: sourceManuscriptPath,
        title: '源初之书',
        genre: '奇幻'
      })
      sourceRegistry.close()
      sourceLibrary.close()
      sourceLibrary = null

      const sourceFolder = sourceSummary.folderPath
      writeFileSync(join(sourceFolder, 'assets', 'cover.txt'), '资产内容', 'utf8')
      acquireProjectLock(sourceFolder, process.pid, hostname())
      const sourceManifestRaw = readFileSync(
        join(sourceFolder, PROJECT_MANIFEST_FILE),
        'utf8'
      )
      const sourceManifestHashBefore = hashFile(
        join(sourceFolder, PROJECT_MANIFEST_FILE)
      )
      const sourceDatabaseHashBefore = hashFile(join(sourceFolder, PROJECT_DB_FILE))
      const sourceLockHashBefore = hashFile(join(sourceFolder, PROJECT_LOCK_FILE))
      const sourceFilesBefore = await listRelativeFiles(sourceFolder)
      expect(sourceFilesBefore).toContain(PROJECT_LOCK_FILE)
      expect(sourceSummary.id).toBe(readProjectManifest(sourceFolder).projectId)

      const ch1Words = countCharacters(CH1_CONTENT)
      const ch2Words = countCharacters(CH2_CONTENT)
      const totalWords = ch1Words + ch2Words

      const imported = registry.importFolder(`  ${sourceFolder}  `)
      expect(imported.id).not.toBe(sourceSummary.id)
      expect(imported).toMatchObject({
        name: '源初之书',
        genre: '奇幻',
        status: 'active',
        folderPath: expectedImportedFolder(workspaceDir, '源初之书', imported.id),
        wordCount: totalWords,
        chapterCount: 2,
        lastOpenedAt: null,
        pinned: false
      })
      expect(imported.folderPath).not.toBe(sourceFolder)
      expect(existsSync(imported.folderPath)).toBe(true)
      expect(existsSync(join(imported.folderPath, PROJECT_LOCK_FILE))).toBe(false)
      expect(existsSync(join(imported.folderPath, 'assets', 'cover.txt'))).toBe(true)
      expect(readFileSync(join(imported.folderPath, 'assets', 'cover.txt'), 'utf8')).toBe(
        '资产内容'
      )

      const importedManifest = readProjectManifest(imported.folderPath)
      expect(importedManifest).toMatchObject({
        schemaVersion: 1,
        projectId: imported.id,
        title: '源初之书',
        genre: '奇幻'
      })
      expect(importedManifest.projectId).not.toBe(sourceSummary.id)
      const importedLibraryRow = queryRow<RawProjectRow>(
        library,
        `SELECT id, name, folder_path, manifest_hash, genre, status, word_count,
                chapter_count, last_opened_at
         FROM projects WHERE id = ?`,
        imported.id
      )
      expect(importedLibraryRow).toMatchObject({
        id: imported.id,
        name: '源初之书',
        folder_path: imported.folderPath,
        genre: '奇幻',
        status: 'active',
        word_count: totalWords,
        chapter_count: 2,
        last_opened_at: null
      })
      expect(importedLibraryRow?.manifest_hash).toBe(
        createHash('sha256')
          .update(readFileSync(join(imported.folderPath, PROJECT_MANIFEST_FILE)))
          .digest('hex')
      )
      expect(
        queryRow<{
          createdAt: string
          schemaVersion: number
          pinned: number
          sortOrder: number
          lastError: string | null
        }>(
          library,
          `SELECT created_at AS createdAt, schema_version AS schemaVersion,
                  pinned, sort_order AS sortOrder, last_error AS lastError
           FROM projects WHERE id = ?`,
          imported.id
        )
      ).toEqual({
        createdAt: imported.createdAt,
        schemaVersion: 1,
        pinned: 0,
        sortOrder: 0,
        lastError: null
      })

      registry.open(imported.id)
      const active = registry.getActive()
      expect(active).not.toBeNull()
      const db = active!.db
      expect(schemaVersion(library)).toBe(7)
      expect(schemaVersion(db)).toBe(9)
      expect(
        queryRow<{ id: string; title: string; genre: string | null }>(
          db,
          'SELECT id, title, genre FROM project LIMIT 1'
        )
      ).toEqual({ id: imported.id, title: '源初之书', genre: '奇幻' })
      const chapters = new ChapterRepository(db)
      const chapterList = chapters.list()
      expect(
        chapterList.map((chapter) => ({
          order: chapter.order,
          title: chapter.title,
          status: chapter.status,
          wordCount: chapter.wordCount
        }))
      ).toEqual([
        { order: 1, title: '雨夜', status: 'canon', wordCount: ch1Words },
        { order: 2, title: '归途', status: 'canon', wordCount: ch2Words }
      ])
      const ch1View = chapters.get(chapterList[0]!.id)
      const ch2View = chapters.get(chapterList[1]!.id)
      expect(ch1View.revision!.content).toBe(CH1_CONTENT)
      expect(ch1View.summary).toBe(CH1_SUMMARY)
      expect(ch2View.revision!.content).toBe(CH2_CONTENT)
      expect(ch2View.summary).toBe(CH2_CONTENT)

      // The source folder, manifest, DB, lock, and file listing stay untouched.
      expect(await listRelativeFiles(sourceFolder)).toEqual(sourceFilesBefore)
      expect(readFileSync(join(sourceFolder, PROJECT_MANIFEST_FILE), 'utf8')).toBe(
        sourceManifestRaw
      )
      expect(hashFile(join(sourceFolder, PROJECT_MANIFEST_FILE))).toBe(
        sourceManifestHashBefore
      )
      expect(hashFile(join(sourceFolder, PROJECT_DB_FILE))).toBe(
        sourceDatabaseHashBefore
      )
      expect(hashFile(join(sourceFolder, PROJECT_LOCK_FILE))).toBe(sourceLockHashBefore)
      expect(readProjectManifest(sourceFolder).projectId).toBe(sourceSummary.id)
      expect(existsSync(join(sourceFolder, PROJECT_LOCK_FILE))).toBe(true)

      // Importing the same source again yields a second distinct project.
      const second = registry.importFolder(sourceFolder)
      expect(second.id).not.toBe(imported.id)
      expect(second.id).not.toBe(sourceSummary.id)
      expect(second.folderPath).toBe(
        expectedImportedFolder(workspaceDir, '源初之书', second.id)
      )
      expect(second.folderPath).not.toBe(imported.folderPath)
      expect(registry.list().map((project) => project.id).sort()).toEqual(
        [imported.id, second.id].sort()
      )
      expect(countRows(library, 'projects')).toBe(2)
      expect(readProjectManifest(imported.folderPath).projectId).toBe(imported.id)
      expect(readProjectManifest(second.folderPath).projectId).toBe(second.id)
      expect(readProjectManifest(sourceFolder).projectId).toBe(sourceSummary.id)

      registry.open(second.id)
      const secondActive = registry.getActive()
      expect(secondActive).not.toBeNull()
      expect(
        queryRow<{ id: string }>(secondActive!.db, 'SELECT id FROM project LIMIT 1')
      ).toEqual({ id: second.id })
      expect(
        new ChapterRepository(secondActive!.db).list().map((chapter) => ({
          title: chapter.title,
          status: chapter.status
        }))
      ).toEqual([
        { title: '雨夜', status: 'canon' },
        { title: '归途', status: 'canon' }
      ])
      expect(await listRelativeFiles(sourceFolder)).toEqual(sourceFilesBefore)
      expect(hashFile(join(sourceFolder, PROJECT_MANIFEST_FILE))).toBe(
        sourceManifestHashBefore
      )
      expect(hashFile(join(sourceFolder, PROJECT_DB_FILE))).toBe(
        sourceDatabaseHashBefore
      )
      expect(hashFile(join(sourceFolder, PROJECT_LOCK_FILE))).toBe(sourceLockHashBefore)

      // --- Error cases: typed rejection and no destination folder/library row ---
      const workspaceBeforeErrors = readdirSync(workspaceDir).sort()
      const libraryCountBeforeErrors = countRows(library, 'projects')

      const copySource = (name: string): string => {
        const dir = join(root, 'bad-sources', name)
        mkdirSync(dirname(dir), { recursive: true })
        cpSync(sourceFolder, dir, { recursive: true })
        rmSync(join(dir, PROJECT_LOCK_FILE), { force: true })
        return dir
      }
      const removeDatabaseFiles = (dir: string): void => {
        for (const suffix of ['', '-wal', '-shm']) {
          rmSync(join(dir, `${PROJECT_DB_FILE}${suffix}`), { force: true })
        }
      }

      const missingManifestDir = copySource('missing-manifest')
      rmSync(join(missingManifestDir, PROJECT_MANIFEST_FILE), { force: true })
      const missingDbDir = copySource('missing-db')
      removeDatabaseFiles(missingDbDir)
      const invalidManifestDir = copySource('invalid-manifest-json')
      writeFileSync(join(invalidManifestDir, PROJECT_MANIFEST_FILE), '{not json', 'utf8')
      const invalidManifestSchemaDir = copySource('invalid-manifest-schema')
      writeFileSync(
        join(invalidManifestSchemaDir, PROJECT_MANIFEST_FILE),
        JSON.stringify({ schemaVersion: 1 }),
        'utf8'
      )
      const corruptDbDir = copySource('corrupt-db')
      removeDatabaseFiles(corruptDbDir)
      writeFileSync(join(corruptDbDir, PROJECT_DB_FILE), 'not a sqlite database', 'utf8')
      const tooNewDir = copySource('too-new-db')
      const tooNewDb = openSqlite(join(tooNewDir, PROJECT_DB_FILE))
      try {
        tooNewDb
          .prepare<[number, string, string]>(
            'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
          )
          .run(999, 'future', nowIso())
      } finally {
        tooNewDb.close()
      }

      const errorCases: {
        path: string
        code: AppErrorCode
        message?: string
        messageIncludes?: string
      }[] = [
        { path: workspaceDir, code: 'INVALID_INPUT', message: '不能导入工作区内的项目文件夹' },
        { path: imported.folderPath, code: 'INVALID_INPUT', message: '不能导入工作区内的项目文件夹' },
        { path: join(root, 'missing-folder'), code: 'NOT_FOUND', message: '项目文件夹不存在' },
        {
          path: missingManifestDir,
          code: 'NOT_FOUND',
          message: '项目文件夹缺少 project.json'
        },
        { path: missingDbDir, code: 'NOT_FOUND', message: '项目文件夹缺少 project.db' },
        { path: invalidManifestDir, code: 'INVALID_INPUT', message: '项目清单无效' },
        { path: invalidManifestSchemaDir, code: 'INVALID_INPUT', message: '项目清单无效' },
        { path: corruptDbDir, code: 'INVALID_INPUT', message: '项目数据库无效' },
        { path: tooNewDir, code: 'SCHEMA_TOO_NEW', messageIncludes: '999' }
      ]
      for (const errorCase of errorCases) {
        const error = captureError(() => registry.importFolder(errorCase.path))
        expect(error).toBeInstanceOf(AppError)
        expect(error.code).toBe(errorCase.code)
        if (errorCase.message !== undefined) {
          expect(error.message).toBe(errorCase.message)
        }
        if (errorCase.messageIncludes !== undefined) {
          expect(error.message).toContain(errorCase.messageIncludes)
        }
        expect(countRows(library, 'projects')).toBe(libraryCountBeforeErrors)
        expect(readdirSync(workspaceDir).sort()).toEqual(workspaceBeforeErrors)
      }
    } finally {
      try {
        if (sourceRegistry !== null) {
          try {
            sourceRegistry.close()
          } catch {
            // Preserve cleanup.
          }
        }
      } finally {
        try {
          if (sourceLibrary !== null) {
            try {
              sourceLibrary.close()
            } catch {
              // Preserve cleanup.
            }
          }
        } finally {
          try {
            fixture.dispose()
          } finally {
            rmSync(sourceRoot, {
              recursive: true,
              force: true,
              maxRetries: 5,
              retryDelay: 50
            })
          }
        }
      }
    }
  })

  it('gates and writes canon-only DOCX and ePub publishing snapshots with manifests and ledger rows', async () => {
    const fixture = createBaseWorkspace('novel-studio-m8-export-')
    const { root, library, registry, service } = fixture
    const manuscriptPath = join(root, '星海.md')
    writeFileSync(manuscriptPath, MANUSCRIPT_MARKDOWN, 'utf8')
    try {
      const summary = service.importManuscript({ path: manuscriptPath })
      expect(summary).toMatchObject({ name: '星海', chapterCount: 2 })
      registry.open(summary.id)
      const active = registry.getActive()
      expect(active).not.toBeNull()
      const db = active!.db
      const projectFolder = active!.summary.folderPath
      const projectId = active!.summary.id
      expect(schemaVersion(db)).toBe(9)
      expect(schemaVersion(library)).toBe(7)

      const chapters = new ChapterRepository(db)
      const chapterList = chapters.list()
      expect(chapterList.map((chapter) => chapter.title)).toEqual(['雨夜', '归途'])
      const ch1 = chapterList[0]!
      const ch2 = chapterList[1]!
      const ch2CanonBefore = chapters.get(ch2.id)
      expect(ch2CanonBefore.chapter).toMatchObject({
        status: 'canon',
        title: '归途'
      })
      expect(ch2CanonBefore.revision!.content).toBe(CH2_CONTENT)

      // Chapter 2 becomes drafting with a draft revision while its canon
      // revision/content still exists; export must use it and exclude the new draft.
      const drafted = chapters.startRevision(ch2.id)
      expect(drafted.chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: ch2CanonBefore.chapter.canonRevisionId
      })
      expect(drafted.revision).toMatchObject({
        revisionNo: 2,
        parentRevisionId: ch2CanonBefore.chapter.canonRevisionId,
        status: 'draft'
      })
      const draftRevisionId = drafted.revision!.id
      chapters.updateDraft(ch2.id, draftRevisionId, DRAFT_MARKER)
      const rawCh2Revisions = queryRows<{
        id: string
        status: string
        contentText: string
      }>(
        db,
        `SELECT id, status, content_text AS contentText
         FROM chapter_revisions WHERE chapter_id = ? ORDER BY revision_no`,
        ch2.id
      )
      expect(rawCh2Revisions).toEqual([
        {
          id: ch2CanonBefore.revision!.id,
          status: 'canon',
          contentText: CH2_CONTENT
        },
        { id: draftRevisionId, status: 'draft', contentText: DRAFT_MARKER }
      ])

      const impact = new ImpactRepository(db)
      const exportRecords = new ExportRecordRepository(library)
      const exportService = new ExportService({
        projectId,
        projectFolder,
        exports: exportRecords,
        repository: new ExportRepository(db),
        impact,
        loadPdfFont: () => TEST_PDF_FONT
      })
      const impactService = new ImpactService({ chapters, impact })

      const exportsDir = join(projectFolder, 'exports')
      expect(await readdir(exportsDir)).toEqual([])
      const blockerId = seedPendingBlocker(db, ch1.id)

      // Pending blocker gates DOCX/ePub, writing one error row each and no dir.
      for (const format of ['docx', 'epub'] as const) {
        const gateError = await captureRejection(
          exportService.exportSnapshot({ format })
        )
        expect(gateError).toBeInstanceOf(AppError)
        expect(gateError.code).toBe('INVALID_INPUT')
        expect(gateError.message).toBe(BLOCKER_GATE_MESSAGE)
      }
      const rowsAfterGate = exportRecords.list(projectId)
      expect(rowsAfterGate).toHaveLength(2)
      expect(rowsAfterGate.map((row) => row.format).sort()).toEqual(['docx', 'epub'])
      for (const row of rowsAfterGate) {
        expect(row).toMatchObject({
          projectId,
          status: 'error',
          error: BLOCKER_GATE_MESSAGE
        })
        expect(existsSync(row.path)).toBe(false)
      }
      expect(await readdir(exportsDir)).toEqual([])

      const resolved = impactService.resolveImpact(blockerId, 'dismiss', '测试驳回')
      expect(
        resolved.impactItems.find((item) => item.id === blockerId)
      ).toMatchObject({ status: 'dismissed', resolutionReason: '测试驳回' })
      expect(
        resolved.impactItems.some(
          (item) => item.status === 'pending' && item.severity === 'blocker'
        )
      ).toBe(false)

      // --- DOCX export ---
      const docx = await exportService.exportSnapshot({ format: 'docx' })
      expect(docx).toMatchObject({ format: 'docx', status: 'done' })
      expect(dirname(docx.path)).toBe(exportsDir)
      expect(existsSync(docx.path)).toBe(true)
      const docxBookFile = '星海.docx'
      const docxFiles = await listRelativeFiles(docx.path)
      const docxManifestRaw = await readFile(join(docx.path, 'manifest.json'), 'utf8')
      const docxManifest = JSON.parse(docxManifestRaw) as {
        schemaVersion: number
        projectId: string
        title: string
        format: string
        exportedAt: string
        files: string[]
      }
      expect(Number.isNaN(Date.parse(docxManifest.exportedAt))).toBe(false)
      const expectedDocxManifest = {
        schemaVersion: 1,
        projectId,
        title: '星海',
        format: 'docx',
        exportedAt: docxManifest.exportedAt,
        files: [docxBookFile, 'manifest.json'].sort()
      }
      expect(docxManifest).toEqual(expectedDocxManifest)
      expect(docxManifestRaw).toBe(
        `${JSON.stringify(expectedDocxManifest, null, 2)}\n`
      )
      expect(docxFiles).toEqual(expectedDocxManifest.files)

      const docxEntries = readZipEntries(await readFile(join(docx.path, docxBookFile)))
      expect(docxEntries.map((entry) => entry.name)).toEqual([
        '[Content_Types].xml',
        '_rels/.rels',
        'word/document.xml'
      ])
      expect(zipEntryText(docxEntries, '[Content_Types].xml')).toContain(
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"'
      )
      expect(zipEntryText(docxEntries, '[Content_Types].xml')).toContain(
        '/word/document.xml'
      )
      expect(zipEntryText(docxEntries, '_rels/.rels')).toContain(
        'Target="word/document.xml"'
      )
      const docxDocument = zipEntryText(docxEntries, 'word/document.xml')
      expect(docxDocument).toContain('<w:document')
      expect(docxDocument).toContain('星海')
      expect(docxDocument).toContain('第 1 章 雨夜')
      expect(docxDocument).toContain(CH1_PARAGRAPH_1)
      expect(docxDocument).toContain(CH1_PARAGRAPH_2)
      expect(docxDocument).toContain('归途')
      expect(docxDocument).toContain(CH2_CONTENT)
      expect(docxDocument).not.toContain(DRAFT_MARKER)
      expect(docxDocument).toContain('第 2 章')

      // --- ePub export ---
      const epub = await exportService.exportSnapshot({ format: 'epub' })
      expect(epub).toMatchObject({ format: 'epub', status: 'done' })
      expect(dirname(epub.path)).toBe(exportsDir)
      expect(existsSync(epub.path)).toBe(true)
      const epubBookFile = '星海.epub'
      const epubFiles = await listRelativeFiles(epub.path)
      const epubManifestRaw = await readFile(join(epub.path, 'manifest.json'), 'utf8')
      const epubManifest = JSON.parse(epubManifestRaw) as {
        schemaVersion: number
        projectId: string
        title: string
        format: string
        exportedAt: string
        files: string[]
      }
      expect(Number.isNaN(Date.parse(epubManifest.exportedAt))).toBe(false)
      const expectedEpubManifest = {
        schemaVersion: 1,
        projectId,
        title: '星海',
        format: 'epub',
        exportedAt: epubManifest.exportedAt,
        files: [epubBookFile, 'manifest.json'].sort()
      }
      expect(epubManifest).toEqual(expectedEpubManifest)
      expect(epubManifestRaw).toBe(
        `${JSON.stringify(expectedEpubManifest, null, 2)}\n`
      )
      expect(epubFiles).toEqual(expectedEpubManifest.files)

      const epubEntries = readZipEntries(await readFile(join(epub.path, epubBookFile)))
      expect(epubEntries.map((entry) => entry.name)).toEqual([
        'mimetype',
        'META-INF/container.xml',
        'OEBPS/content.opf',
        'OEBPS/nav.xhtml',
        'OEBPS/styles.css',
        'OEBPS/chapter-001.xhtml',
        'OEBPS/chapter-002.xhtml'
      ])
      expect(epubEntries[0]).toMatchObject({ name: 'mimetype', method: 0 })
      expect(epubEntries[0]!.data.toString('utf8')).toBe('application/epub+zip')
      expect(zipEntryText(epubEntries, 'META-INF/container.xml')).toContain(
        'full-path="OEBPS/content.opf"'
      )
      const opf = zipEntryText(epubEntries, 'OEBPS/content.opf')
      expect(opf).toContain(
        `<dc:identifier id="book-id">urn:novel-studio:${projectId}</dc:identifier>`
      )
      expect(opf).toContain('<dc:title>星海</dc:title>')
      expect(opf).toContain('<dc:language>zh-CN</dc:language>')
      expect(opf).toContain(
        `<meta property="dcterms:modified">${epubManifest.exportedAt.slice(0, 19)}Z</meta>`
      )
      expect(opf).toContain('id="chapter-001" href="chapter-001.xhtml"')
      expect(opf).toContain('<itemref idref="chapter-001"/>')
      expect(opf).toContain('chapter-002')
      const nav = zipEntryText(epubEntries, 'OEBPS/nav.xhtml')
      expect(nav).toContain('<a href="chapter-001.xhtml">雨夜</a>')
      expect(nav).toContain('chapter-002')
      const navHrefs = [...nav.matchAll(/<a href="([^"]+)"/g)].map((match) => match[1])
      const spineIds = [...opf.matchAll(/<itemref idref="([^"]+)"/g)].map(
        (match) => match[1]
      )
      expect(navHrefs).toEqual(['chapter-001.xhtml', 'chapter-002.xhtml'])
      expect(spineIds).toEqual(['chapter-001', 'chapter-002'])
      const chapter1Xhtml = zipEntryText(epubEntries, 'OEBPS/chapter-001.xhtml')
      expect(chapter1Xhtml).toContain('<h1>第 1 章 · 雨夜</h1>')
      expect(chapter1Xhtml).toContain(`<p>${CH1_PARAGRAPH_1}</p>`)
      expect(chapter1Xhtml).toContain(`<p>${CH1_PARAGRAPH_2}</p>`)
      const allEpubText = epubEntries
        .map((entry) => entry.data.toString('utf8'))
        .join('\n')
      expect(allEpubText).toContain('归途')
      expect(allEpubText).toContain(CH2_CONTENT)
      expect(allEpubText).not.toContain(DRAFT_MARKER)

      // --- Markdown and JSON snapshots remain canon-only ---
      const markdown = await exportService.exportSnapshot({ format: 'markdown' })
      expect(markdown).toMatchObject({ format: 'markdown', status: 'done' })
      expect(dirname(markdown.path)).toBe(exportsDir)
      const markdownFiles = await listRelativeFiles(markdown.path)
      expect(markdownFiles).toEqual(['manifest.json', 'manuscript/001-雨夜.md', 'manuscript/002-归途.md'])
      expect(
        await readFile(join(markdown.path, 'manuscript', '001-雨夜.md'), 'utf8')
      ).toBe(CH1_CONTENT)
      const markdownManifest = JSON.parse(
        await readFile(join(markdown.path, 'manifest.json'), 'utf8')
      ) as {
        format: string
        chapters: { order: number; title: string }[]
        files: string[]
      }
      expect(markdownManifest.format).toBe('markdown')
      expect(markdownManifest.chapters.map((chapter) => [chapter.order, chapter.title])).toEqual([
        [1, '雨夜'], [2, '归途']
      ])
      expect(markdownManifest.files).toEqual(markdownFiles)
      const allMarkdownText = await readAllFiles(markdown.path, markdownFiles)
      expect(allMarkdownText).toContain('归途')
      expect(allMarkdownText).toContain(CH2_CONTENT)
      expect(allMarkdownText).not.toContain(DRAFT_MARKER)

      const json = await exportService.exportSnapshot({ format: 'json' })
      expect(json).toMatchObject({ format: 'json', status: 'done' })
      const jsonFiles = await listRelativeFiles(json.path)
      expect(jsonFiles).toEqual([
        'bible.json',
        'facts.jsonl',
        'foreshadows.json',
        'manifest.json',
        'plan.json',
        'summaries.json'
      ])
      const jsonManifest = JSON.parse(
        await readFile(join(json.path, 'manifest.json'), 'utf8')
      ) as { format: string; files: string[] }
      expect(jsonManifest.format).toBe('json')
      expect(jsonManifest.files).toEqual(jsonFiles)
      const allJsonText = await readAllFiles(json.path, jsonFiles)
      expect(allJsonText).toContain(CH2_CONTENT)
      expect(allJsonText).not.toContain(DRAFT_MARKER)
      const summariesJson = JSON.parse(
        await readFile(join(json.path, 'summaries.json'), 'utf8')
      ) as { summaries: { chapterId: string; order: number; content: string }[] }
      expect(
        summariesJson.summaries.map((entry) => [entry.order, entry.chapterId, entry.content])
      ).toEqual([[1, ch1.id, CH1_SUMMARY], [2, ch2.id, CH2_CONTENT]])
      const planJson = JSON.parse(
        await readFile(join(json.path, 'plan.json'), 'utf8')
      ) as { planItems: { title: string }[] }
      expect(planJson.planItems.map((item) => item.title)).toEqual(
        expect.arrayContaining(['正文', '雨夜', '归途'])
      )
      expect(await readFile(join(json.path, 'facts.jsonl'), 'utf8')).toBe('')

      // --- PDF export ---
      const pdf = await exportService.exportSnapshot({ format: 'pdf' })
      expect(pdf).toMatchObject({ format: 'pdf', status: 'done' })
      expect(dirname(pdf.path)).toBe(exportsDir)
      const pdfBookFile = '星海.pdf'
      const pdfFiles = await listRelativeFiles(pdf.path)
      const pdfManifestRaw = await readFile(join(pdf.path, 'manifest.json'), 'utf8')
      const pdfManifest = JSON.parse(pdfManifestRaw) as {
        schemaVersion: number
        projectId: string
        title: string
        format: string
        exportedAt: string
        files: string[]
      }
      expect(Number.isNaN(Date.parse(pdfManifest.exportedAt))).toBe(false)
      const expectedPdfManifest = {
        schemaVersion: 1,
        projectId,
        title: '星海',
        format: 'pdf',
        exportedAt: pdfManifest.exportedAt,
        files: [pdfBookFile, 'manifest.json'].sort(),
        pdfLayout: { paper: 'A4', orientation: 'portrait', bodyFontSize: 12, marginX: 64, marginY: 72 }
      }
      expect(pdfManifest).toEqual(expectedPdfManifest)
      expect(pdfManifestRaw).toBe(
        `${JSON.stringify(expectedPdfManifest, null, 2)}\n`
      )
      expect(pdfFiles).toEqual(expectedPdfManifest.files)
      const pdfBook = await readFile(join(pdf.path, pdfBookFile))
      expect(pdfBook.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')
      const normalizedPdfText = decodePdfTextForTest(pdfBook).replace(/\s+/g, '')
      expect(normalizedPdfText).toContain('星海')
      expect(normalizedPdfText).toContain('第1章雨夜')
      expect(normalizedPdfText).toContain(CH1_PARAGRAPH_1)
      expect(normalizedPdfText).toContain(CH1_PARAGRAPH_2)
      expect(normalizedPdfText).toContain('归途')
      expect(normalizedPdfText).toContain(CH2_CONTENT)
      expect(normalizedPdfText).not.toContain(DRAFT_MARKER)
      expect(normalizedPdfText).toContain('第2章')

      const rows = exportRecords.list(projectId)
      expect(rows).toHaveLength(7)
      expect(exportRecords.list()).toHaveLength(7)
      expect(rows.some((row) => row.status === 'running')).toBe(false)
      const doneRows = rows.filter((row) => row.status === 'done')
      expect(doneRows).toHaveLength(5)
      expect(doneRows.every((row) => row.projectId === projectId)).toBe(true)
      expect(doneRows.every((row) => row.error === null)).toBe(true)
      expect(doneRows.map((row) => row.format).sort()).toEqual([
        'docx',
        'epub',
        'json',
        'markdown',
        'pdf'
      ])
      expect(doneRows.map((row) => row.path).sort()).toEqual(
        [docx.path, epub.path, markdown.path, json.path, pdf.path].sort()
      )
      expect(doneRows.every((row) => existsSync(row.path))).toBe(true)
      const findDone = (format: string) => doneRows.find((row) => row.format === format)
      expect(findDone('docx')).toMatchObject({ id: docx.id, path: docx.path })
      expect(findDone('epub')).toMatchObject({ id: epub.id, path: epub.path })
      expect(findDone('markdown')).toMatchObject({ id: markdown.id, path: markdown.path })
      expect(findDone('json')).toMatchObject({ id: json.id, path: json.path })
      expect(findDone('pdf')).toMatchObject({ id: pdf.id, path: pdf.path })

      const errorRows = rows.filter((row) => row.status === 'error')
      expect(errorRows).toHaveLength(2)
      const gateErrorRows = errorRows.filter(
        (row) => row.format === 'docx' || row.format === 'epub'
      )
      expect(gateErrorRows).toHaveLength(2)
      expect(gateErrorRows.every((row) => row.error === BLOCKER_GATE_MESSAGE)).toBe(true)
      expect(errorRows.every((row) => !existsSync(row.path))).toBe(true)
      expect((await readdir(exportsDir)).sort()).toEqual(
        [docx.path, epub.path, markdown.path, json.path, pdf.path]
          .map((path) => basename(path))
          .sort()
      )
    } finally {
      fixture.dispose()
    }
  })
})
