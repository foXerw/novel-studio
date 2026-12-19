import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import {
  AppError,
  ExportRecordViewSchema,
  ExportResultViewSchema,
  newId,
  type ExportFormat
} from '@novel-studio/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { ExportRecordRepository } from '../repositories/exportRecordRepository'
import { ExportRepository } from '../repositories/exportRepository'
import { ImpactRepository } from '../repositories/impactRepository'
import { ExportService } from './exportService'
import { PDF_FONT_NOT_FOUND_MESSAGE } from './pdfFont'
import { buildTestTrueTypeFont, decodePdfTextForTest } from './pdfTestUtils'
import { parseTrueTypeFont, type TrueTypeFont } from './truetypeFont'

const BASE_TIME = '2026-01-01T00:00:00.000Z'
const LATER_TIME = '2026-01-02T00:00:00.000Z'
const TEST_PDF_FONT: TrueTypeFont = parseTrueTypeFont(buildTestTrueTypeFont())

interface Fixture {
  root: string
  projectFolder: string
  projectId: string
  projectSqlite: SqliteDatabase
  librarySqlite: SqliteDatabase
  repo: ExportRepository
  exportsRepo: ExportRecordRepository
  impact: ImpactRepository
  service: ExportService
}

const activeFixtures: Fixture[] = []

afterEach(() => {
  for (const fixture of activeFixtures.splice(0)) {
    fixture.projectSqlite.close()
    fixture.librarySqlite.close()
    rmSync(fixture.root, { recursive: true, force: true })
  }
})

function insertLibraryProject(
  sqlite: SqliteDatabase,
  id: string,
  name: string,
  folderPath: string
): void {
  sqlite
    .prepare<[string, string, string, string, string]>(
      `INSERT INTO projects (id, name, folder_path, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(id, name, folderPath, BASE_TIME, BASE_TIME)
}

function createFixture(
  options: { seed?: boolean; loadPdfFont?: () => TrueTypeFont } = {}
): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-export-service-'))
  const projectFolder = join(root, 'project')
  mkdirSync(projectFolder, { recursive: true })
  const projectSqlite = openSqlite(join(root, 'project.db'))
  applyProjectMigrations(projectSqlite)
  const librarySqlite = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(librarySqlite)
  const projectId = 'project-1'
  projectSqlite
    .prepare<[string, string, string, string]>(
      `INSERT INTO project (id, title, created_at, updated_at)
       VALUES (?, ?, ?, ?)`
    )
    .run(projectId, '星海拾遗', BASE_TIME, BASE_TIME)
  insertLibraryProject(librarySqlite, projectId, '星海拾遗', projectFolder)
  const repo = new ExportRepository(projectSqlite)
  const exportsRepo = new ExportRecordRepository(librarySqlite)
  const impact = new ImpactRepository(projectSqlite)
  const service = new ExportService({
    projectId,
    projectFolder,
    exports: exportsRepo,
    repository: repo,
    impact,
    loadPdfFont: options.loadPdfFont ?? (() => TEST_PDF_FONT)
  })
  const fixture: Fixture = {
    root,
    projectFolder,
    projectId,
    projectSqlite,
    librarySqlite,
    repo,
    exportsRepo,
    impact,
    service
  }
  activeFixtures.push(fixture)
  if (options.seed !== false) {
    seedExportDataset(fixture)
  }
  return fixture
}

interface PlanItemSeed {
  id: string
  parentId?: string | null
  level?: 'volume' | 'arc' | 'chapter'
  order: number
  title: string
  summary?: string | null
  beatsJson?: string | null
  status?: 'proposed' | 'approved' | 'superseded'
}

function insertPlanItem(sqlite: SqliteDatabase, item: PlanItemSeed): void {
  sqlite
    .prepare<
      [
        string,
        string | null,
        string,
        number,
        string,
        string | null,
        string | null,
        string,
        string,
        string
      ]
    >(
      `INSERT INTO plan_items (
         id, parent_id, level, "order", title, summary, beats_json, status, source,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'user', ?, ?)`
    )
    .run(
      item.id,
      item.parentId ?? null,
      item.level ?? 'chapter',
      item.order,
      item.title,
      item.summary ?? null,
      item.beatsJson === undefined ? null : item.beatsJson,
      item.status ?? 'approved',
      BASE_TIME,
      BASE_TIME
    )
}

function insertVolume(
  sqlite: SqliteDatabase,
  volume: { id: string; title: string; order: number; summary: string | null; status: 'drafting' }
): void {
  sqlite
    .prepare<[string, string, number, string | null, string, string, string]>(
      `INSERT INTO volumes (id, title, "order", summary, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      volume.id,
      volume.title,
      volume.order,
      volume.summary,
      volume.status,
      BASE_TIME,
      BASE_TIME
    )
}

function insertChapter(
  sqlite: SqliteDatabase,
  chapter: {
    id: string
    volumeId?: string | null
    order: number
    title: string
    status: 'canon' | 'drafting'
    canonRevisionId?: string | null
    wordCount?: number
  }
): void {
  sqlite
    .prepare<
      [
        string,
        string | null,
        number,
        string,
        string,
        string | null,
        number,
        string,
        string
      ]
    >(
      `INSERT INTO chapters (
         id, volume_id, "order", title, status, canon_revision_id, word_count,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      chapter.id,
      chapter.volumeId ?? null,
      chapter.order,
      chapter.title,
      chapter.status,
      chapter.canonRevisionId ?? null,
      chapter.wordCount ?? 0,
      BASE_TIME,
      BASE_TIME
    )
}

function insertRevision(
  sqlite: SqliteDatabase,
  revision: {
    id: string
    chapterId: string
    revisionNo?: number
    contentText: string
    source?: 'ai' | 'human'
    status: 'draft' | 'canon' | 'superseded'
    wordCount?: number
  }
): void {
  sqlite
    .prepare<[string, string, number, string, string, string, number, string]>(
      `INSERT INTO chapter_revisions (
         id, chapter_id, revision_no, content_text, source, status, word_count, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      revision.id,
      revision.chapterId,
      revision.revisionNo ?? 1,
      revision.contentText,
      revision.source ?? 'ai',
      revision.status,
      revision.wordCount ?? 1,
      BASE_TIME
    )
}

function insertSummary(
  sqlite: SqliteDatabase,
  summary: {
    id: string
    targetId: string
    content: string
    version?: number
    status: 'draft' | 'active' | 'superseded'
  }
): void {
  sqlite
    .prepare<[string, string, string, number, string, string, string]>(
      `INSERT INTO summaries (
         id, scope, target_id, level, content, version, status, created_at, updated_at
       ) VALUES (?, 'chapter', ?, 1, ?, ?, ?, ?, ?)`
    )
    .run(
      summary.id,
      summary.targetId,
      summary.content,
      summary.version ?? 1,
      summary.status,
      BASE_TIME,
      BASE_TIME
    )
}

function insertEntity(
  sqlite: SqliteDatabase,
  entity: {
    id: string
    type: string
    name: string
    aliasesJson: string
    summary: string | null
  }
): void {
  sqlite
    .prepare<[string, string, string, string, string | null, string, string]>(
      `INSERT INTO entities (id, type, name, aliases_json, summary, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`
    )
    .run(
      entity.id,
      entity.type,
      entity.name,
      entity.aliasesJson,
      entity.summary,
      BASE_TIME,
      BASE_TIME
    )
}

function insertBibleEntry(
  sqlite: SqliteDatabase,
  entry: {
    id: string
    entityId: string | null
    kind: string
    title: string | null
    content: string
  }
): void {
  sqlite
    .prepare<[string, string | null, string, string | null, string, string, string]>(
      `INSERT INTO bible_entries (
         id, entity_id, kind, title, content, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`
    )
    .run(
      entry.id,
      entry.entityId,
      entry.kind,
      entry.title,
      entry.content,
      BASE_TIME,
      BASE_TIME
    )
}

function insertAnchor(
  sqlite: SqliteDatabase,
  anchor: {
    id: string
    title: string
    description: string | null
    type: string
    hardness: string
    status: string
    approvedAt: string | null
  }
): void {
  sqlite
    .prepare<
      [
        string,
        string,
        string | null,
        string,
        string,
        string,
        string | null,
        string,
        string
      ]
    >(
      `INSERT INTO anchors (
         id, title, description, type, hardness, status, approved_at,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      anchor.id,
      anchor.title,
      anchor.description,
      anchor.type,
      anchor.hardness,
      anchor.status,
      anchor.approvedAt,
      BASE_TIME,
      BASE_TIME
    )
}

function insertFact(
  sqlite: SqliteDatabase,
  fact: {
    id: string
    subjectId: string | null
    predicate: string
    objectId: string | null
    valueJson: string | null
    validFromTick: number | null
    validToTick: number | null
    assertedInChapterId: string | null
    revealedInOrder: number
    sourceQuote: string | null
    truthStatus: string
    narrativeMode: string
    status: 'active' | 'superseded'
  }
): void {
  sqlite
    .prepare<
      [
        string,
        string | null,
        string,
        string | null,
        string | null,
        number | null,
        number | null,
        string | null,
        number,
        string | null,
        string,
        string,
        string,
        string,
        string
      ]
    >(
      `INSERT INTO facts (
         id, subject_id, predicate, object_id, value_json, valid_from_tick,
         valid_to_tick, asserted_in_chapter_id, revealed_in_order, source_quote,
         narrative_mode, truth_status, status, confidence, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.9, ?, ?)`
    )
    .run(
      fact.id,
      fact.subjectId,
      fact.predicate,
      fact.objectId,
      fact.valueJson,
      fact.validFromTick,
      fact.validToTick,
      fact.assertedInChapterId,
      fact.revealedInOrder,
      fact.sourceQuote,
      fact.narrativeMode,
      fact.truthStatus,
      fact.status,
      BASE_TIME,
      BASE_TIME
    )
}

function insertForeshadow(
  sqlite: SqliteDatabase,
  foreshadow: {
    id: string
    title: string
    description: string | null
    status: 'open' | 'resolved'
    plantedChapterId: string | null
    resolvedChapterId: string | null
    dueByChapterId: string | null
    setupQuote: string | null
    payoffQuote: string | null
    createdAt: string
  }
): void {
  sqlite
    .prepare<
      [
        string,
        string,
        string | null,
        string,
        string | null,
        string | null,
        string | null,
        string | null,
        string | null,
        string,
        string
      ]
    >(
      `INSERT INTO foreshadows (
         id, title, description, status, planted_chapter_id, resolved_chapter_id,
         due_by_chapter_id, setup_quote, payoff_quote, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      foreshadow.id,
      foreshadow.title,
      foreshadow.description,
      foreshadow.status,
      foreshadow.plantedChapterId,
      foreshadow.resolvedChapterId,
      foreshadow.dueByChapterId,
      foreshadow.setupQuote,
      foreshadow.payoffQuote,
      foreshadow.createdAt,
      foreshadow.createdAt
    )
}

function insertImpactItem(
  fixture: Fixture,
  item: {
    severity: 'blocker' | 'high' | 'medium' | 'low'
    status: 'pending' | 'applied' | 'dismissed' | 'exception'
    targetId?: string
  }
): string {
  const id = newId()
  fixture.projectSqlite
    .prepare<[string, string, string, string, string, string]>(
      `INSERT INTO impact_items (
         id, change_set_id, target_type, target_id, severity, reason, status,
         created_at, updated_at
       ) VALUES (?, 'change-set-1', 'chapter', ?, ?, '下游章节需要修复', ?, ?, ?)`
    )
    .run(
      id,
      item.targetId ?? 'chapter-1',
      item.severity,
      item.status,
      BASE_TIME,
      BASE_TIME
    )
  return id
}

function seedExportDataset(fixture: Fixture): void {
  const sqlite = fixture.projectSqlite
  insertPlanItem(sqlite, {
    id: 'volume-1',
    level: 'volume',
    order: 1,
    title: '第一卷 启程',
    summary: '启程。',
    beatsJson: JSON.stringify(['启程']),
    status: 'approved'
  })
  insertPlanItem(sqlite, {
    id: 'chapter-1',
    parentId: 'volume-1',
    level: 'chapter',
    order: 1,
    title: '第一章 雨夜',
    summary: '雨夜相遇。',
    beatsJson: JSON.stringify(['相遇', '影子开口']),
    status: 'approved'
  })
  insertPlanItem(sqlite, {
    id: 'chapter-2',
    parentId: 'volume-1',
    level: 'chapter',
    order: 2,
    title: '第二章 无光之城',
    summary: null,
    beatsJson: null,
    status: 'approved'
  })
  insertPlanItem(sqlite, {
    id: 'chapter-3',
    parentId: 'volume-1',
    level: 'chapter',
    order: 3,
    title: '第三章 草稿',
    summary: null,
    beatsJson: null,
    status: 'approved'
  })
  insertVolume(sqlite, {
    id: 'volume-1',
    title: '第一卷 启程',
    order: 1,
    summary: '启程摘要。',
    status: 'drafting'
  })

  insertChapter(sqlite, {
    id: 'chapter-1',
    volumeId: 'volume-1',
    order: 1,
    title: '第一章 雨夜',
    status: 'canon',
    canonRevisionId: 'rev-1-current',
    wordCount: 42
  })
  insertChapter(sqlite, {
    id: 'chapter-2',
    volumeId: 'volume-1',
    order: 2,
    title: '第二章 无光之城',
    status: 'canon',
    canonRevisionId: 'rev-2-current',
    wordCount: 20
  })
  insertChapter(sqlite, {
    id: 'chapter-3',
    volumeId: 'volume-1',
    order: 3,
    title: '第三章 草稿',
    status: 'drafting',
    canonRevisionId: null,
    wordCount: 0
  })

  insertRevision(sqlite, {
    id: 'rev-1-old',
    chapterId: 'chapter-1',
    revisionNo: 1,
    contentText: '旧定稿正文，不应导出。',
    status: 'superseded',
    wordCount: 11
  })
  insertRevision(sqlite, {
    id: 'rev-1-current',
    chapterId: 'chapter-1',
    revisionNo: 2,
    contentText: '雨夜降临。\n\n## 第一节\n\n影子开口了。  \n',
    status: 'canon',
    wordCount: 99
  })
  insertRevision(sqlite, {
    id: 'rev-2-current',
    chapterId: 'chapter-2',
    contentText: '第二章正文。\n',
    source: 'human',
    status: 'canon',
    wordCount: 20
  })
  insertRevision(sqlite, {
    id: 'rev-3-draft',
    chapterId: 'chapter-3',
    contentText: '草稿正文不应导出。',
    status: 'draft',
    wordCount: 8
  })

  insertSummary(sqlite, {
    id: 'sum-2-active',
    targetId: 'chapter-2',
    content: '第二章摘要。',
    version: 1,
    status: 'active'
  })
  insertSummary(sqlite, {
    id: 'sum-1-draft',
    targetId: 'chapter-1',
    content: '草稿摘要不应导出。',
    version: 1,
    status: 'draft'
  })
  insertSummary(sqlite, {
    id: 'sum-3-active',
    targetId: 'chapter-3',
    content: '草稿章摘要。',
    version: 1,
    status: 'active'
  })
  insertSummary(sqlite, {
    id: 'sum-1-active',
    targetId: 'chapter-1',
    content: '第一章摘要。',
    version: 2,
    status: 'active'
  })

  insertEntity(sqlite, {
    id: 'entity-hero',
    type: 'character',
    name: '林昼',
    aliasesJson: JSON.stringify(['影子少年']),
    summary: '失忆少年'
  })
  insertEntity(sqlite, {
    id: 'entity-loc',
    type: 'location',
    name: '沉星城',
    aliasesJson: '[]',
    summary: '无光之城'
  })
  insertBibleEntry(sqlite, {
    id: 'bible-1',
    entityId: 'entity-hero',
    kind: 'trait',
    title: '主角特质',
    content: '能听见影子说话。'
  })
  insertBibleEntry(sqlite, {
    id: 'bible-2',
    entityId: null,
    kind: 'rule',
    title: null,
    content: '影子在暗处才能开口。'
  })
  insertAnchor(sqlite, {
    id: 'anchor-1',
    title: '雨夜初遇',
    description: '少年第一次听见影子开口。',
    type: 'event',
    hardness: 'must',
    status: 'achieved',
    approvedAt: LATER_TIME
  })

  insertFact(sqlite, {
    id: 'fact-superseded',
    subjectId: 'entity-hero',
    predicate: 'alive',
    objectId: null,
    valueJson: null,
    validFromTick: null,
    validToTick: null,
    assertedInChapterId: 'chapter-1',
    revealedInOrder: 1,
    sourceQuote: '旧事实。',
    truthStatus: 'true',
    narrativeMode: 'reality',
    status: 'superseded'
  })
  insertFact(sqlite, {
    id: 'fact-1',
    subjectId: 'entity-hero',
    predicate: 'has_ability',
    objectId: null,
    valueJson: JSON.stringify('星辉'),
    validFromTick: 1,
    validToTick: null,
    assertedInChapterId: 'chapter-1',
    revealedInOrder: 2,
    sourceQuote: '他听见星辉低语。',
    truthStatus: 'true',
    narrativeMode: 'reality',
    status: 'active'
  })
  insertFact(sqlite, {
    id: 'fact-2',
    subjectId: 'entity-hero',
    predicate: 'located_at',
    objectId: 'entity-loc',
    valueJson: null,
    validFromTick: null,
    validToTick: null,
    assertedInChapterId: 'chapter-1',
    revealedInOrder: 1,
    sourceQuote: null,
    truthStatus: 'true',
    narrativeMode: 'flashback',
    status: 'active'
  })

  insertForeshadow(sqlite, {
    id: 'f-resolved',
    title: '影子的真名',
    description: '影子最终说出真名。',
    status: 'resolved',
    plantedChapterId: 'chapter-1',
    resolvedChapterId: 'chapter-2',
    dueByChapterId: 'chapter-2',
    setupQuote: '影子开口了。',
    payoffQuote: '他叫林昼。',
    createdAt: LATER_TIME
  })
  insertForeshadow(sqlite, {
    id: 'f-open',
    title: '沉星城的钟声',
    description: null,
    status: 'open',
    plantedChapterId: 'chapter-2',
    resolvedChapterId: null,
    dueByChapterId: null,
    setupQuote: null,
    payoffQuote: null,
    createdAt: BASE_TIME
  })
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

async function readJsonFile(dir: string, name: string): Promise<unknown> {
  return JSON.parse(await readFile(join(dir, name), 'utf8')) as unknown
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
  if (!entry) {
    throw new Error(`Missing ZIP entry ${name}`)
  }
  return entry.data.toString('utf8')
}

async function captureExportError(promise: Promise<unknown>): Promise<AppError> {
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

const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

describe('ExportService', () => {
  it('writes markdown manuscript files, manifest, and a done ledger row', async () => {
    const fixture = createFixture()
    const result = await fixture.service.exportSnapshot({ format: 'markdown' })

    expect(ExportResultViewSchema.parse(result)).toEqual(result)
    expect(result.format).toBe('markdown')
    expect(result.status).toBe('done')
    expect(result.id).not.toBe('')
    expect(dirname(result.path)).toBe(join(fixture.projectFolder, 'exports'))
    expect(Number.isNaN(Date.parse(result.createdAt))).toBe(false)

    expect(await listRelativeFiles(result.path)).toEqual([
      'manifest.json',
      'manuscript/001-第一章 雨夜.md',
      'manuscript/002-第二章 无光之城.md'
    ])

    const firstBody = await readFile(
      join(result.path, 'manuscript', '001-第一章 雨夜.md'),
      'utf8'
    )
    expect(firstBody).toBe('雨夜降临。\n\n## 第一节\n\n影子开口了。  \n')
    expect(firstBody).not.toContain('旧定稿正文')
    expect(
      await readFile(join(result.path, 'manuscript', '002-第二章 无光之城.md'), 'utf8')
    ).toBe('第二章正文。\n')
    expect(existsSync(join(result.path, 'manuscript', '003-第三章 草稿.md'))).toBe(false)

    const manifestRaw = await readFile(join(result.path, 'manifest.json'), 'utf8')
    const manifest = JSON.parse(manifestRaw) as {
      schemaVersion: number
      projectId: string
      title: string
      format: string
      exportedAt: string
      chapters: { order: number; title: string; file: string; wordCount: number }[]
      files: string[]
    }
    expect(manifest.exportedAt).toMatch(ISO_PATTERN)
    const expectedManifest = {
      schemaVersion: 1,
      projectId: fixture.projectId,
      title: '星海拾遗',
      format: 'markdown',
      exportedAt: manifest.exportedAt,
      chapters: [
        {
          order: 1,
          title: '第一章 雨夜',
          file: 'manuscript/001-第一章 雨夜.md',
          wordCount: 42
        },
        {
          order: 2,
          title: '第二章 无光之城',
          file: 'manuscript/002-第二章 无光之城.md',
          wordCount: 20
        }
      ],
      files: [
        'manifest.json',
        'manuscript/001-第一章 雨夜.md',
        'manuscript/002-第二章 无光之城.md'
      ]
    }
    expect(manifest).toEqual(expectedManifest)
    expect(manifestRaw).toBe(`${JSON.stringify(expectedManifest, null, 2)}\n`)

    const rows = fixture.exportsRepo.list(fixture.projectId)
    expect(rows).toEqual([
      {
        id: result.id,
        projectId: fixture.projectId,
        format: 'markdown',
        path: result.path,
        status: 'done',
        error: null,
        createdAt: result.createdAt
      }
    ])
    expect(ExportRecordViewSchema.parse(rows[0])).toEqual(rows[0])
  })

  it('writes json snapshot files, manifest, and a done ledger row', async () => {
    const fixture = createFixture()
    const result = await fixture.service.exportSnapshot({ format: 'json' })

    expect(result.format).toBe('json')
    expect(result.status).toBe('done')
    expect(dirname(result.path)).toBe(join(fixture.projectFolder, 'exports'))

    expect(await listRelativeFiles(result.path)).toEqual([
      'bible.json',
      'facts.jsonl',
      'foreshadows.json',
      'manifest.json',
      'plan.json',
      'summaries.json'
    ])

    const expectedBible = {
      entities: [
        {
          id: 'entity-hero',
          type: 'character',
          name: '林昼',
          aliases: ['影子少年'],
          summary: '失忆少年',
          status: 'active'
        },
        {
          id: 'entity-loc',
          type: 'location',
          name: '沉星城',
          aliases: [],
          summary: '无光之城',
          status: 'active'
        }
      ],
      bibleEntries: [
        {
          id: 'bible-1',
          entityId: 'entity-hero',
          kind: 'trait',
          title: '主角特质',
          content: '能听见影子说话。',
          status: 'active'
        },
        {
          id: 'bible-2',
          entityId: null,
          kind: 'rule',
          title: '',
          content: '影子在暗处才能开口。',
          status: 'active'
        }
      ],
      anchors: [
        {
          id: 'anchor-1',
          title: '雨夜初遇',
          description: '少年第一次听见影子开口。',
          type: 'event',
          hardness: 'must',
          status: 'achieved',
          approvedAt: LATER_TIME
        }
      ]
    }
    const bibleRaw = await readFile(join(result.path, 'bible.json'), 'utf8')
    expect(await readJsonFile(result.path, 'bible.json')).toEqual(expectedBible)
    expect(bibleRaw).toBe(`${JSON.stringify(expectedBible, null, 2)}\n`)

    const expectedPlan = {
      volumes: [
        { id: 'volume-1', title: '第一卷 启程', order: 1, summary: '启程摘要。' }
      ],
      planItems: [
        {
          id: 'volume-1',
          parentId: null,
          level: 'volume',
          order: 1,
          title: '第一卷 启程',
          summary: '启程。',
          beats: ['启程'],
          status: 'approved'
        },
        {
          id: 'chapter-1',
          parentId: 'volume-1',
          level: 'chapter',
          order: 1,
          title: '第一章 雨夜',
          summary: '雨夜相遇。',
          beats: ['相遇', '影子开口'],
          status: 'approved'
        },
        {
          id: 'chapter-2',
          parentId: 'volume-1',
          level: 'chapter',
          order: 2,
          title: '第二章 无光之城',
          summary: null,
          beats: [],
          status: 'approved'
        },
        {
          id: 'chapter-3',
          parentId: 'volume-1',
          level: 'chapter',
          order: 3,
          title: '第三章 草稿',
          summary: null,
          beats: [],
          status: 'approved'
        }
      ]
    }
    const planRaw = await readFile(join(result.path, 'plan.json'), 'utf8')
    expect(await readJsonFile(result.path, 'plan.json')).toEqual(expectedPlan)
    expect(planRaw).toBe(`${JSON.stringify(expectedPlan, null, 2)}\n`)

    const expectedFacts = [
      {
        id: 'fact-2',
        subjectId: 'entity-hero',
        predicate: 'located_at',
        objectId: 'entity-loc',
        value: null,
        truthStatus: 'true',
        narrativeMode: 'flashback',
        validFromTick: null,
        validToTick: null,
        assertedInChapterId: 'chapter-1',
        revealedInOrder: 1,
        sourceQuote: null
      },
      {
        id: 'fact-1',
        subjectId: 'entity-hero',
        predicate: 'has_ability',
        objectId: null,
        value: '星辉',
        truthStatus: 'true',
        narrativeMode: 'reality',
        validFromTick: 1,
        validToTick: null,
        assertedInChapterId: 'chapter-1',
        revealedInOrder: 2,
        sourceQuote: '他听见星辉低语。'
      }
    ]
    const factsRaw = await readFile(join(result.path, 'facts.jsonl'), 'utf8')
    expect(factsRaw).toBe(`${expectedFacts.map((fact) => JSON.stringify(fact)).join('\n')}\n`)
    expect(
      factsRaw
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line) as unknown)
    ).toEqual(expectedFacts)
    expect(factsRaw).not.toContain('旧事实')

    const expectedForeshadows = {
      foreshadows: [
        {
          id: 'f-open',
          title: '沉星城的钟声',
          description: null,
          status: 'open',
          plantedChapterId: 'chapter-2',
          resolvedChapterId: null,
          dueByChapterId: null,
          setupQuote: null,
          payoffQuote: null
        },
        {
          id: 'f-resolved',
          title: '影子的真名',
          description: '影子最终说出真名。',
          status: 'resolved',
          plantedChapterId: 'chapter-1',
          resolvedChapterId: 'chapter-2',
          dueByChapterId: 'chapter-2',
          setupQuote: '影子开口了。',
          payoffQuote: '他叫林昼。'
        }
      ]
    }
    const foreshadowsRaw = await readFile(join(result.path, 'foreshadows.json'), 'utf8')
    expect(await readJsonFile(result.path, 'foreshadows.json')).toEqual(expectedForeshadows)
    expect(foreshadowsRaw).toBe(`${JSON.stringify(expectedForeshadows, null, 2)}\n`)

    const expectedSummaries = {
      summaries: [
        {
          chapterId: 'chapter-1',
          order: 1,
          title: '第一章 雨夜',
          content: '第一章摘要。',
          version: 2
        },
        {
          chapterId: 'chapter-2',
          order: 2,
          title: '第二章 无光之城',
          content: '第二章摘要。',
          version: 1
        }
      ]
    }
    const summariesRaw = await readFile(join(result.path, 'summaries.json'), 'utf8')
    expect(await readJsonFile(result.path, 'summaries.json')).toEqual(expectedSummaries)
    expect(summariesRaw).toBe(`${JSON.stringify(expectedSummaries, null, 2)}\n`)

    const manifestRaw = await readFile(join(result.path, 'manifest.json'), 'utf8')
    const manifest = JSON.parse(manifestRaw) as {
      schemaVersion: number
      projectId: string
      title: string
      format: string
      exportedAt: string
      files: string[]
    }
    expect(manifest.exportedAt).toMatch(ISO_PATTERN)
    const expectedManifest = {
      schemaVersion: 1,
      projectId: fixture.projectId,
      title: '星海拾遗',
      format: 'json',
      exportedAt: manifest.exportedAt,
      files: [
        'bible.json',
        'facts.jsonl',
        'foreshadows.json',
        'manifest.json',
        'plan.json',
        'summaries.json'
      ]
    }
    expect(manifest).toEqual(expectedManifest)
    expect(manifestRaw).toBe(`${JSON.stringify(expectedManifest, null, 2)}\n`)

    const rows = fixture.exportsRepo.list(fixture.projectId)
    expect(rows).toMatchObject([
      {
        id: result.id,
        projectId: fixture.projectId,
        format: 'json',
        path: result.path,
        status: 'done',
        error: null,
        createdAt: result.createdAt
      }
    ])
  })

  it('writes a docx book, manifest, and a done ledger row', async () => {
    const fixture = createFixture()
    const result = await fixture.service.exportSnapshot({ format: 'docx' })

    expect(ExportResultViewSchema.parse(result)).toEqual(result)
    expect(result.format).toBe('docx')
    expect(result.status).toBe('done')
    expect(dirname(result.path)).toBe(join(fixture.projectFolder, 'exports'))
    expect(Number.isNaN(Date.parse(result.createdAt))).toBe(false)
    expect(existsSync(result.path)).toBe(true)

    expect(await listRelativeFiles(result.path)).toEqual([
      'manifest.json',
      '星海拾遗.docx'
    ])

    const manifestRaw = await readFile(join(result.path, 'manifest.json'), 'utf8')
    const manifest = JSON.parse(manifestRaw) as {
      schemaVersion: number
      projectId: string
      title: string
      format: string
      exportedAt: string
      files: string[]
    }
    expect(manifest.exportedAt).toMatch(ISO_PATTERN)
    const expectedManifest = {
      schemaVersion: 1,
      projectId: fixture.projectId,
      title: '星海拾遗',
      format: 'docx',
      exportedAt: manifest.exportedAt,
      files: ['manifest.json', '星海拾遗.docx']
    }
    expect(manifest).toEqual(expectedManifest)
    expect(manifestRaw).toBe(`${JSON.stringify(expectedManifest, null, 2)}\n`)

    const book = await readFile(join(result.path, '星海拾遗.docx'))
    expect(book.subarray(0, 2).toString('latin1')).toBe('PK')
    const entries = readZipEntries(book)
    expect(entries.map((entry) => entry.name)).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/document.xml'
    ])
    expect(zipEntryText(entries, '[Content_Types].xml')).toContain(
      '/word/document.xml'
    )
    expect(zipEntryText(entries, '_rels/.rels')).toContain(
      'Target="word/document.xml"'
    )
    const document = zipEntryText(entries, 'word/document.xml')
    expect(document).toContain('星海拾遗')
    expect(document).toContain('第 1 章 第一章 雨夜')
    expect(document).toContain('雨夜降临。')
    expect(document).toContain('## 第一节')
    expect(document).toContain('影子开口了。')
    expect(document).toContain('第 2 章 第二章 无光之城')
    expect(document).toContain('第二章正文。')
    for (const excluded of [
      '旧定稿正文',
      '草稿正文不应导出',
      '第三章 草稿',
      '草稿摘要不应导出',
      '旧事实'
    ]) {
      expect(document).not.toContain(excluded)
    }

    const rows = fixture.exportsRepo.list(fixture.projectId)
    expect(rows).toEqual([
      {
        id: result.id,
        projectId: fixture.projectId,
        format: 'docx',
        path: result.path,
        status: 'done',
        error: null,
        createdAt: result.createdAt
      }
    ])
    expect(ExportRecordViewSchema.parse(rows[0])).toEqual(rows[0])
  })

  it('writes an epub book, manifest, and a done ledger row', async () => {
    const fixture = createFixture()
    const result = await fixture.service.exportSnapshot({ format: 'epub' })

    expect(ExportResultViewSchema.parse(result)).toEqual(result)
    expect(result.format).toBe('epub')
    expect(result.status).toBe('done')
    expect(dirname(result.path)).toBe(join(fixture.projectFolder, 'exports'))
    expect(Number.isNaN(Date.parse(result.createdAt))).toBe(false)
    expect(existsSync(result.path)).toBe(true)

    expect(await listRelativeFiles(result.path)).toEqual([
      'manifest.json',
      '星海拾遗.epub'
    ])

    const manifestRaw = await readFile(join(result.path, 'manifest.json'), 'utf8')
    const manifest = JSON.parse(manifestRaw) as {
      schemaVersion: number
      projectId: string
      title: string
      format: string
      exportedAt: string
      files: string[]
    }
    expect(manifest.exportedAt).toMatch(ISO_PATTERN)
    const expectedManifest = {
      schemaVersion: 1,
      projectId: fixture.projectId,
      title: '星海拾遗',
      format: 'epub',
      exportedAt: manifest.exportedAt,
      files: ['manifest.json', '星海拾遗.epub']
    }
    expect(manifest).toEqual(expectedManifest)
    expect(manifestRaw).toBe(`${JSON.stringify(expectedManifest, null, 2)}\n`)

    const book = await readFile(join(result.path, '星海拾遗.epub'))
    expect(book.subarray(0, 2).toString('latin1')).toBe('PK')
    const entries = readZipEntries(book)
    expect(entries.map((entry) => entry.name)).toEqual([
      'mimetype',
      'META-INF/container.xml',
      'OEBPS/content.opf',
      'OEBPS/nav.xhtml',
      'OEBPS/styles.css',
      'OEBPS/chapter-001.xhtml',
      'OEBPS/chapter-002.xhtml'
    ])
    expect(entries[0]).toMatchObject({ name: 'mimetype', method: 0 })
    expect(entries[0]!.data.toString('utf8')).toBe('application/epub+zip')
    expect(zipEntryText(entries, 'META-INF/container.xml')).toContain(
      'full-path="OEBPS/content.opf"'
    )

    const opf = zipEntryText(entries, 'OEBPS/content.opf')
    expect(opf).toContain(
      `<dc:identifier id="book-id">urn:novel-studio:${fixture.projectId}</dc:identifier>`
    )
    expect(opf).toContain('<dc:title>星海拾遗</dc:title>')
    expect(opf).toContain('<dc:language>zh-CN</dc:language>')
    expect(opf).toContain(
      `<meta property="dcterms:modified">${manifest.exportedAt.slice(0, 19)}Z</meta>`
    )
    expect(opf).toContain('id="chapter-001" href="chapter-001.xhtml"')
    expect(opf).toContain('id="chapter-002" href="chapter-002.xhtml"')

    const nav = zipEntryText(entries, 'OEBPS/nav.xhtml')
    expect(nav).toContain('<a href="chapter-001.xhtml">第一章 雨夜</a>')
    expect(nav).toContain('<a href="chapter-002.xhtml">第二章 无光之城</a>')

    const chapter1 = zipEntryText(entries, 'OEBPS/chapter-001.xhtml')
    expect(chapter1).toContain('<h1>第 1 章 · 第一章 雨夜</h1>')
    expect(chapter1).toContain('<p>雨夜降临。</p>')
    expect(chapter1).toContain('<p>## 第一节</p>')
    expect(chapter1).toContain('<p>影子开口了。  </p>')
    const chapter2 = zipEntryText(entries, 'OEBPS/chapter-002.xhtml')
    expect(chapter2).toContain('<h1>第 2 章 · 第二章 无光之城</h1>')
    expect(chapter2).toContain('<p>第二章正文。</p>')

    const allText = entries.map((entry) => entry.data.toString('utf8')).join('\n')
    for (const excluded of [
      '旧定稿正文',
      '草稿正文不应导出',
      '第三章 草稿',
      '草稿摘要不应导出',
      '旧事实'
    ]) {
      expect(allText).not.toContain(excluded)
    }

    const rows = fixture.exportsRepo.list(fixture.projectId)
    expect(rows).toEqual([
      {
        id: result.id,
        projectId: fixture.projectId,
        format: 'epub',
        path: result.path,
        status: 'done',
        error: null,
        createdAt: result.createdAt
      }
    ])
    expect(ExportRecordViewSchema.parse(rows[0])).toEqual(rows[0])
  })

  it('writes a pdf book with embedded font, manifest, and a done ledger row', async () => {
    const fixture = createFixture()
    const result = await fixture.service.exportSnapshot({ format: 'pdf' })

    expect(ExportResultViewSchema.parse(result)).toEqual(result)
    expect(result.format).toBe('pdf')
    expect(result.status).toBe('done')
    expect(dirname(result.path)).toBe(join(fixture.projectFolder, 'exports'))
    expect(Number.isNaN(Date.parse(result.createdAt))).toBe(false)
    expect(existsSync(result.path)).toBe(true)

    expect(await listRelativeFiles(result.path)).toEqual([
      'manifest.json',
      '星海拾遗.pdf'
    ])

    const manifestRaw = await readFile(join(result.path, 'manifest.json'), 'utf8')
    const manifest = JSON.parse(manifestRaw) as {
      schemaVersion: number
      projectId: string
      title: string
      format: string
      exportedAt: string
      files: string[]
    }
    expect(manifest.exportedAt).toMatch(ISO_PATTERN)
    const expectedManifest = {
      schemaVersion: 1,
      projectId: fixture.projectId,
      title: '星海拾遗',
      format: 'pdf',
      exportedAt: manifest.exportedAt,
      files: ['manifest.json', '星海拾遗.pdf'],
      pdfLayout: { paper: 'A4', orientation: 'portrait', bodyFontSize: 12, marginX: 64, marginY: 72 }
    }
    expect(manifest).toEqual(expectedManifest)
    expect(manifestRaw).toBe(`${JSON.stringify(expectedManifest, null, 2)}\n`)

    const book = await readFile(join(result.path, '星海拾遗.pdf'))
    expect(book.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')
    const normalizedText = decodePdfTextForTest(book).replace(/\s+/g, '')
    expect(normalizedText).toContain('星海拾遗')
    expect(normalizedText).toContain('第1章第一章雨夜')
    expect(normalizedText).toContain('雨夜降临。')
    expect(normalizedText).toContain('##第一节')
    expect(normalizedText).toContain('影子开口了。')
    expect(normalizedText).toContain('第2章第二章无光之城')
    expect(normalizedText).toContain('第二章正文。')
    for (const excluded of [
      '旧定稿正文',
      '草稿正文不应导出',
      '第三章 草稿',
      '草稿摘要不应导出',
      '旧事实'
    ]) {
      expect(normalizedText).not.toContain(excluded.replace(/\s+/g, ''))
    }

    const rows = fixture.exportsRepo.list(fixture.projectId)
    expect(rows).toEqual([
      {
        id: result.id,
        projectId: fixture.projectId,
        format: 'pdf',
        path: result.path,
        status: 'done',
        error: null,
        createdAt: result.createdAt
      }
    ])
    expect(ExportRecordViewSchema.parse(rows[0])).toEqual(rows[0])
  })

  it('applies custom PDF layout options and records the effective layout in the manifest', async () => {
    const fixture = createFixture()
    {
      const customLayout = {
        paper: 'A5' as const,
        orientation: 'landscape' as const,
        bodyFontSize: 16,
        marginX: 40,
        marginY: 40
      }
      const defaultResult = await fixture.service.exportSnapshot({ format: 'pdf' })
      const customResult = await fixture.service.exportSnapshot({
        format: 'pdf',
        pdfLayout: customLayout
      })

      const defaultManifest = JSON.parse(
        await readFile(join(defaultResult.path, 'manifest.json'), 'utf8')
      ) as { pdfLayout: unknown }
      const customManifest = JSON.parse(
        await readFile(join(customResult.path, 'manifest.json'), 'utf8')
      ) as { format: string; pdfLayout: unknown }
      expect(defaultManifest.pdfLayout).toEqual({
        paper: 'A4',
        orientation: 'portrait',
        bodyFontSize: 12,
        marginX: 64,
        marginY: 72
      })
      expect(customManifest.format).toBe('pdf')
      expect(customManifest.pdfLayout).toEqual(customLayout)

      const defaultBook = await readFile(join(defaultResult.path, '星海拾遗.pdf'))
      const customBook = await readFile(join(customResult.path, '星海拾遗.pdf'))
      expect(customBook.equals(defaultBook)).toBe(false)
      expect(customBook.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')
      expect(decodePdfTextForTest(customBook).replace(/\s+/g, '')).toBe(
        decodePdfTextForTest(defaultBook).replace(/\s+/g, '')
      )
    }
  })

  it('rejects invalid PDF layout options before creating a ledger row or directory', async () => {
    const fixture = createFixture()
    {
      const invalidLayouts = [
        { bodyFontSize: 9, marginX: 64, marginY: 72 },
        { bodyFontSize: 19, marginX: 64, marginY: 72 },
        { bodyFontSize: 12.5, marginX: 64, marginY: 72 },
        { bodyFontSize: 12, marginX: 39, marginY: 72 },
        { bodyFontSize: 12, marginX: 101, marginY: 72 },
        { bodyFontSize: 12, marginX: 64, marginY: 39 },
        { bodyFontSize: 12, marginX: 64, marginY: 121 },
        { bodyFontSize: Number.NaN, marginX: 64, marginY: 72 },
        { paper: 'A3' as 'A4', bodyFontSize: 12, marginX: 64, marginY: 72 },
        { paper: 'a4' as 'A4', bodyFontSize: 12, marginX: 64, marginY: 72 },
        { orientation: 'horizontal' as 'portrait', bodyFontSize: 12, marginX: 64, marginY: 72 },
        { orientation: 'Landscape' as 'landscape', bodyFontSize: 12, marginX: 64, marginY: 72 },
        { orientation: null as unknown as 'portrait', bodyFontSize: 12, marginX: 64, marginY: 72 },
        {
          paper: 'A5' as const,
          orientation: 'diagonal' as 'landscape',
          bodyFontSize: 12,
          marginX: 64,
          marginY: 72
        }
      ]
      for (const pdfLayout of invalidLayouts) {
        const error = await captureExportError(
          fixture.service.exportSnapshot({ format: 'pdf', pdfLayout })
        )
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe('PDF 版式参数无效')
      }
      const mismatch = await captureExportError(
        fixture.service.exportSnapshot({
          format: 'markdown',
          pdfLayout: { bodyFontSize: 12, marginX: 64, marginY: 72 }
        })
      )
      expect(mismatch.code).toBe('INVALID_INPUT')
      expect(mismatch.message).toBe('PDF 版式仅适用于 PDF 导出')

      expect(fixture.exportsRepo.list(fixture.projectId)).toEqual([])
      expect(existsSync(join(fixture.projectFolder, 'exports'))).toBe(false)
    }
  })

  it('escapes XML and uses safe book filenames when exporting docx and epub', async () => {
    const fixture = createFixture({ seed: false })
    const sqlite = fixture.projectSqlite
    sqlite
      .prepare<[string, string]>('UPDATE project SET title = ? WHERE id = ?')
      .run('星海 & <拾遗>', fixture.projectId)
    insertPlanItem(sqlite, {
      id: 'chapter-special',
      order: 1,
      title: '第一章 <雨夜> & "钟声"',
      status: 'approved'
    })
    insertChapter(sqlite, {
      id: 'chapter-special',
      order: 1,
      title: '第一章 <雨夜> & "钟声"',
      status: 'canon',
      canonRevisionId: 'rev-special-canon',
      wordCount: 10
    })
    insertRevision(sqlite, {
      id: 'rev-special-canon',
      chapterId: 'chapter-special',
      contentText: "林昼 <影子> & \"低语\"\n第二行'测试'\n",
      status: 'canon'
    })

    for (const format of ['docx', 'epub'] as const) {
      const result = await fixture.service.exportSnapshot({ format })
      const bookFile = `星海 & _拾遗_.${format}`
      expect(await listRelativeFiles(result.path)).toEqual([
        'manifest.json',
        bookFile
      ])
      const manifest = (await readJsonFile(result.path, 'manifest.json')) as {
        title: string
        format: string
        files: string[]
      }
      expect(manifest).toMatchObject({
        title: '星海 & <拾遗>',
        format,
        files: ['manifest.json', bookFile]
      })
      const entries = readZipEntries(await readFile(join(result.path, bookFile)))
      if (format === 'docx') {
        const document = zipEntryText(entries, 'word/document.xml')
        expect(document).toContain('星海 &amp; &lt;拾遗&gt;')
        expect(document).toContain(
          '第 1 章 第一章 &lt;雨夜&gt; &amp; &quot;钟声&quot;'
        )
        expect(document).toContain(
          '林昼 &lt;影子&gt; &amp; &quot;低语&quot;'
        )
        expect(document).toContain('第二行&apos;测试&apos;')
        expect(document).not.toContain('<影子>')
      } else {
        const opf = zipEntryText(entries, 'OEBPS/content.opf')
        expect(opf).toContain('<dc:title>星海 &amp; &lt;拾遗&gt;</dc:title>')
        const chapter = zipEntryText(entries, 'OEBPS/chapter-001.xhtml')
        expect(chapter).toContain(
          '<h1>第 1 章 · 第一章 &lt;雨夜&gt; &amp; &quot;钟声&quot;</h1>'
        )
        expect(chapter).toContain(
          '<p>林昼 &lt;影子&gt; &amp; &quot;低语&quot;</p>'
        )
        expect(chapter).toContain('<p>第二行&apos;测试&apos;</p>')
        expect(chapter).not.toContain('<影子>')
      }
    }
  })

  it('sanitizes manuscript filenames and pads chapter orders', async () => {
    const fixture = createFixture({ seed: false })
    const sqlite = fixture.projectSqlite
    const seedCanonChapter = (input: {
      id: string
      order: number
      title: string
    }): void => {
      insertPlanItem(sqlite, {
        id: input.id,
        order: input.order,
        title: input.title,
        status: 'approved'
      })
      insertChapter(sqlite, {
        id: input.id,
        order: input.order,
        title: input.title,
        status: 'canon',
        canonRevisionId: `${input.id}-canon`,
        wordCount: input.order
      })
      insertRevision(sqlite, {
        id: `${input.id}-canon`,
        chapterId: input.id,
        contentText: `正文${input.order}`,
        status: 'canon'
      })
    }
    const longTitle = '长'.repeat(70)
    const truncatedTitle = '长'.repeat(60)
    seedCanonChapter({ id: 'chapter-12', order: 12, title: '第十二章 归来' })
    seedCanonChapter({ id: 'chapter-3', order: 3, title: '终章. .  ' })
    seedCanonChapter({ id: 'chapter-1', order: 1, title: '雨/夜: 第\u0001一章\n' })
    seedCanonChapter({ id: 'chapter-5', order: 5, title: '问?号*星"引<角>竖|线' })
    seedCanonChapter({ id: 'chapter-2', order: 2, title: '   ' })
    seedCanonChapter({ id: 'chapter-6', order: 6, title: '' })
    seedCanonChapter({ id: 'chapter-4', order: 4, title: longTitle })

    const result = await fixture.service.exportSnapshot({ format: 'markdown' })
    const expectedFiles = [
      'manifest.json',
      'manuscript/001-雨_夜_ 第_一章_.md',
      'manuscript/002-chapter-2.md',
      'manuscript/003-终章.md',
      `manuscript/004-${truncatedTitle}.md`,
      'manuscript/005-问_号_星_引_角_竖_线.md',
      'manuscript/006-chapter-6.md',
      'manuscript/012-第十二章 归来.md'
    ]
    expect(await listRelativeFiles(result.path)).toEqual(expectedFiles)
    expect(
      await readFile(join(result.path, 'manuscript', '001-雨_夜_ 第_一章_.md'), 'utf8')
    ).toBe('正文1')
    expect(
      await readFile(join(result.path, 'manuscript', '012-第十二章 归来.md'), 'utf8')
    ).toBe('正文12')

    const manifest = (await readJsonFile(result.path, 'manifest.json')) as {
      chapters: { order: number; title: string; file: string; wordCount: number }[]
      files: string[]
    }
    expect(manifest.chapters).toEqual([
      {
        order: 1,
        title: '雨/夜: 第\u0001一章\n',
        file: 'manuscript/001-雨_夜_ 第_一章_.md',
        wordCount: 1
      },
      {
        order: 2,
        title: '   ',
        file: 'manuscript/002-chapter-2.md',
        wordCount: 2
      },
      {
        order: 3,
        title: '终章. .  ',
        file: 'manuscript/003-终章.md',
        wordCount: 3
      },
      {
        order: 4,
        title: longTitle,
        file: `manuscript/004-${truncatedTitle}.md`,
        wordCount: 4
      },
      {
        order: 5,
        title: '问?号*星"引<角>竖|线',
        file: 'manuscript/005-问_号_星_引_角_竖_线.md',
        wordCount: 5
      },
      {
        order: 6,
        title: '',
        file: 'manuscript/006-chapter-6.md',
        wordCount: 6
      },
      {
        order: 12,
        title: '第十二章 归来',
        file: 'manuscript/012-第十二章 归来.md',
        wordCount: 12
      }
    ])
    expect(manifest.files).toEqual(expectedFiles)
  })

  it('blocks export when a pending blocker impact exists and calls overview once', async () => {
    const fixture = createFixture()
    insertImpactItem(fixture, { severity: 'blocker', status: 'pending' })
    const overviewSpy = vi.spyOn(fixture.impact, 'getOverview')

    const error = await captureExportError(
      fixture.service.exportSnapshot({ format: 'markdown' })
    )
    expect(error).toBeInstanceOf(AppError)
    expect(error.code).toBe('INVALID_INPUT')
    expect(error.message).toBe('存在未解决的高严重度一致性影响项，暂不能导出')
    expect(overviewSpy).toHaveBeenCalledTimes(1)
    const rows = fixture.exportsRepo.list(fixture.projectId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      projectId: fixture.projectId,
      format: 'markdown',
      status: 'error',
      error: '存在未解决的高严重度一致性影响项，暂不能导出'
    })
    expect(dirname(rows[0]!.path)).toBe(join(fixture.projectFolder, 'exports'))
    expect(existsSync(rows[0]!.path)).toBe(false)
    expect(existsSync(join(fixture.projectFolder, 'exports'))).toBe(false)
  })

  it('allows export when pending impacts are only high or below', async () => {
    const fixture = createFixture()
    insertImpactItem(fixture, { severity: 'high', status: 'pending' })
    insertImpactItem(fixture, { severity: 'medium', status: 'pending' })
    insertImpactItem(fixture, { severity: 'low', status: 'pending' })

    const result = await fixture.service.exportSnapshot({ format: 'markdown' })
    expect(result.status).toBe('done')
    expect(fixture.exportsRepo.list(fixture.projectId)).toEqual([
      expect.objectContaining({
        id: result.id,
        status: 'done',
        error: null,
        format: 'markdown',
        path: result.path
      })
    ])
  })

  it('allows export when blocker impacts are applied, dismissed, or excepted', async () => {
    const fixture = createFixture()
    insertImpactItem(fixture, { severity: 'blocker', status: 'applied' })
    insertImpactItem(fixture, { severity: 'blocker', status: 'dismissed' })
    insertImpactItem(fixture, { severity: 'blocker', status: 'exception' })
    insertImpactItem(fixture, { severity: 'high', status: 'pending' })

    const result = await fixture.service.exportSnapshot({ format: 'markdown' })
    expect(result.status).toBe('done')
    expect(fixture.exportsRepo.list(fixture.projectId)).toEqual([
      expect.objectContaining({ status: 'done', format: 'markdown' })
    ])
  })

  it('rejects unknown formats before the impact gate and ledger start', async () => {
    const fixture = createFixture()
    insertImpactItem(fixture, { severity: 'blocker', status: 'pending' })
    const overviewSpy = vi.spyOn(fixture.impact, 'getOverview')

    const error = await captureExportError(
      fixture.service.exportSnapshot({ format: 'txt' as ExportFormat })
    )
    expect(error).toBeInstanceOf(AppError)
    expect(error.code).toBe('INVALID_INPUT')
    expect(error.message).toBe('只支持导出 Markdown、JSON、DOCX、ePub 或 PDF 快照')
    expect(overviewSpy).not.toHaveBeenCalled()
    expect(fixture.exportsRepo.list()).toEqual([])
    expect(existsSync(join(fixture.projectFolder, 'exports'))).toBe(false)
  })

  it('gates docx, epub, and pdf exports on pending blockers and allows them after resolution', async () => {
    const fixture = createFixture()
    const blockerId = insertImpactItem(fixture, {
      severity: 'blocker',
      status: 'pending'
    })

    for (const format of ['docx', 'epub', 'pdf'] as const) {
      const error = await captureExportError(
        fixture.service.exportSnapshot({ format })
      )
      expect(error).toBeInstanceOf(AppError)
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('存在未解决的高严重度一致性影响项，暂不能导出')
    }
    const blockedRows = fixture.exportsRepo.list(fixture.projectId)
    expect(blockedRows).toHaveLength(3)
    expect(blockedRows.map((row) => row.format).sort()).toEqual(['docx', 'epub', 'pdf'])
    expect(
      blockedRows.every(
        (row) =>
          row.status === 'error' &&
          row.error === '存在未解决的高严重度一致性影响项，暂不能导出'
      )
    ).toBe(true)
    for (const row of blockedRows) {
      expect(existsSync(row.path)).toBe(false)
    }
    expect(existsSync(join(fixture.projectFolder, 'exports'))).toBe(false)

    fixture.projectSqlite
      .prepare<[string]>("UPDATE impact_items SET status = 'dismissed' WHERE id = ?")
      .run(blockerId)
    insertImpactItem(fixture, { severity: 'high', status: 'pending' })

    const docx = await fixture.service.exportSnapshot({ format: 'docx' })
    const epub = await fixture.service.exportSnapshot({ format: 'epub' })
    const pdf = await fixture.service.exportSnapshot({ format: 'pdf' })
    expect(docx).toMatchObject({ status: 'done', format: 'docx' })
    expect(epub).toMatchObject({ status: 'done', format: 'epub' })
    expect(pdf).toMatchObject({ status: 'done', format: 'pdf' })
    expect(existsSync(join(docx.path, '星海拾遗.docx'))).toBe(true)
    expect(existsSync(join(epub.path, '星海拾遗.epub'))).toBe(true)
    expect(existsSync(join(pdf.path, '星海拾遗.pdf'))).toBe(true)
    const doneRows = fixture.exportsRepo
      .list(fixture.projectId)
      .filter((row) => row.status === 'done')
    expect(doneRows.map((row) => row.format).sort()).toEqual(['docx', 'epub', 'pdf'])
    expect(doneRows.map((row) => row.path).sort()).toEqual(
      [docx.path, epub.path, pdf.path].sort()
    )
  })

  it('rejects export when there are no canon chapters', async () => {
    const fixture = createFixture({ seed: false })
    const sqlite = fixture.projectSqlite
    insertPlanItem(sqlite, {
      id: 'chapter-draft',
      order: 1,
      title: '草稿章',
      status: 'approved'
    })
    insertChapter(sqlite, {
      id: 'chapter-draft',
      order: 1,
      title: '草稿章',
      status: 'drafting',
      canonRevisionId: null
    })
    insertRevision(sqlite, {
      id: 'rev-draft',
      chapterId: 'chapter-draft',
      contentText: '草稿正文。',
      status: 'draft'
    })
    const overviewSpy = vi.spyOn(fixture.impact, 'getOverview')

    const error = await captureExportError(
      fixture.service.exportSnapshot({ format: 'markdown' })
    )
    expect(error).toBeInstanceOf(AppError)
    expect(error.code).toBe('INVALID_INPUT')
    expect(error.message).toBe('没有可导出的已定稿章节')
    expect(overviewSpy).toHaveBeenCalledTimes(1)
    const rows = fixture.exportsRepo.list()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      format: 'markdown',
      status: 'error',
      error: '没有可导出的已定稿章节'
    })
    expect(existsSync(rows[0]!.path)).toBe(false)
    expect(existsSync(join(fixture.projectFolder, 'exports'))).toBe(false)
  })

  it('filters the export ledger by project', async () => {
    const fixture = createFixture()
    const result = await fixture.service.exportSnapshot({ format: 'markdown' })
    const otherProjectId = 'project-2'
    insertLibraryProject(
      fixture.librarySqlite,
      otherProjectId,
      '另一个项目',
      join(fixture.root, 'other-project')
    )
    const otherRow = fixture.exportsRepo.record({
      projectId: otherProjectId,
      format: 'json',
      path: '/exports/other',
      status: 'done'
    })

    expect(fixture.exportsRepo.list(fixture.projectId)).toEqual([
      expect.objectContaining({
        id: result.id,
        projectId: fixture.projectId,
        status: 'done',
        path: result.path
      })
    ])
    expect(fixture.exportsRepo.list(otherProjectId)).toEqual([otherRow])
    expect(fixture.exportsRepo.list().map((row) => row.id).sort()).toEqual(
      [result.id, otherRow.id].sort()
    )
  })

  it('records an error row and throws INTERNAL when the exports folder cannot be created', async () => {
    const fixture = createFixture()
    const exportsPath = join(fixture.projectFolder, 'exports')
    writeFileSync(exportsPath, '不是目录')

    const error = await captureExportError(
      fixture.service.exportSnapshot({ format: 'markdown' })
    )
    expect(error).toBeInstanceOf(AppError)
    expect(error.code).toBe('INTERNAL')
    expect(error.message).toBe('导出失败，请稍后重试')

    const rows = fixture.exportsRepo.list(fixture.projectId)
    expect(rows).toHaveLength(1)
    const row = rows[0]
    expect(row.format).toBe('markdown')
    expect(row.status).toBe('error')
    expect(typeof row.error).toBe('string')
    expect(row.error).not.toBe('')
    expect(dirname(row.path)).toBe(exportsPath)
    expect(existsSync(row.path)).toBe(false)
    expect(lstatSync(exportsPath).isFile()).toBe(true)
  })

  it('records the font discovery error and throws INTERNAL when no PDF font is available', async () => {
    const fixture = createFixture({
      loadPdfFont: () => {
        throw new AppError('INVALID_INPUT', PDF_FONT_NOT_FOUND_MESSAGE)
      }
    })

    const error = await captureExportError(
      fixture.service.exportSnapshot({ format: 'pdf' })
    )
    expect(error).toBeInstanceOf(AppError)
    expect(error.code).toBe('INTERNAL')
    expect(error.message).toBe('导出失败，请稍后重试')

    const rows = fixture.exportsRepo.list(fixture.projectId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      format: 'pdf',
      status: 'error',
      error: PDF_FONT_NOT_FOUND_MESSAGE
    })
    expect(existsSync(rows[0]!.path)).toBe(false)
    expect(existsSync(join(fixture.projectFolder, 'exports'))).toBe(false)
  })

  it('still throws the typed INTERNAL error when recording the failure row fails', async () => {
    const fixture = createFixture()
    writeFileSync(join(fixture.projectFolder, 'exports'), '不是目录')
    vi.spyOn(fixture.exportsRepo, 'finish').mockImplementation(() => {
      throw new Error('library unavailable')
    })

    const error = await captureExportError(
      fixture.service.exportSnapshot({ format: 'json' })
    )
    expect(error).toBeInstanceOf(AppError)
    expect(error.code).toBe('INTERNAL')
    expect(error.message).toBe('导出失败，请稍后重试')
    const rows = fixture.exportsRepo.list(fixture.projectId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: 'running', error: null })
  })

  it('inserts a running row before collection and finishes it done', async () => {
    const fixture = createFixture()
    const observed: string[] = []
    const collect = fixture.repo.collectSnapshot.bind(fixture.repo)
    vi.spyOn(fixture.repo, 'collectSnapshot').mockImplementation(() => {
      observed.push(...fixture.exportsRepo.list(fixture.projectId).map((row) => row.status))
      return collect()
    })

    const result = await fixture.service.exportSnapshot({ format: 'markdown' })

    expect(observed).toEqual(['running'])
    expect(fixture.exportsRepo.list(fixture.projectId)).toEqual([
      {
        id: result.id,
        projectId: fixture.projectId,
        format: 'markdown',
        path: result.path,
        status: 'done',
        error: null,
        createdAt: result.createdAt
      }
    ])
  })

  it('records an error row and throws INTERNAL when snapshot collection fails', async () => {
    const fixture = createFixture()
    fixture.projectSqlite
      .prepare(
        "UPDATE chapters SET canon_revision_id = 'missing-revision' WHERE id = 'chapter-1'"
      )
      .run()

    const error = await captureExportError(
      fixture.service.exportSnapshot({ format: 'markdown' })
    )
    expect(error).toBeInstanceOf(AppError)
    expect(error.code).toBe('INTERNAL')
    expect(error.message).toBe('导出失败，请稍后重试')

    const rows = fixture.exportsRepo.list(fixture.projectId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      format: 'markdown',
      status: 'error',
      error: '定稿章节缺少定稿正文'
    })
    expect(existsSync(rows[0]!.path)).toBe(false)
    expect(existsSync(join(fixture.projectFolder, 'exports'))).toBe(false)
  })

  it('cleans up the written directory and records an error row when the done ledger update fails', async () => {
    const fixture = createFixture()
    const originalFinish = fixture.exportsRepo.finish.bind(fixture.exportsRepo)
    const finishSpy = vi
      .spyOn(fixture.exportsRepo, 'finish')
      .mockImplementation((id, input) => {
        if (input.status === 'done') {
          throw new Error('library locked')
        }
        originalFinish(id, input)
      })

    const error = await captureExportError(
      fixture.service.exportSnapshot({ format: 'markdown' })
    )
    expect(error).toBeInstanceOf(AppError)
    expect(error.code).toBe('INTERNAL')
    expect(error.message).toBe('导出失败，请稍后重试')

    const rows = fixture.exportsRepo.list(fixture.projectId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      format: 'markdown',
      status: 'error',
      error: 'library locked'
    })
    expect(finishSpy).toHaveBeenNthCalledWith(1, rows[0]!.id, {
      status: 'done',
      error: null
    })
    expect(finishSpy).toHaveBeenNthCalledWith(2, rows[0]!.id, {
      status: 'error',
      error: 'library locked'
    })
    expect(existsSync(rows[0]!.path)).toBe(false)
    const exportsDir = join(fixture.projectFolder, 'exports')
    expect(existsSync(exportsDir) ? await readdir(exportsDir) : []).toEqual([])
  })

  it('throws typed INTERNAL without creating a directory when the ledger cannot start', async () => {
    const fixture = createFixture()
    const startSpy = vi.spyOn(fixture.exportsRepo, 'start').mockImplementation(() => {
      throw new Error('library unavailable')
    })

    const error = await captureExportError(
      fixture.service.exportSnapshot({ format: 'markdown' })
    )
    expect(error).toBeInstanceOf(AppError)
    expect(error.code).toBe('INTERNAL')
    expect(error.message).toBe('导出失败，请稍后重试')
    expect(startSpy).toHaveBeenCalledTimes(1)
    expect(fixture.exportsRepo.list()).toEqual([])
    expect(existsSync(join(fixture.projectFolder, 'exports'))).toBe(false)
  })
})
