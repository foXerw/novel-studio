import { countCharacters } from '@novel-studio/core'

/** A single chapter parsed from an imported manuscript file. */
export interface ParsedManuscriptChapter {
  title: string
  content: string
  wordCount: number
}

/** An imported manuscript file handed to the parser. */
export interface ParseManuscriptFile {
  fileName: string
  content: string
  kind: 'markdown' | 'text' | 'docx'
}

const DEFAULT_TITLE = '导入手稿'
const MAX_SUGGESTED_TITLE_LENGTH = 100
const SUPPORTED_EXTENSIONS = ['.markdown', '.md', '.txt', '.docx'] as const
const MARKDOWN_HEADING = /^#{1,3}\s+(.+?)\s*#*\s*$/
const TEXT_HEADING =
  /^\s*第\s*[0-9０-９零〇一二两三四五六七八九十百千万]+\s*[章节回卷](?:[\s:：、.-]+(.*))?$/

interface RawChapter {
  title: string
  content: string
}

interface HeadingSection {
  title: string
  lines: string[]
}

const UTF8_BOM = String.fromCharCode(0xfeff)

function normalizeLineBreaks(content: string): string {
  const withoutBom = content.startsWith(UTF8_BOM) ? content.slice(1) : content
  return withoutBom.replace(/\r\n?/g, '\n')
}

/** Clamps a suggested title to 100 UTF-16 code units without splitting surrogates. */
function clampSuggestedTitle(title: string): string {
  if (title.length <= MAX_SUGGESTED_TITLE_LENGTH) {
    return title
  }
  let clamped = title.slice(0, MAX_SUGGESTED_TITLE_LENGTH)
  const lastCodeUnit = clamped.charCodeAt(clamped.length - 1)
  if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) {
    clamped = clamped.slice(0, -1)
  }
  const trimmed = clamped.trimEnd()
  return trimmed === '' ? DEFAULT_TITLE : trimmed
}

/** Returns the trailing path segment of a file or source name, trimmed. */
function baseNameOf(name: string): string {
  const trimmed = name.trim().replace(/[\\/]+$/, '')
  const lastSeparator = Math.max(
    trimmed.lastIndexOf('/'),
    trimmed.lastIndexOf('\\')
  )
  const base = lastSeparator >= 0 ? trimmed.slice(lastSeparator + 1) : trimmed
  return base.trim()
}

/** Strips a single supported extension from the basename if present. */
function baseNameWithoutExtension(name: string): string {
  const base = baseNameOf(name)
  const lower = base.toLowerCase()
  for (const extension of SUPPORTED_EXTENSIONS) {
    if (lower.endsWith(extension)) {
      return base.slice(0, base.length - extension.length).trim()
    }
  }
  return base
}

function matchMarkdownHeading(line: string): string | null {
  const match = MARKDOWN_HEADING.exec(line)
  return match ? (match[1] ?? '').trim() : null
}

function matchTextHeading(line: string): string | null {
  return TEXT_HEADING.test(line) ? line.trim() : null
}

function matchDocxHeading(line: string): string | null {
  return matchMarkdownHeading(line) ?? matchTextHeading(line)
}

function splitIntoSections(
  lines: readonly string[],
  matchHeading: (line: string) => string | null
): { preamble: string[]; sections: HeadingSection[] } {
  const preamble: string[] = []
  const sections: HeadingSection[] = []
  let current: HeadingSection | null = null

  for (const line of lines) {
    const headingTitle = matchHeading(line)
    if (headingTitle !== null) {
      current = { title: headingTitle, lines: [] }
      sections.push(current)
      continue
    }
    if (current === null) {
      preamble.push(line)
    } else {
      current.lines.push(line)
    }
  }

  return { preamble, sections }
}

/**
 * Splits a single manuscript file into chapters.
 *
 * A leading UTF-8 BOM is stripped before line-break normalization. Markdown
 * files split on ATX heading lines (`#`–`###`); text files split on Chinese
 * chapter headings (`第一章 ...`, `第12章 ...`, `第一卷 ...`); DOCX files
 * (already converted to Markdown-like text with `#` headings) split on both.
 * Content before the first heading becomes a chapter titled after the file
 * basename, and a
 * file with no headings becomes one chapter with the whole content. Chapters
 * with empty trimmed content are dropped; empty titles fall back to `第 N 章`
 * using the chapter's 1-based position among the kept chapters.
 */
export function splitManuscriptChapterFile(
  file: ParseManuscriptFile
): ParsedManuscriptChapter[] {
  const lines = normalizeLineBreaks(file.content).split('\n')
  const baseTitle = baseNameWithoutExtension(file.fileName)
  const matchHeading =
    file.kind === 'markdown'
      ? matchMarkdownHeading
      : file.kind === 'docx'
        ? matchDocxHeading
        : matchTextHeading

  const { preamble, sections } = splitIntoSections(lines, matchHeading)
  const rawChapters: RawChapter[] = []

  if (sections.length === 0) {
    rawChapters.push({
      title: baseTitle,
      content: lines.join('\n').trim()
    })
  } else {
    const preambleContent = preamble.join('\n').trim()
    if (preambleContent.length > 0) {
      rawChapters.push({ title: baseTitle, content: preambleContent })
    }
    for (const section of sections) {
      rawChapters.push({
        title: section.title,
        content: section.lines.join('\n').trim()
      })
    }
  }

  return rawChapters
    .filter((chapter) => chapter.content.length > 0)
    .map((chapter, index) => ({
      title: chapter.title.length > 0 ? chapter.title : `第 ${index + 1} 章`,
      content: chapter.content,
      wordCount: countCharacters(chapter.content)
    }))
}

/**
 * Combines parsed files in order into a single import candidate.
 *
 * `suggestedTitle` is the source name's basename without a supported
 * extension, clamped to 100 UTF-16 code units without splitting a surrogate
 * pair and falling back to `导入手稿`.
 */
export function combineManuscriptFiles(
  sourceName: string,
  files: readonly ParseManuscriptFile[]
): {
  suggestedTitle: string
  chapters: ParsedManuscriptChapter[]
  totalWords: number
} {
  const suggestedTitle = clampSuggestedTitle(
    baseNameWithoutExtension(sourceName) || DEFAULT_TITLE
  )
  const chapters: ParsedManuscriptChapter[] = []
  let totalWords = 0

  for (const file of files) {
    for (const chapter of splitManuscriptChapterFile(file)) {
      chapters.push(chapter)
      totalWords += chapter.wordCount
    }
  }

  return { suggestedTitle, chapters, totalWords }
}
