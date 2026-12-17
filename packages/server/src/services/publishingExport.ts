import { buildZip, type ZipEntryInput } from './zipWriter'

/**
 * Pure publishing generators for canon manuscript exports: DOCX (minimal
 * OOXML package) and ePub 3 (mimetype, container, OPF, nav, XHTML chapters).
 * Both wrap `buildZip`, so output is deterministic for a given input and
 * `modifiedAt` and preserves chapter text faithfully.
 */

/** A canon chapter to publish, in manuscript order. */
export interface PublishingChapter {
  order: number
  title: string
  content: string
}

const DEFAULT_LANGUAGE = 'zh-CN'
const BOOK_FILE_FALLBACK = 'book'
const MAX_BOOK_FILE_STEM_LENGTH = 60
const WINDOWS_RESERVED_STEM = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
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

/** Replaces Windows-reserved characters and C0 control characters with `_`. */
function replaceUnsafeFilenameChars(title: string): string {
  let result = ''
  for (const char of title) {
    const code = char.codePointAt(0) ?? 0
    result += code <= 0x1f || UNSAFE_FILENAME_CHARS.has(char) ? '_' : char
  }
  return result
}

/**
 * Turns a book title into a cross-platform safe file name with the format
 * extension. Unsafe Windows characters and C0 control characters become `_`,
 * the stem is trimmed and stripped of trailing dots/spaces, falls back to
 * `book` when empty, and is truncated to 60 UTF-16 code units without
 * splitting a surrogate pair. Windows reserved device stems (`CON`, `PRN`,
 * `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`, matched case-insensitively as
 * the whole stem or before the first dot) are prefixed with `_`.
 */
export function safeBookFileName(title: string, format: 'docx' | 'epub' | 'pdf'): string {
  const replaced = replaceUnsafeFilenameChars(title)
  const cleaned = replaced.trim().replace(/[. ]+$/, '')
  let stem = cleaned
  if (stem.length > MAX_BOOK_FILE_STEM_LENGTH) {
    stem = stem.slice(0, MAX_BOOK_FILE_STEM_LENGTH)
    const lastCodeUnit = stem.charCodeAt(stem.length - 1)
    if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) {
      stem = stem.slice(0, -1)
    }
    stem = stem.replace(/[. ]+$/, '')
  }
  if (stem === '') {
    stem = BOOK_FILE_FALLBACK
  }
  const firstSegment = stem.split('.')[0] ?? ''
  if (
    WINDOWS_RESERVED_STEM.test(stem) ||
    WINDOWS_RESERVED_STEM.test(firstSegment)
  ) {
    stem = `_${stem}`
  }
  return `${stem}.${format}`
}

/** Returns true for XML 1.0-illegal code points, excluding tab/LF/CR. */
function isXmlIllegalCodePoint(codePoint: number): boolean {
  return (
    codePoint === 0x0 ||
    (codePoint < 0x20 &&
      codePoint !== 0x09 &&
      codePoint !== 0x0a &&
      codePoint !== 0x0d) ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff) ||
    codePoint === 0xfffe ||
    codePoint === 0xffff
  )
}

/**
 * Replaces XML 1.0-illegal code points with `U+FFFD`, then escapes the five
 * XML predefined entities for element text and attributes.
 */
function escapeXml(value: string): string {
  let sanitized = ''
  for (const char of value) {
    const codePoint = char.codePointAt(0) ?? 0
    sanitized += isXmlIllegalCodePoint(codePoint) ? '\uFFFD' : char
  }
  return sanitized
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Splits canon content into paragraphs; blank lines separate and are skipped. */
function contentLines(content: string): string[] {
  return content.split(/\r?\n/).filter((line) => line.trim() !== '')
}

function chapterDisplayTitle(order: number, title: string): string {
  const trimmed = title.trim()
  return trimmed === '' ? `第 ${order} 章` : trimmed
}

function docxChapterHeading(order: number, title: string): string {
  const trimmed = title.trim()
  return trimmed === '' ? `第 ${order} 章` : `第 ${order} 章 ${trimmed}`
}

function epubChapterHeading(order: number, title: string): string {
  const trimmed = title.trim()
  return trimmed === '' ? `第 ${order} 章` : `第 ${order} 章 · ${trimmed}`
}

function chapterFileStem(index: number): string {
  return `chapter-${String(index + 1).padStart(3, '0')}`
}

function formatEpubModifiedAt(modifiedAt?: Date): string {
  const valid =
    modifiedAt instanceof Date && !Number.isNaN(modifiedAt.getTime())
  const date = valid && modifiedAt instanceof Date ? modifiedAt : new Date(0)
  return `${date.toISOString().slice(0, 19)}Z`
}

const DOCX_CONTENT_TYPES_XML = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
  '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
  '  <Default Extension="xml" ContentType="application/xml"/>',
  '  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
  '</Types>'
].join('\n')

const DOCX_ROOT_RELS_XML = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
  '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>',
  '</Relationships>'
].join('\n')

function docxTextElement(text: string): string {
  const preserve = /^\s|\s$|\s{2,}/.test(text) ? ' xml:space="preserve"' : ''
  return `<w:t${preserve}>${escapeXml(text)}</w:t>`
}

function docxParagraph(
  text: string,
  options: { bold?: boolean; size?: number; center?: boolean } = {}
): string {
  const paragraphProps = options.center
    ? '<w:pPr><w:jc w:val="center"/></w:pPr>'
    : ''
  const runProps =
    options.bold || options.size !== undefined
      ? `<w:rPr>${options.bold ? '<w:b/>' : ''}${
          options.size !== undefined ? `<w:sz w:val="${options.size}"/>` : ''
        }</w:rPr>`
      : ''
  return `<w:p>${paragraphProps}<w:r>${runProps}${docxTextElement(text)}</w:r></w:p>`
}

function buildDocumentXml(input: {
  title: string
  chapters: readonly PublishingChapter[]
}): string {
  const paragraphs: string[] = [
    docxParagraph(input.title, { bold: true, size: 40, center: true })
  ]
  for (const chapter of input.chapters) {
    paragraphs.push(
      docxParagraph(docxChapterHeading(chapter.order, chapter.title), {
        bold: true,
        size: 32
      })
    )
    for (const line of contentLines(chapter.content)) {
      paragraphs.push(docxParagraph(line))
    }
  }
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
    '  <w:body>',
    ...paragraphs.map((paragraph) => `    ${paragraph}`),
    '    <w:sectPr/>',
    '  </w:body>',
    '</w:document>'
  ].join('\n')
}

/** Builds a minimal OOXML DOCX package from the title and canon chapters. */
export function buildDocxBuffer(input: {
  title: string
  chapters: readonly PublishingChapter[]
  modifiedAt?: Date
}): Buffer {
  const entries: ZipEntryInput[] = [
    { path: '[Content_Types].xml', content: DOCX_CONTENT_TYPES_XML },
    { path: '_rels/.rels', content: DOCX_ROOT_RELS_XML },
    {
      path: 'word/document.xml',
      content: buildDocumentXml({
        title: input.title,
        chapters: input.chapters
      })
    }
  ]
  return buildZip(entries, { modifiedAt: input.modifiedAt })
}

const EPUB_MIMETYPE = 'application/epub+zip'

const EPUB_CONTAINER_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">',
  '  <rootfiles>',
  '    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>',
  '  </rootfiles>',
  '</container>'
].join('\n')

const EPUB_STYLES_CSS = `body {
  margin: 1em;
  line-height: 1.6;
}

h1 {
  font-size: 1.5em;
  line-height: 1.3;
  margin: 1.2em 0 0.8em;
}

p {
  margin: 0 0 0.8em;
  text-indent: 2em;
}

nav ol {
  list-style: none;
  padding-left: 0;
}
`

function buildPackageOpf(input: {
  projectId: string
  title: string
  language: string
  chapters: readonly PublishingChapter[]
  modifiedAt?: Date
}): string {
  const manifestItems = [
    '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '    <item id="styles" href="styles.css" media-type="text/css"/>',
    ...input.chapters.map((_chapter, index) => {
      const stem = chapterFileStem(index)
      return `    <item id="${stem}" href="${stem}.xhtml" media-type="application/xhtml+xml"/>`
    })
  ]
  const spineItems = input.chapters.map(
    (_chapter, index) => `    <itemref idref="${chapterFileStem(index)}"/>`
  )
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id">',
    '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">',
    `    <dc:identifier id="book-id">${escapeXml(
      `urn:novel-studio:${input.projectId}`
    )}</dc:identifier>`,
    `    <dc:title>${escapeXml(input.title)}</dc:title>`,
    `    <dc:language>${escapeXml(input.language)}</dc:language>`,
    `    <meta property="dcterms:modified">${formatEpubModifiedAt(input.modifiedAt)}</meta>`,
    '  </metadata>',
    '  <manifest>',
    ...manifestItems,
    '  </manifest>',
    '  <spine>',
    ...spineItems,
    '  </spine>',
    '</package>'
  ].join('\n')
}

function buildNavXhtml(input: {
  language: string
  chapters: readonly PublishingChapter[]
}): string {
  const language = escapeXml(input.language)
  const tocItems = input.chapters.map((chapter, index) => {
    const href = `${chapterFileStem(index)}.xhtml`
    const label = escapeXml(chapterDisplayTitle(chapter.order, chapter.title))
    return `      <li><a href="${href}">${label}</a></li>`
  })
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE html>',
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${language}" lang="${language}">`,
    '<head>',
    '  <meta charset="UTF-8"/>',
    '  <title>目录</title>',
    '  <link rel="stylesheet" type="text/css" href="styles.css"/>',
    '</head>',
    '<body>',
    '  <nav epub:type="toc" id="toc">',
    '    <h1>目录</h1>',
    '    <ol>',
    ...tocItems,
    '    </ol>',
    '  </nav>',
    '</body>',
    '</html>'
  ].join('\n')
}

function buildChapterXhtml(input: {
  chapter: PublishingChapter
  language: string
}): string {
  const language = escapeXml(input.language)
  const heading = epubChapterHeading(input.chapter.order, input.chapter.title)
  const paragraphs = contentLines(input.chapter.content).map(
    (line) => `    <p>${escapeXml(line)}</p>`
  )
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE html>',
    `<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${language}" lang="${language}">`,
    '<head>',
    '  <meta charset="UTF-8"/>',
    `  <title>${escapeXml(heading)}</title>`,
    '  <link rel="stylesheet" type="text/css" href="styles.css"/>',
    '</head>',
    '<body>',
    `  <h1>${escapeXml(heading)}</h1>`,
    ...paragraphs,
    '</body>',
    '</html>'
  ].join('\n')
}

/** Builds an ePub 3 package with the mimetype entry stored uncompressed first. */
export function buildEpubBuffer(input: {
  projectId: string
  title: string
  language?: string
  chapters: readonly PublishingChapter[]
  modifiedAt?: Date
}): Buffer {
  const language =
    input.language !== undefined && input.language.trim() !== ''
      ? input.language.trim()
      : DEFAULT_LANGUAGE
  const entries: ZipEntryInput[] = [
    { path: 'mimetype', content: EPUB_MIMETYPE, compress: false },
    { path: 'META-INF/container.xml', content: EPUB_CONTAINER_XML },
    {
      path: 'OEBPS/content.opf',
      content: buildPackageOpf({
        projectId: input.projectId,
        title: input.title,
        language,
        chapters: input.chapters,
        modifiedAt: input.modifiedAt
      })
    },
    {
      path: 'OEBPS/nav.xhtml',
      content: buildNavXhtml({ language, chapters: input.chapters })
    },
    { path: 'OEBPS/styles.css', content: EPUB_STYLES_CSS },
    ...input.chapters.map((chapter, index) => ({
      path: `OEBPS/${chapterFileStem(index)}.xhtml`,
      content: buildChapterXhtml({ chapter, language })
    }))
  ]
  return buildZip(entries, { modifiedAt: input.modifiedAt })
}
