import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IpcChannels, countCharacters, type ChapterView, type ManuscriptPreviewView, type ProjectSummary } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { BudgetService } from '../ai/budget'
import { PricingService } from '../ai/pricing'
import { AiSettingsService } from '../ai/settings'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { createIpcHandlers, type IpcHandlers } from '../ipc/handlers'
import { ProjectRegistry } from '../projects/registry'
import { ExportRecordRepository } from '../repositories/exportRecordRepository'
import { MemorySecretStore } from '../secrets/memorySecretStore'
import { DOCX_INVALID_MESSAGE } from '../services/docxManuscript'
import { ManuscriptImportService } from '../services/manuscriptImportService'
import { buildZip } from '../services/zipWriter'

const UNSUPPORTED_MESSAGE = '只支持 Markdown、纯文本或 DOCX 手稿'

function docxParagraph(style: string | null, innerXml: string): string {
  const styleXml = style === null ? '' : `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`
  return `<w:p>${styleXml}<w:r>${innerXml}</w:r></w:p>`
}

function textRun(text: string): string {
  return `<w:t xml:space="preserve">${text}</w:t>`
}

function writeDocx(root: string, name: string, bodyXml: string): string {
  const archive = buildZip([
    {
      path: 'word/document.xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyXml}</w:body></w:document>`
    }
  ])
  const path = join(root, name)
  writeFileSync(path, archive)
  return path
}

function writeText(root: string, name: string, content: string): string {
  const path = join(root, name)
  writeFileSync(path, content, 'utf8')
  return path
}

interface M13Environment {
  root: string
  workspaceDir: string
  library: SqliteDatabase
  registry: ProjectRegistry
  importer: ManuscriptImportService
  handlers: IpcHandlers
  dispose(): void
}

function createEnvironment(): M13Environment {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m13-'))
  const workspaceDir = join(root, 'workspace')
  const library = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(library)
  const now = (): string => '2026-12-18T10:00:00.000Z'
  const registry = new ProjectRegistry({ library, workspaceDir, now })
  const importer = new ManuscriptImportService({ registry })
  const handlers = createIpcHandlers({
    appInfo: { version: '0.1.0', platform: 'win32', workspaceDir },
    registry,
    aiSettings: new AiSettingsService({ library, secretStore: new MemorySecretStore() }),
    usage: new UsageRepository(library, now),
    pricing: new PricingService(library, now),
    budget: new BudgetService(library, now),
    exportRecords: new ExportRecordRepository(library),
    pickPath: async () => null
  })
  return {
    root,
    workspaceDir,
    library,
    registry,
    importer,
    handlers,
    dispose(): void {
      try {
        registry.close()
      } finally {
        library.close()
      }
    }
  }
}

function disposeEnvironment(env: M13Environment): void {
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

function errorOf(result: { ok: boolean }): { code: string; message: string } {
  if (result.ok) throw new Error('expected an error envelope')
  return (result as { ok: false; error: { code: string; message: string } }).error
}

describe('M13 DOCX manuscript import flow', () => {
  it('previews and imports a DOCX manuscript through IPC as canon chapters without AI usage', async () => {
    const env = createEnvironment()
    try {
      const firstParagraph = '第一段。'
      const brokenParagraph = '雨落在城墙\n上。\t末尾。'
      const path = writeDocx(
        env.root,
        '星海.DOCX',
        docxParagraph('Heading1', textRun('第一章 启程')) +
          docxParagraph(null, textRun(firstParagraph)) +
          docxParagraph(
            null,
            textRun('雨落在城墙') + '<w:br/>' + textRun('上。') + '<w:tab/>' + textRun('末尾。')
          ) +
          docxParagraph('Heading2', textRun('途中')) +
          docxParagraph(null, textRun('第二段。')) +
          docxParagraph(null, textRun('第二章 归途')) +
          docxParagraph(null, textRun('第三段。'))
      )

      const firstContent = `${firstParagraph}\n\n${brokenParagraph}`
      const secondContent = '第二段。'
      const thirdContent = '第三段。'
      const previewResult = await env.handlers[IpcChannels.projectsPreviewManuscript]({ path })
      expect(previewResult).toEqual({
        ok: true,
        data: {
          suggestedTitle: '星海',
          chapters: [
            { title: '第一章 启程', wordCount: countCharacters(firstContent) },
            { title: '途中', wordCount: countCharacters(secondContent) },
            { title: '第二章 归途', wordCount: countCharacters(thirdContent) }
          ],
          totalWords:
            countCharacters(firstContent) +
            countCharacters(secondContent) +
            countCharacters(thirdContent),
          sourceKind: 'file'
        }
      })

      const importResult = await env.handlers[IpcChannels.projectsImportManuscript]({ path })
      if (!importResult.ok) throw new Error(`expected import to succeed: ${JSON.stringify(importResult)}`)
      const project = importResult.data as ProjectSummary
      expect(project).toMatchObject({
        name: '星海',
        chapterCount: 3,
        status: 'active'
      })
      expect(
        await env.handlers[IpcChannels.projectsOpen]({ projectId: project.id })
      ).toMatchObject({ ok: true })

      const list = await env.handlers[IpcChannels.chaptersList](undefined)
      if (!list.ok) throw new Error('expected chapter list')
      const chapters = list.data as Array<{ id: string; title: string; status: string }>
      expect(chapters.map((chapter) => chapter.title)).toEqual([
        '第一章 启程',
        '途中',
        '第二章 归途'
      ])
      expect(chapters.every((chapter) => chapter.status === 'canon')).toBe(true)

      const expectedContents = [firstContent, secondContent, thirdContent]
      for (const [index, chapter] of chapters.entries()) {
        const viewResult = await env.handlers[IpcChannels.chaptersGet]({ chapterId: chapter.id })
        if (!viewResult.ok) throw new Error('expected chapter view')
        const view = viewResult.data as ChapterView
        expect(view.revision?.content).toBe(expectedContents[index])
      }

      const active = env.registry.getActive()
      if (active === null) throw new Error('expected active project')
      const facts = active.db
        .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM facts')
        .get()
      expect(facts?.count).toBe(0)
      const usage = new UsageRepository(env.library).list(project.id)
      expect(usage).toEqual([])
      const previewCheck = previewResult.ok ? (previewResult.data as ManuscriptPreviewView) : null
      expect(previewCheck?.suggestedTitle).toBe('星海')
    } finally {
      disposeEnvironment(env)
    }
  })

  it('imports a mixed folder in file-name order and rejects corrupt or unsupported manuscripts', async () => {
    const env = createEnvironment()
    try {
      const folder = join(env.root, '合集')
      mkdirSync(folder, { recursive: true })
      writeText(folder, '01-开篇.md', '# 甲章\n\n甲文。')
      writeDocx(
        folder,
        '02-正文.docx',
        docxParagraph('Heading1', textRun('乙章')) + docxParagraph(null, textRun('乙文。'))
      )
      writeText(folder, '03-尾声.TXT', '第一章 丙\n丙文。')
      writeText(folder, 'notes.json', '{}')

      const previewResult = await env.handlers[IpcChannels.projectsPreviewManuscript]({ path: folder })
      expect(previewResult).toEqual({
        ok: true,
        data: {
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
        }
      })

      const importResult = await env.handlers[IpcChannels.projectsImportManuscript]({ path: folder })
      if (!importResult.ok) throw new Error('expected folder import to succeed')
      const project = importResult.data as ProjectSummary
      expect(project).toMatchObject({ name: '合集', chapterCount: 3 })
      const opened = await env.handlers[IpcChannels.projectsOpen]({ projectId: project.id })
      if (!opened.ok) throw new Error('expected imported project to open')
      const list = await env.handlers[IpcChannels.chaptersList](undefined)
      if (!list.ok) throw new Error('expected chapter list')
      const chapters = list.data as Array<{ id: string; title: string }>
      expect(chapters.map((chapter) => chapter.title)).toEqual(['甲章', '乙章', '第一章 丙'])

      const corruptPath = join(env.root, '坏.docx')
      writeFileSync(corruptPath, Buffer.from('not a zip archive'))
      expect(
        errorOf(await env.handlers[IpcChannels.projectsPreviewManuscript]({ path: corruptPath }))
      ).toEqual({ code: 'INVALID_INPUT', message: DOCX_INVALID_MESSAGE })
      expect(
        errorOf(await env.handlers[IpcChannels.projectsImportManuscript]({ path: corruptPath }))
      ).toEqual({ code: 'INVALID_INPUT', message: DOCX_INVALID_MESSAGE })

      const emptyDocx = writeDocx(env.root, '空.docx', '<w:p/>')
      expect(
        errorOf(await env.handlers[IpcChannels.projectsPreviewManuscript]({ path: emptyDocx }))
      ).toEqual({ code: 'INVALID_INPUT', message: '手稿内容为空' })

      const unsupported = writeText(env.root, '手稿.pdf', '# 标题\n\n正文。')
      expect(
        errorOf(await env.handlers[IpcChannels.projectsPreviewManuscript]({ path: unsupported }))
      ).toEqual({ code: 'INVALID_INPUT', message: UNSUPPORTED_MESSAGE })
      expect(
        errorOf(await env.handlers[IpcChannels.projectsImportManuscript]({ path: unsupported }))
      ).toEqual({ code: 'INVALID_INPUT', message: UNSUPPORTED_MESSAGE })

      // Failed imports never create additional library projects.
      const count = env.library
        .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM projects')
        .get()
      expect(count?.count).toBe(1)
    } finally {
      disposeEnvironment(env)
    }
  })
})
