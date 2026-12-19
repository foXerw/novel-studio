import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { AppError, countCharacters, type AppErrorCode } from '@novel-studio/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { ProjectRegistry } from '../projects/registry'
import { PROJECT_DB_FILE } from '../projects/workspace'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ManuscriptImportService } from './manuscriptImportService'
import { DOCX_INVALID_MESSAGE } from './docxManuscript'
import { buildZip } from './zipWriter'

interface Fixture {
  root: string
  workspaceDir: string
  library: SqliteDatabase
  registry: ProjectRegistry
  service: ManuscriptImportService
  sourcesDir: string
}

interface RawLibraryRow {
  id: string
  name: string
  genre: string | null
  folder_path: string
  status: string
  word_count: number
  chapter_count: number
  last_opened_at: string | null
  created_at: string
  updated_at: string
}

interface RawAnchorRow {
  id: string
  title: string
  description: string | null
  type: string
  hardness: string
  target_chapter_start: number | null
  target_chapter_end: number | null
}

interface RawChapterDbRow {
  id: string
  volume_id: string | null
  order: number
  title: string
  status: string
  canon_revision_id: string | null
  consistency_status: string
  stale_since: string | null
  verified_ledger_version: number | null
  word_count: number
  summary_id: string | null
}

interface RawSummaryDbRow {
  id: string
  scope: string
  target_id: string
  level: number
  content: string
  source_revision_ids_json: string | null
  version: number
  status: string
  model: string | null
}

interface RawAuditDbRow {
  entity_type: string
  entity_id: string | null
  action: string
  actor: string
  before_json: string | null
  after_json: string | null
  model: string | null
  prompt_version_id: string | null
  reason: string | null
  created_at: string
}

const fixtures: Fixture[] = []

function createFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-manuscript-import-'))
  const workspaceDir = join(root, 'workspace')
  const sourcesDir = join(root, 'sources')
  mkdirSync(sourcesDir, { recursive: true })
  const library = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(library)
  const registry = new ProjectRegistry({ library, workspaceDir })
  return {
    root,
    workspaceDir,
    library,
    registry,
    service: new ManuscriptImportService({ registry }),
    sourcesDir
  }
}

function useFixture(): Fixture {
  const fixture = createFixture()
  fixtures.push(fixture)
  return fixture
}

function disposeFixture(fixture: Fixture): void {
  fixture.registry.close()
  fixture.library.close()
  rmSync(fixture.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
}

afterEach(() => {
  vi.restoreAllMocks()
  while (fixtures.length > 0) {
    disposeFixture(fixtures.pop()!)
  }
})

function writeSource(fixture: Fixture, relativePath: string, content: string): string {
  const fullPath = join(fixture.sourcesDir, relativePath)
  mkdirSync(dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, content, 'utf8')
  return fullPath
}

function writeBinarySource(fixture: Fixture, relativePath: string, content: Buffer): string {
  const fullPath = join(fixture.sourcesDir, relativePath)
  mkdirSync(dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, content)
  return fullPath
}

function docxParagraph(style: string | null, text: string): string {
  const styleXml = style === null ? '' : `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`
  return `<w:p>${styleXml}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
}

function writeDocxSource(fixture: Fixture, relativePath: string, bodyXml: string): string {
  const archive = buildZip([
    {
      path: 'word/document.xml',
      content: `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyXml}</w:body></w:document>`
    }
  ])
  return writeBinarySource(fixture, relativePath, archive)
}

function captureError(action: () => unknown): unknown {
  try {
    action()
  } catch (error) {
    return error
  }
  throw new Error('预期抛出错误，但没有抛出')
}

function expectAppError(action: () => unknown, code: AppErrorCode, message: string): void {
  const error = captureError(action)
  expect(error).toBeInstanceOf(AppError)
  expect((error as AppError).code).toBe(code)
  expect((error as AppError).message).toBe(message)
}

function readLibraryRow(library: SqliteDatabase, id: string): RawLibraryRow {
  const row = library
    .prepare<[string], RawLibraryRow>('SELECT * FROM projects WHERE id = ?')
    .get(id)
  if (row === undefined) {
    throw new Error(`缺少项目库记录：${id}`)
  }
  return row
}

function libraryProjectCount(library: SqliteDatabase): number {
  return (
    library.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM projects').get()
      ?.count ?? 0
  )
}

function workspaceEntries(workspaceDir: string): string[] {
  return existsSync(workspaceDir) ? readdirSync(workspaceDir) : []
}

function rowCount(db: SqliteDatabase, table: string): number {
  return db.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count ?? 0
}

describe('ManuscriptImportService.previewManuscript', () => {
  it('previews a Markdown file', () => {
    const fixture = useFixture()
    const path = writeSource(
      fixture,
      '星海.md',
      '# 第一章 启程\n\n第一段。\n\n## 第二章 归途\n\n第二段。'
    )

    const preview = fixture.service.previewManuscript(path)

    expect(preview).toEqual({
      suggestedTitle: '星海',
      chapters: [
        { title: '第一章 启程', wordCount: countCharacters('第一段。') },
        { title: '第二章 归途', wordCount: countCharacters('第二段。') }
      ],
      totalWords: countCharacters('第一段。') + countCharacters('第二段。'),
      sourceKind: 'file'
    })
  })

  it('previews a plain-text file with an uppercase extension', () => {
    const fixture = useFixture()
    const path = writeSource(
      fixture,
      '长夜.TXT',
      '第一章 开始\n内容一。\n\n第二章 结束\n内容二。'
    )

    const preview = fixture.service.previewManuscript(path)

    expect(preview).toEqual({
      suggestedTitle: '长夜',
      chapters: [
        { title: '第一章 开始', wordCount: countCharacters('内容一。') },
        { title: '第二章 结束', wordCount: countCharacters('内容二。') }
      ],
      totalWords: countCharacters('内容一。') + countCharacters('内容二。'),
      sourceKind: 'file'
    })
  })

  it('previews a folder of supported files sorted deterministically, ignoring nesting and other files', () => {
    const fixture = useFixture()
    writeSource(fixture, '短篇集/02-后记.md', '# 乙章\n\n乙文。')
    writeSource(fixture, '短篇集/01-开篇.markdown', '# 甲章\n\n甲文。')
    writeSource(fixture, '短篇集/03-附录.TXT', '第一章 丙\n丙文。')
    writeSource(fixture, '短篇集/notes.json', '{}')
    writeSource(fixture, '短篇集/nested/99-隐藏.md', '# 隐藏\n\n不应出现。')

    const preview = fixture.service.previewManuscript(join(fixture.sourcesDir, '短篇集'))

    expect(preview).toEqual({
      suggestedTitle: '短篇集',
      chapters: [
        { title: '甲章', wordCount: countCharacters('甲文。') },
        { title: '乙章', wordCount: countCharacters('乙文。') },
        { title: '第一章 丙', wordCount: countCharacters('丙文。') }
      ],
      totalWords:
        countCharacters('甲文。') +
        countCharacters('乙文。') +
        countCharacters('丙文。'),
      previewId: expect.any(String),
      sourceKind: 'folder'
    })
  })

  it('previews a BOM-prefixed Markdown file as a heading chapter', () => {
    const fixture = useFixture()
    const path = writeSource(fixture, '星海.md', '\uFEFF# 第一章 起点\n正文')

    expect(fixture.service.previewManuscript(path)).toEqual({
      suggestedTitle: '星海',
      chapters: [{ title: '第一章 起点', wordCount: countCharacters('正文') }],
      totalWords: countCharacters('正文'),
      sourceKind: 'file'
    })
  })

  it('previews a DOCX file with styled headings and Chinese chapter headings', () => {
    const fixture = useFixture()
    const path = writeDocxSource(
      fixture,
      '星海.DOCX',
      docxParagraph('Heading1', '第一章 启程') +
        docxParagraph(null, '第一段。') +
        docxParagraph('Heading2', '归来') +
        docxParagraph(null, '第二段。') +
        docxParagraph(null, '第二章 归途') +
        docxParagraph(null, '第三段。')
    )

    const preview = fixture.service.previewManuscript(path)

    expect(preview).toEqual({
      suggestedTitle: '星海',
      chapters: [
        { title: '第一章 启程', wordCount: countCharacters('第一段。') },
        { title: '归来', wordCount: countCharacters('第二段。') },
        { title: '第二章 归途', wordCount: countCharacters('第三段。') }
      ],
      totalWords:
        countCharacters('第一段。') +
        countCharacters('第二段。') +
        countCharacters('第三段。'),
      sourceKind: 'file'
    })
  })

  it('previews a folder mixing DOCX, Markdown, and text files in file-name order', () => {
    const fixture = useFixture()
    writeSource(fixture, '合集/01-开篇.md', '# 甲章\n\n甲文。')
    writeDocxSource(
      fixture,
      '合集/02-正文.docx',
      docxParagraph('Heading1', '乙章') + docxParagraph(null, '乙文。')
    )
    writeSource(fixture, '合集/03-结尾.txt', '第一章 丙\n丙文。')

    const preview = fixture.service.previewManuscript(join(fixture.sourcesDir, '合集'))

    expect(preview).toEqual({
      suggestedTitle: '合集',
      chapters: [
        { title: '甲章', wordCount: countCharacters('甲文。') },
        { title: '乙章', wordCount: countCharacters('乙文。') },
        { title: '第一章 丙', wordCount: countCharacters('丙文。') }
      ],
      totalWords:
        countCharacters('甲文。') + countCharacters('乙文。') + countCharacters('丙文。'),
      previewId: expect.any(String),
      sourceKind: 'folder'
    })
  })

  it('treats an empty valid DOCX as empty content and rejects corrupt DOCX files', () => {
    const fixture = useFixture()
    const emptyDocx = writeDocxSource(fixture, '空.docx', '<w:p/>')
    expectAppError(
      () => fixture.service.previewManuscript(emptyDocx),
      'INVALID_INPUT',
      '手稿内容为空'
    )

    const notZip = writeBinarySource(fixture, '坏.docx', Buffer.from('nope'))
    expectAppError(
      () => fixture.service.previewManuscript(notZip),
      'INVALID_INPUT',
      DOCX_INVALID_MESSAGE
    )
    const missingDocument = writeBinarySource(
      fixture,
      '缺正文.docx',
      buildZip([{ path: 'word/styles.xml', content: '<w:styles/>' }])
    )
    expectAppError(
      () => fixture.service.previewManuscript(missingDocument),
      'INVALID_INPUT',
      DOCX_INVALID_MESSAGE
    )
  })

  it('rejects blank, missing, unsupported, and empty sources with exact messages', () => {
    const fixture = useFixture()

    expectAppError(
      () => fixture.service.previewManuscript('   '),
      'INVALID_INPUT',
      '请选择手稿文件或文件夹'
    )
    expectAppError(
      () => fixture.service.previewManuscript(''),
      'INVALID_INPUT',
      '请选择手稿文件或文件夹'
    )
    expectAppError(
      () => fixture.service.previewManuscript(join(fixture.sourcesDir, 'missing.md')),
      'NOT_FOUND',
      '手稿路径不存在'
    )

    const unsupported = writeSource(fixture, '手稿.pdf', '# 标题\n\n正文。')
    expectAppError(
      () => fixture.service.previewManuscript(unsupported),
      'INVALID_INPUT',
      '只支持 Markdown、纯文本或 DOCX 手稿'
    )

    const noSupported = join(fixture.sourcesDir, '无支持文件')
    mkdirSync(join(noSupported, 'nested'), { recursive: true })
    writeFileSync(join(noSupported, 'notes.json'), '{}', 'utf8')
    writeFileSync(join(noSupported, 'nested', 'inside.md'), '# 隐藏\n\n正文。', 'utf8')
    expectAppError(
      () => fixture.service.previewManuscript(noSupported),
      'INVALID_INPUT',
      '只支持 Markdown、纯文本或 DOCX 手稿'
    )

    const emptySources: [string, string][] = [
      ['空.md', ''],
      ['空白.md', '  \n\t\r\n'],
      ['仅标题.md', '# 标题\n\n   ']
    ]
    for (const [name, content] of emptySources) {
      const path = writeSource(fixture, name, content)
      expectAppError(
        () => fixture.service.previewManuscript(path),
        'INVALID_INPUT',
        '手稿内容为空'
      )
    }

    const emptyFolder = join(fixture.sourcesDir, '空文件夹')
    mkdirSync(emptyFolder, { recursive: true })
    writeFileSync(join(emptyFolder, '空.txt'), '\r\n\r\n', 'utf8')
    expectAppError(
      () => fixture.service.previewManuscript(emptyFolder),
      'INVALID_INPUT',
      '手稿内容为空'
    )
  })
})

describe('ManuscriptImportService.importManuscript', () => {
  it('imports canon chapters with an approved blueprint and synced counts', () => {
    const fixture = useFixture()
    const firstContent = '第一段。\n\n第二段。'
    const secondContent = '归途一。\n归途二。'
    const path = writeSource(
      fixture,
      '星海.md',
      '# 雨夜\r\n第一段。\r\n\r\n第二段。\r\n\r\n## 归途\r\n归途一。\r\n归途二。'
    )
    const totalWords = countCharacters(firstContent) + countCharacters(secondContent)

    const summary = fixture.service.importManuscript({ path })

    expect(summary.id.length).toBeGreaterThan(0)
    expect(summary).toMatchObject({
      name: '星海',
      genre: null,
      status: 'active',
      wordCount: totalWords,
      chapterCount: 2,
      lastOpenedAt: null,
      pinned: false
    })
    expect(existsSync(summary.folderPath)).toBe(true)
    expect(fixture.registry.list()).toEqual([summary])
    expect(readLibraryRow(fixture.library, summary.id)).toMatchObject({
      name: '星海',
      genre: null,
      status: 'active',
      folder_path: summary.folderPath,
      word_count: totalWords,
      chapter_count: 2
    })

    const db = openSqlite(join(summary.folderPath, PROJECT_DB_FILE))
    try {
      const blueprints = new BlueprintRepository(db)
      const chapters = new ChapterRepository(db)

      const blueprint = blueprints.get()
      expect(blueprint).not.toBeNull()
      expect(blueprint!.approved).toBe(true)
      expect(blueprint!.premise).toBe('导入的手稿《星海》')
      expect(blueprint!.storyContract).toEqual({
        genre: '',
        tone: '',
        themes: [],
        audience: '',
        endingDirection: ''
      })
      expect(blueprint!.mustAnchorCount).toBe(1)
      expect(blueprint!.approvedMustAnchorCount).toBe(1)
      expect(blueprint!.anchors).toHaveLength(1)
      expect(blueprint!.anchors[0]).toMatchObject({
        title: '导入手稿',
        description: '手稿已作为定稿章节导入',
        type: 'event',
        hardness: 'must',
        approvedAt: expect.any(String)
      })
      const rawAnchor = db
        .prepare<[], RawAnchorRow>('SELECT * FROM anchors')
        .get()
      expect(rawAnchor).toMatchObject({
        title: '导入手稿',
        description: '手稿已作为定稿章节导入',
        type: 'event',
        hardness: 'must',
        target_chapter_start: 1,
        target_chapter_end: 2
      })

      expect(blueprint!.planItems).toHaveLength(3)
      const volumeItem = blueprint!.planItems.find((item) => item.level === 'volume')!
      expect(volumeItem).toMatchObject({
        level: 'volume',
        title: '正文',
        summary: '导入的手稿正文',
        beats: [],
        status: 'approved',
        order: 0
      })
      expect(volumeItem.parentId).toBeNull()
      const chapterItems = blueprint!.planItems.filter((item) => item.level === 'chapter')
      expect(chapterItems.map((item) => item.title)).toEqual(['雨夜', '归途'])
      for (const [index, item] of chapterItems.entries()) {
        expect(item).toMatchObject({
          level: 'chapter',
          summary: '',
          beats: [],
          status: 'approved',
          order: index
        })
        expect(item.parentId).toBe(volumeItem.id)
      }
      const rawPlanItems = db
        .prepare<[], { status: string; approved_at: string | null }>(
          'SELECT status, approved_at FROM plan_items ORDER BY rowid'
        )
        .all()
      expect(rawPlanItems).toHaveLength(3)
      for (const rawItem of rawPlanItems) {
        expect(rawItem.status).toBe('approved')
        expect(rawItem.approved_at).toEqual(expect.any(String))
      }

      const rawVolumes = db
        .prepare<[], { id: string; title: string; order: number; summary: string | null }>(
          'SELECT id, title, "order", summary FROM volumes ORDER BY "order"'
        )
        .all()
      expect(rawVolumes).toHaveLength(1)
      expect(rawVolumes[0]).toMatchObject({
        id: volumeItem.id,
        title: '正文',
        order: 0,
        summary: '导入的手稿正文'
      })

      const rawChapters = db
        .prepare<[], RawChapterDbRow>('SELECT * FROM chapters ORDER BY "order"')
        .all()
      expect(rawChapters).toHaveLength(2)
      expect(
        rawChapters.map((row) => [row.order, row.title, row.status, row.volume_id])
      ).toEqual([
        [1, '雨夜', 'canon', volumeItem.id],
        [2, '归途', 'canon', volumeItem.id]
      ])

      const listed = chapters.list()
      expect(listed.map((chapter) => chapter.title)).toEqual(['雨夜', '归途'])
      expect(listed.map((chapter) => chapter.status)).toEqual(['canon', 'canon'])
      expect(listed.map((chapter) => chapter.volumeTitle)).toEqual(['正文', '正文'])
      expect(listed.map((chapter) => chapter.wordCount)).toEqual([
        countCharacters(firstContent),
        countCharacters(secondContent)
      ])

      const expected = [
        { title: '雨夜', content: firstContent, summary: '第一段。 第二段。' },
        { title: '归途', content: secondContent, summary: '归途一。 归途二。' }
      ]
      const views = listed.map((chapter) => chapters.get(chapter.id))
      for (const [index, view] of views.entries()) {
        const expectedChapter = expected[index]!
        const chapterContent = expectedChapter.content
        expect(view.chapter).toMatchObject({
          title: expectedChapter.title,
          status: 'canon',
          order: index + 1,
          volumeId: volumeItem.id,
          volumeTitle: '正文',
          consistencyStatus: 'ok',
          staleSince: null,
          verifiedLedgerVersion: 0,
          wordCount: countCharacters(chapterContent),
          summaryId: expect.any(String),
          canonRevisionId: expect.any(String)
        })
        expect(view.plan).toEqual({
          id: listed[index]!.id,
          title: expectedChapter.title,
          summary: '',
          beats: []
        })
        expect(view.revision).not.toBeNull()
        expect(view.revision).toMatchObject({
          id: view.chapter.canonRevisionId,
          chapterId: listed[index]!.id,
          revisionNo: 1,
          parentRevisionId: null,
          rootRevisionId: view.chapter.canonRevisionId,
          content: chapterContent,
          format: 'markdown',
          source: 'human',
          model: null,
          promptVersionId: null,
          status: 'canon',
          wordCount: countCharacters(chapterContent),
          diffSummary: null,
          analysisStatus: 'none',
          analysisError: null,
          createdAt: expect.any(String),
          approvedAt: expect.any(String)
        })
        expect(view.revision!.approvedAt).toBe(view.revision!.createdAt)
        expect(view.summary).toBe(expectedChapter.summary)

        expect(rawChapters.find((row) => row.id === listed[index]!.id)).toMatchObject({
          canon_revision_id: view.revision!.id,
          summary_id: view.chapter.summaryId,
          word_count: countCharacters(chapterContent),
          consistency_status: 'ok',
          stale_since: null,
          verified_ledger_version: 0
        })

        const rawSummaries = db
          .prepare<[string], RawSummaryDbRow>(
            `SELECT id, scope, target_id, level, content, source_revision_ids_json, version,
                    status, model
             FROM summaries WHERE scope = 'chapter' AND target_id = ? AND level = 1`
          )
          .all(listed[index]!.id)
        expect(rawSummaries).toHaveLength(1)
        expect(rawSummaries[0]).toMatchObject({
          id: view.chapter.summaryId,
          scope: 'chapter',
          target_id: listed[index]!.id,
          level: 1,
          content: expectedChapter.summary,
          source_revision_ids_json: JSON.stringify([view.revision!.id]),
          version: 1,
          status: 'active',
          model: null
        })
      }

      for (const table of ['facts', 'fact_reveals', 'events', 'knowledge', 'foreshadows']) {
        expect(rowCount(db, table)).toBe(0)
      }

      const auditRows = db
        .prepare<[], RawAuditDbRow>(
          `SELECT entity_type, entity_id, action, actor, before_json, after_json, model,
                  prompt_version_id, reason, created_at
           FROM audit_log ORDER BY rowid`
        )
        .all()
      const chapterAudit = auditRows.filter((row) => row.entity_type === 'chapter')
      expect(chapterAudit).toHaveLength(2)
      for (const [index, view] of views.entries()) {
        expect(
          chapterAudit.find((row) => row.entity_id === listed[index]!.id)
        ).toMatchObject({
          action: 'create',
          actor: 'user',
          before_json: null,
          after_json: JSON.stringify({
            revisionId: view.revision!.id,
            summaryId: view.chapter.summaryId
          }),
          model: null,
          prompt_version_id: null,
          reason: '导入手稿',
          created_at: view.revision!.createdAt
        })
      }

      const projectRow = db
        .prepare<[], { title: string; genre: string | null; premise: string | null; permission_mode: string; review_preset: string }>(
          'SELECT title, genre, premise, permission_mode, review_preset FROM project'
        )
        .get()!
      expect(projectRow).toMatchObject({
        title: '星海',
        genre: null,
        premise: '导入的手稿《星海》',
        permission_mode: 'director',
        review_preset: 'standard'
      })
    } finally {
      db.close()
    }

    const opened = fixture.registry.open(summary.id)
    expect(opened.id).toBe(summary.id)
    expect(opened.lastOpenedAt).not.toBeNull()
    const active = fixture.registry.getActive()
    expect(active).not.toBeNull()
    expect(new ChapterRepository(active!.db).list().map((chapter) => chapter.title)).toEqual([
      '雨夜',
      '归途'
    ])
    fixture.registry.close()
  })

  it('retains committed imports when updating the library cache fails', () => {
    const fixture = useFixture()
    const path = writeSource(fixture, '旧稿.md', '# 第一章\n\n实际内容。')
    vi.spyOn(fixture.registry, 'syncProjectSummary').mockImplementationOnce(() => { throw new Error('busy') })
    const project = fixture.service.importManuscript({ path })
    expect(fixture.registry.open(project.id)).toMatchObject({ chapterCount: 1, canonChapterCount: 1 })
    const repo = new ChapterRepository(fixture.registry.getActive()!.db)
    expect(repo.get(repo.list()[0]!.id).revision?.content).toBe('实际内容。')
  })

  it('uses natural order with a stable tie and imports the confirmed permutation', () => {
    const fixture = useFixture()
    const path = join(fixture.sourcesDir, '合集')
    for (const n of ['10', '2', '1', '02']) {
      writeSource(fixture, '合集/第' + n + '章.md', '# 标题' + n + '\n\n正文' + n)
    }
    const preview = fixture.service.previewManuscript(path)
    expect(preview.chapters.map(c => c.title)).toEqual(['标题1', '标题02', '标题2', '标题10'])
    const order = [3, 0, 1, 2]
    const input = { path, order, previewId: preview.previewId }
    expect(() => fixture.service.importManuscript({ ...input, order: [0, 1, 2, 2] })).toThrow()
    const summary = fixture.service.importManuscript(input)
    fixture.registry.open(summary.id)
    const repo = new ChapterRepository(fixture.registry.getActive()!.db)
    expect(repo.list().map(c => repo.get(c.id).revision?.content))
      .toEqual(['正文10', '正文1', '正文02', '正文2'])
    writeSource(fixture, '合集/第1章.md', '# 标题1\n\n内容1')
    expect(() => fixture.service.importManuscript(input)).toThrow(/重新解析/)
    expect(fixture.registry.list()).toHaveLength(1)
  })

  it('imports a folder of manuscripts in sorted file order', () => {
    const fixture = useFixture()
    writeSource(fixture, '合集/02-第二章.md', '# 第二章\n\n第二章正文。')
    writeSource(fixture, '合集/01-第一章.md', '# 第一章\n\n第一章正文。')
    writeSource(fixture, '合集/notes.json', '{}')

    const summary = fixture.service.importManuscript({
      path: join(fixture.sourcesDir, '合集')
    })

    expect(summary).toMatchObject({
      name: '合集',
      chapterCount: 2,
      wordCount: countCharacters('第一章正文。') + countCharacters('第二章正文。')
    })
    const db = openSqlite(join(summary.folderPath, PROJECT_DB_FILE))
    try {
      const chapters = new ChapterRepository(db)
      const listed = chapters.list()
      expect(listed.map((chapter) => chapter.title)).toEqual(['第一章', '第二章'])
      expect(listed.map((chapter) => chapter.status)).toEqual(['canon', 'canon'])
      const firstView = chapters.get(listed[0]!.id)
      expect(firstView.revision?.content).toBe('第一章正文。')
      expect(firstView.summary).toBe('第一章正文。')
    } finally {
      db.close()
    }
  })

  it('truncates deterministic summaries to 200 characters', () => {
    const fixture = useFixture()
    const body = '字'.repeat(250)
    const path = writeSource(fixture, '长章.md', `# 长章\n${body}`)

    const summary = fixture.service.importManuscript({ path })

    expect(summary).toMatchObject({ chapterCount: 1, wordCount: 250 })
    const db = openSqlite(join(summary.folderPath, PROJECT_DB_FILE))
    try {
      const chapters = new ChapterRepository(db)
      const chapter = chapters.list()[0]!
      const view = chapters.get(chapter.id)
      expect(view.revision?.content).toBe(body)
      expect(view.revision?.wordCount).toBe(250)
      expect(view.summary).toBe('字'.repeat(200))
      expect(Array.from(view.summary ?? '')).toHaveLength(200)
    } finally {
      db.close()
    }
  })

  it('applies trimmed title and genre overrides', () => {
    const fixture = useFixture()
    const path = writeSource(fixture, '草稿.md', '# 第一章\n\n正文。')

    const summary = fixture.service.importManuscript({
      path,
      title: '  我的书名  ',
      genre: '  奇幻  '
    })

    expect(summary).toMatchObject({ name: '我的书名', genre: '奇幻', chapterCount: 1 })
    expect(readLibraryRow(fixture.library, summary.id)).toMatchObject({
      name: '我的书名',
      genre: '奇幻'
    })
    const db = openSqlite(join(summary.folderPath, PROJECT_DB_FILE))
    try {
      const blueprint = new BlueprintRepository(db).get()!
      expect(blueprint.premise).toBe('导入的手稿《我的书名》')
      expect(blueprint.storyContract.genre).toBe('奇幻')
      const projectRow = db
        .prepare<[], { title: string; genre: string | null }>(
          'SELECT title, genre FROM project'
        )
        .get()!
      expect(projectRow).toEqual({ title: '我的书名', genre: '奇幻' })
    } finally {
      db.close()
    }
  })

  it('uses the suggested title and null genre for blank overrides', () => {
    const fixture = useFixture()
    const path = writeSource(fixture, '星海.md', '# 第一章\n\n正文。')

    const blank = fixture.service.importManuscript({ path, title: '   ', genre: '   ' })
    expect(blank).toMatchObject({ name: '星海', genre: null })
    expect(readLibraryRow(fixture.library, blank.id)).toMatchObject({
      name: '星海',
      genre: null
    })

    const nullGenre = fixture.service.importManuscript({ path, title: '', genre: null })
    expect(nullGenre).toMatchObject({ name: '星海', genre: null })

    const emptyGenre = fixture.service.importManuscript({ path, title: '', genre: '' })
    expect(emptyGenre).toMatchObject({ name: '星海', genre: null })
    expect(fixture.registry.list()).toHaveLength(3)
  })

  it('clamps long source names in preview and default import', () => {
    const fixture = useFixture()
    const path = writeSource(
      fixture,
      // 105 characters, under the 255-byte UTF-8 filename limit on Linux.
      `${'长a'.repeat(52)}尾.md`,
      '# 第一章 起点\n正文'
    )

    const preview = fixture.service.previewManuscript(path)
    expect(preview.suggestedTitle).toBe('长a'.repeat(50))
    expect(preview.suggestedTitle.length).toBe(100)

    const summary = fixture.service.importManuscript({ path })
    expect(summary.name).toBe('长a'.repeat(50))
    expect(fixture.registry.list()).toHaveLength(1)
  })

  it('validates path, title, and genre limits with exact copy and creates nothing', () => {
    const fixture = useFixture()
    const longPath = 'a'.repeat(4097)
    expectAppError(
      () => fixture.service.previewManuscript(longPath),
      'INVALID_INPUT',
      '路径不能超过 4096 个字符'
    )
    expectAppError(
      () => fixture.service.importManuscript({ path: longPath }),
      'INVALID_INPUT',
      '路径不能超过 4096 个字符'
    )

    const path = writeSource(fixture, '星海.md', '# 第一章\n\n正文。')
    expectAppError(
      () => fixture.service.importManuscript({ path, title: '题'.repeat(101) }),
      'INVALID_INPUT',
      '项目标题不能超过 100 字'
    )
    expectAppError(
      () => fixture.service.importManuscript({ path, genre: '类'.repeat(51) }),
      'INVALID_INPUT',
      '类型不能超过 50 字'
    )

    expect(fixture.registry.list()).toEqual([])
    expect(libraryProjectCount(fixture.library)).toBe(0)
    expect(workspaceEntries(fixture.workspaceDir)).toEqual([])

    const atLimit = fixture.service.importManuscript({
      path,
      title: `  ${'题'.repeat(100)}  `,
      genre: `  ${'类'.repeat(50)}  `
    })
    expect(atLimit).toMatchObject({
      name: '题'.repeat(100),
      genre: '类'.repeat(50)
    })
  })

  it('rejects invalid UTF-8 manuscript files and folders without creating a project', () => {
    const fixture = useFixture()
    const invalidFile = join(fixture.sourcesDir, 'gbk.md')
    writeFileSync(invalidFile, Buffer.from([0xff, 0xfe, 0x61]))
    expectAppError(
      () => fixture.service.previewManuscript(invalidFile),
      'INVALID_INPUT',
      '手稿文件不是有效的 UTF-8 编码'
    )
    expectAppError(
      () => fixture.service.importManuscript({ path: invalidFile }),
      'INVALID_INPUT',
      '手稿文件不是有效的 UTF-8 编码'
    )

    const invalidFolder = join(fixture.sourcesDir, '混合编码')
    mkdirSync(invalidFolder, { recursive: true })
    writeFileSync(join(invalidFolder, '01-正常.md'), '# 第一章\n\n正文。', 'utf8')
    writeFileSync(
      join(invalidFolder, '02-GBK.txt'),
      Buffer.from([0xd6, 0xd0, 0xce, 0xc4])
    )
    expectAppError(
      () => fixture.service.previewManuscript(invalidFolder),
      'INVALID_INPUT',
      '手稿文件不是有效的 UTF-8 编码'
    )
    expectAppError(
      () => fixture.service.importManuscript({ path: invalidFolder }),
      'INVALID_INPUT',
      '手稿文件不是有效的 UTF-8 编码'
    )

    expect(fixture.registry.list()).toEqual([])
    expect(libraryProjectCount(fixture.library)).toBe(0)
    expect(workspaceEntries(fixture.workspaceDir)).toEqual([])
  })

  it('discards the created project when canon import fails', () => {
    const fixture = useFixture()
    const path = writeSource(fixture, '星海.md', '# 第一章\n\n正文。')
    const spy = vi
      .spyOn(ChapterRepository.prototype, 'importCanonChapters')
      .mockImplementationOnce(() => {
        throw new AppError('INTERNAL', 'boom')
      })

    try {
      expectAppError(
        () => fixture.service.importManuscript({ path }),
        'INTERNAL',
        'boom'
      )
      expect(spy).toHaveBeenCalledTimes(1)
      expect(fixture.registry.list()).toEqual([])
      expect(libraryProjectCount(fixture.library)).toBe(0)
      expect(workspaceEntries(fixture.workspaceDir)).toEqual([])
    } finally {
      spy.mockRestore()
    }
  })

  it('imports a DOCX manuscript with canon chapters and synced counts', () => {
    const fixture = useFixture()
    const path = writeDocxSource(
      fixture,
      '雨夜.docx',
      docxParagraph('Heading1', '第一章 雨夜') +
        `<w:p><w:r><w:t>雨落在城墙</w:t><w:br/><w:t>上。</w:t></w:r></w:p>` +
        docxParagraph(null, '第二段。') +
        docxParagraph(null, '第二章 归途') +
        docxParagraph(null, '归途正文。')
    )
    const firstContent = '雨落在城墙\n上。\n\n第二段。'
    const secondContent = '归途正文。'
    const totalWords = countCharacters(firstContent) + countCharacters(secondContent)

    const summary = fixture.service.importManuscript({ path })

    expect(summary).toMatchObject({
      name: '雨夜',
      wordCount: totalWords,
      chapterCount: 2
    })
    const db = openSqlite(join(summary.folderPath, PROJECT_DB_FILE))
    try {
      const chapters = new ChapterRepository(db)
      const list = chapters.list()
      expect(list.map((item) => item.title)).toEqual(['第一章 雨夜', '第二章 归途'])
      expect(list.every((item) => item.status === 'canon')).toBe(true)
      expect(chapters.get(list[0]!.id).revision?.content).toBe(firstContent)
      expect(chapters.get(list[1]!.id).revision?.content).toBe(secondContent)
    } finally {
      db.close()
    }
  })

  it('creates no project when source validation fails', () => {
    const fixture = useFixture()

    expectAppError(
      () => fixture.service.importManuscript({ path: '   ' }),
      'INVALID_INPUT',
      '请选择手稿文件或文件夹'
    )
    expectAppError(
      () => fixture.service.importManuscript({ path: join(fixture.sourcesDir, 'missing.md') }),
      'NOT_FOUND',
      '手稿路径不存在'
    )
    const unsupported = writeSource(fixture, '手稿.pdf', '# 标题\n\n正文。')
    expectAppError(
      () => fixture.service.importManuscript({ path: unsupported }),
      'INVALID_INPUT',
      '只支持 Markdown、纯文本或 DOCX 手稿'
    )
    const invalidDocx = writeBinarySource(fixture, '坏.docx', Buffer.from('not a zip'))
    expectAppError(
      () => fixture.service.importManuscript({ path: invalidDocx }),
      'INVALID_INPUT',
      DOCX_INVALID_MESSAGE
    )
    const empty = writeSource(fixture, '空.md', '   \n\n')
    expectAppError(
      () => fixture.service.importManuscript({ path: empty }),
      'INVALID_INPUT',
      '手稿内容为空'
    )

    expect(fixture.registry.list()).toEqual([])
    expect(libraryProjectCount(fixture.library)).toBe(0)
    expect(workspaceEntries(fixture.workspaceDir)).toEqual([])
  })
})
