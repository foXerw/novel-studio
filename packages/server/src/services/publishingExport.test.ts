import { inflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  buildDocxBuffer,
  buildEpubBuffer,
  safeBookFileName,
  type PublishingChapter
} from './publishingExport'

interface TestZipEntry {
  name: string
  method: number
  flags: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  dosTime: number
  dosDate: number
  localOffset: number
  data: Buffer
}

function testCrc32(data: Buffer): number {
  let crc = 0xffffffff
  for (const byte of data) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
  }
  return (crc ^ 0xffffffff) >>> 0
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
    const flags = zip.readUInt16LE(cursor + 8)
    const method = zip.readUInt16LE(cursor + 10)
    const dosTime = zip.readUInt16LE(cursor + 12)
    const dosDate = zip.readUInt16LE(cursor + 14)
    const crc = zip.readUInt32LE(cursor + 16)
    const compressedSize = zip.readUInt32LE(cursor + 20)
    const uncompressedSize = zip.readUInt32LE(cursor + 24)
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
    expect(
      zip
        .subarray(localOffset + 30, localOffset + 30 + localNameLength)
        .toString('utf8')
    ).toBe(name)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const compressed = zip.subarray(dataStart, dataStart + compressedSize)
    let data: Buffer
    if (method === 0) {
      data = Buffer.from(compressed)
    } else if (method === 8) {
      data = inflateRawSync(compressed)
    } else {
      throw new Error(`Unsupported compression method ${method}`)
    }
    expect(data.length).toBe(uncompressedSize)
    expect(testCrc32(data)).toBe(crc)
    entries.push({
      name,
      method,
      flags,
      crc32: crc,
      compressedSize,
      uncompressedSize,
      dosTime,
      dosDate,
      localOffset,
      data
    })
  }
  expect(cursor).toBe(centralOffset + centralSize)
  return entries
}

function entryText(entries: readonly TestZipEntry[], name: string): string {
  const entry = entries.find((item) => item.name === name)
  if (!entry) {
    throw new Error(`Missing ZIP entry ${name}`)
  }
  return entry.data.toString('utf8')
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function expectValidAmpersands(xml: string): void {
  expect(xml).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/)
}

function expectNoIllegalXmlChars(xml: string): void {
  const illegal: string[] = []
  for (const char of xml) {
    const codePoint = char.codePointAt(0) ?? 0
    if (
      codePoint === 0x0 ||
      (codePoint < 0x20 &&
        codePoint !== 0x09 &&
        codePoint !== 0x0a &&
        codePoint !== 0x0d) ||
      (codePoint >= 0xd800 && codePoint <= 0xdfff) ||
      codePoint === 0xfffe ||
      codePoint === 0xffff
    ) {
      illegal.push(`U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`)
    }
  }
  expect(illegal).toEqual([])
}

function docxTexts(xml: string): string[] {
  return [...xml.matchAll(/<w:t(?: xml:space="preserve")?>([\s\S]*?)<\/w:t>/g)].map(
    (match) => decodeXml(match[1] ?? '')
  )
}

function epubParagraphs(xhtml: string): string[] {
  return [...xhtml.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((match) =>
    decodeXml(match[1] ?? '')
  )
}

function epubNavLinks(xhtml: string): { href: string; label: string }[] {
  return [...xhtml.matchAll(/<li><a href="([^"]+)">([\s\S]*?)<\/a><\/li>/g)].map(
    (match) => ({
      href: match[1] ?? '',
      label: decodeXml(match[2] ?? '')
    })
  )
}

function opfManifestItems(opf: string): {
  id?: string
  href?: string
  mediaType?: string
  properties?: string
}[] {
  return [...opf.matchAll(/<item\s+([^>]+?)\/>/g)].map((match) => {
    const attrs = match[1] ?? ''
    return {
      id: /\bid="([^"]*)"/.exec(attrs)?.[1],
      href: /\bhref="([^"]*)"/.exec(attrs)?.[1],
      mediaType: /\bmedia-type="([^"]*)"/.exec(attrs)?.[1],
      properties: /\bproperties="([^"]*)"/.exec(attrs)?.[1]
    }
  })
}

function opfSpineIdrefs(opf: string): string[] {
  return [...opf.matchAll(/<itemref\s+idref="([^"]*)"\/>/g)].map(
    (match) => match[1] ?? ''
  )
}

const SAMPLE_CHAPTERS: PublishingChapter[] = [
  { order: 1, title: '雨夜', content: '雨夜降临。\n\n影子开口了。  \n' },
  { order: 2, title: '无光之城', content: '第一行\r\n第二行\n' },
  { order: 3, title: '', content: '' }
]

describe('safeBookFileName', () => {
  it('supports the pdf extension with the same safety rules', () => {
    expect(safeBookFileName('星海拾遗', 'pdf')).toBe('星海拾遗.pdf')
    expect(safeBookFileName('a/b:c*?', 'pdf')).toBe('a_b_c__.pdf')
    expect(safeBookFileName('', 'pdf')).toBe('book.pdf')
    expect(safeBookFileName('CON', 'pdf')).toBe('_CON.pdf')
    expect(safeBookFileName('长'.repeat(70), 'pdf')).toBe(`${'长'.repeat(60)}.pdf`)
    expect(safeBookFileName('..\\..\\evil', 'pdf')).toBe('.._.._evil.pdf')
  })

  it('replaces unsafe and control characters and appends the format extension', () => {
    expect(safeBookFileName('星海拾遗', 'docx')).toBe('星海拾遗.docx')
    expect(safeBookFileName('星海拾遗', 'epub')).toBe('星海拾遗.epub')
    expect(safeBookFileName('a/b\\c:d*e?f"g<h>i|j', 'docx')).toBe(
      'a_b_c_d_e_f_g_h_i_j.docx'
    )
    expect(safeBookFileName('第\u0000一\u001f章', 'epub')).toBe('第_一_章.epub')
    expect(safeBookFileName('  星海 拾遗  ', 'docx')).toBe('星海 拾遗.docx')
    expect(safeBookFileName('\n书名\t', 'docx')).toBe('_书名_.docx')
  })

  it('strips trailing dots and spaces and falls back to book when empty', () => {
    expect(safeBookFileName('终章. .  ', 'docx')).toBe('终章.docx')
    expect(safeBookFileName('终章...', 'epub')).toBe('终章.epub')
    expect(safeBookFileName('终章 . .', 'docx')).toBe('终章.docx')
    for (const title of ['', '   ', '...', ' . . ', '..']) {
      expect(safeBookFileName(title, 'docx')).toBe('book.docx')
      expect(safeBookFileName(title, 'epub')).toBe('book.epub')
    }
  })

  it('truncates to 60 UTF-16 code units without splitting surrogate pairs', () => {
    expect(safeBookFileName('长'.repeat(70), 'docx')).toBe(`${'长'.repeat(60)}.docx`)
    expect(safeBookFileName(`${'a'.repeat(59)}😀b`, 'epub')).toBe(
      `${'a'.repeat(59)}.epub`
    )
    expect(safeBookFileName(`${'a'.repeat(58)}😀b`, 'epub')).toBe(
      `${'a'.repeat(58)}😀.epub`
    )
    expect(safeBookFileName(`${'a'.repeat(59)}.b`, 'docx')).toBe(
      `${'a'.repeat(59)}.docx`
    )
  })

  it('prefixes Windows reserved device stems with an underscore', () => {
    const cases: [string, 'docx' | 'epub', string][] = [
      ['CON', 'docx', '_CON.docx'],
      ['prn', 'epub', '_prn.epub'],
      ['Aux', 'docx', '_Aux.docx'],
      ['NUL', 'epub', '_NUL.epub'],
      ['COM1', 'docx', '_COM1.docx'],
      ['lpt9', 'epub', '_lpt9.epub'],
      ['nul.txt', 'docx', '_nul.txt.docx'],
      ['com3.稿', 'epub', '_com3.稿.epub'],
      ['CON ', 'docx', '_CON.docx'],
      ['_CON', 'docx', '_CON.docx']
    ]
    for (const [title, format, expected] of cases) {
      expect(safeBookFileName(title, format)).toBe(expected)
    }

    const nonReserved: [string, 'docx' | 'epub'][] = [
      ['COM0', 'docx'],
      ['COM10', 'epub'],
      ['CONSOLE', 'docx'],
      ['my-CON', 'epub'],
      ['', 'docx']
    ]
    for (const [title, format] of nonReserved) {
      expect(safeBookFileName(title, format).startsWith('_')).toBe(false)
    }
  })

  it('never leaves path separators or traversal segments in the file name', () => {
    const cases: { title: string; format: 'docx' | 'epub'; expected: string }[] = [
      { title: '../etc/passwd', format: 'docx', expected: '.._etc_passwd.docx' },
      { title: '/etc/passwd', format: 'docx', expected: '_etc_passwd.docx' },
      { title: '..\\..\\evil', format: 'epub', expected: '.._.._evil.epub' },
      { title: 'a/../../b', format: 'epub', expected: 'a_.._.._b.epub' }
    ]
    for (const { title, format, expected } of cases) {
      const result = safeBookFileName(title, format)
      expect(result).toBe(expected)
      expect(result).not.toContain('/')
      expect(result).not.toContain('\\')
      expect(result).not.toBe('.')
      expect(result).not.toBe('..')
    }
  })
})

describe('buildDocxBuffer', () => {
  it('writes minimal OOXML entries in order with title, headings, and paragraphs', () => {
    const docx = buildDocxBuffer({
      title: '星海拾遗',
      chapters: [
        {
          order: 1,
          title: '雨夜',
          content: '雨夜降临。\n\n影子开口了。  \n'
        },
        {
          order: 2,
          title: '无光之城',
          content: '第一行\r\n第二行\n'
        },
        {
          order: 12,
          title: '终章',
          content: '  indented  \n结尾'
        }
      ],
      modifiedAt: new Date(Date.UTC(2026, 0, 2, 3, 4, 5))
    })
    const entries = readZipEntries(docx)

    expect(entries.map((entry) => entry.name)).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/document.xml'
    ])
    expect(entries.every((entry) => entry.method === 8)).toBe(true)
    expect(entries.every((entry) => entry.flags === 0x0800)).toBe(true)
    const contentTypes = entryText(entries, '[Content_Types].xml')
    const rels = entryText(entries, '_rels/.rels')
    const document = entryText(entries, 'word/document.xml')

    expect(contentTypes).toContain(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    )
    expect(contentTypes).toContain(
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    )
    expect(contentTypes).toContain(
      '<Default Extension="xml" ContentType="application/xml"/>'
    )
    expect(contentTypes).toContain(
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    )
    expect(rels).toContain(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    )
    expect(rels).toContain(
      'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"'
    )
    expect(rels).toContain('Target="word/document.xml"')

    expect(document).toContain(
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    )
    expect(document).toContain('<w:body>')
    expect(document).toContain('<w:sectPr/>')
    expect(document.endsWith('</w:document>')).toBe(true)
    expectValidAmpersands(document)

    expect(docxTexts(document)).toEqual([
      '星海拾遗',
      '第 1 章 雨夜',
      '雨夜降临。',
      '影子开口了。  ',
      '第 2 章 无光之城',
      '第一行',
      '第二行',
      '第 12 章 终章',
      '  indented  ',
      '结尾'
    ])
    const paragraphLines = document
      .split('\n')
      .filter((line) => line.trimStart().startsWith('<w:p>'))
    expect(paragraphLines).toHaveLength(10)

    const titleLine = paragraphLines.find((line) => line.includes('星海拾遗'))
    expect(titleLine).toBeDefined()
    expect(titleLine).toContain('<w:b/>')
    expect(titleLine).toContain('<w:sz w:val="40"/>')
    expect(titleLine).toContain('<w:jc w:val="center"/>')

    const headingLine = paragraphLines.find((line) => line.includes('第 1 章 雨夜'))
    expect(headingLine).toBeDefined()
    expect(headingLine).toContain('<w:b/>')
    expect(headingLine).toContain('<w:sz w:val="32"/>')
    expect(headingLine).not.toContain('<w:jc')

    const bodyLine = paragraphLines.find((line) => line.includes('影子开口了。'))
    expect(bodyLine).toContain(
      '<w:t xml:space="preserve">影子开口了。  </w:t>'
    )
    expect(bodyLine).not.toContain('<w:b/>')

    const indentedLine = paragraphLines.find((line) => line.includes('indented'))
    expect(indentedLine).toContain(
      '<w:t xml:space="preserve">  indented  </w:t>'
    )
  })

  it('escapes XML special characters in title, chapter heading, and body', () => {
    const docx = buildDocxBuffer({
      title: 'A & B <C> "D" \'E\'',
      chapters: [
        {
          order: 1,
          title: 'Q & <R> "S" \'T\'',
          content: 'x & y < z > q "r" \'s\'\n&amp; literal\n'
        }
      ]
    })
    const entries = readZipEntries(docx)
    const document = entryText(entries, 'word/document.xml')

    expect(document).toContain(
      'A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;'
    )
    expect(document).toContain(
      '第 1 章 Q &amp; &lt;R&gt; &quot;S&quot; &apos;T&apos;'
    )
    expect(document).toContain(
      'x &amp; y &lt; z &gt; q &quot;r&quot; &apos;s&apos;'
    )
    expect(document).toContain('&amp;amp; literal')
    expect(document).not.toContain('<w:t>A & B')
    expect(docxTexts(document)).toEqual([
      'A & B <C> "D" \'E\'',
      '第 1 章 Q & <R> "S" \'T\'',
      'x & y < z > q "r" \'s\'',
      '&amp; literal'
    ])
    expectValidAmpersands(document)
  })

  it('replaces XML 1.0-illegal control characters while preserving legal whitespace', () => {
    const docx = buildDocxBuffer({
      title: '书\u0000名\u000B\t标\uFFFE\uFFFF',
      chapters: [
        {
          order: 1,
          title: '章\u000C题\u000B尾\u0000',
          content: '第一\u000B段\u0000落\t保留\n第二\u000C段\uD800尾\n😀保留'
        }
      ]
    })
    const entries = readZipEntries(docx)
    const contentTypes = entryText(entries, '[Content_Types].xml')
    const document = entryText(entries, 'word/document.xml')

    expectNoIllegalXmlChars(document)
    expectNoIllegalXmlChars(contentTypes)
    expect(contentTypes).not.toContain('\uFFFD')
    expect(contentTypes).toContain('<Override PartName="/word/document.xml"')
    expect(document).toContain('\uFFFD')
    expect(document).not.toContain('\uFFFE')
    expect(document).not.toContain('\uFFFF')
    expect(docxTexts(document)).toEqual([
      '书\uFFFD名\uFFFD\t标\uFFFD\uFFFD',
      '第 1 章 章\uFFFD题\uFFFD尾\uFFFD',
      '第一\uFFFD段\uFFFD落\t保留',
      '第二\uFFFD段\uFFFD尾',
      '😀保留'
    ])
    expect(document).toContain('\t')
    expect(document).toContain('\n')
    expect(document).toContain('😀保留')
  })

  it('produces a valid document for empty books and chapters without content', () => {
    const emptyBook = readZipEntries(buildDocxBuffer({ title: '', chapters: [] }))
    expect(emptyBook.map((entry) => entry.name)).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/document.xml'
    ])
    const emptyDocument = entryText(emptyBook, 'word/document.xml')
    expect(docxTexts(emptyDocument)).toEqual([''])
    expect(emptyDocument).toContain('<w:sectPr/>')
    expect(emptyDocument.endsWith('</w:document>')).toBe(true)

    const sparse = readZipEntries(
      buildDocxBuffer({
        title: '空书',
        chapters: [
          { order: 3, title: '', content: '' },
          { order: 4, title: '   ', content: '  \n\n' }
        ]
      })
    )
    const sparseDocument = entryText(sparse, 'word/document.xml')
    expect(docxTexts(sparseDocument)).toEqual(['空书', '第 3 章', '第 4 章'])
    expect(sparseDocument.match(/<w:p>/g)).toHaveLength(3)
    expect(sparseDocument).toContain('<w:sectPr/>')
    expect(sparseDocument.endsWith('</w:document>')).toBe(true)
  })

  it('is deterministic and applies modifiedAt to every zip entry', () => {
    const input = {
      title: '星海拾遗',
      chapters: [
        { order: 1, title: '雨夜', content: '雨夜降临。' },
        { order: 2, title: '无光之城', content: '第一行\r\n第二行' }
      ]
    }
    const date = new Date(Date.UTC(2026, 5, 1, 0, 0, 0))
    const first = buildDocxBuffer({ ...input, modifiedAt: date })
    const second = buildDocxBuffer({ ...input, modifiedAt: date })
    expect(first.equals(second)).toBe(true)

    const defaultFirst = buildDocxBuffer(input)
    const defaultSecond = buildDocxBuffer(input)
    expect(defaultFirst.equals(defaultSecond)).toBe(true)

    const later = buildDocxBuffer({
      ...input,
      modifiedAt: new Date(Date.UTC(2026, 5, 1, 0, 1, 0))
    })
    expect(first.equals(later)).toBe(false)

    for (const entry of readZipEntries(first)) {
      expect(entry.dosTime).toBe(0)
      expect(entry.dosDate).toBe(((2026 - 1980) << 9) | (6 << 5) | 1)
    }
    for (const entry of readZipEntries(defaultFirst)) {
      expect(entry.dosTime).toBe(0)
      expect(entry.dosDate).toBe(0x21)
    }
  })
})

describe('buildEpubBuffer', () => {
  it('writes entries in exact order with mimetype stored first', () => {
    const epub = buildEpubBuffer({
      projectId: 'project-42',
      title: '星海拾遗',
      chapters: SAMPLE_CHAPTERS,
      modifiedAt: new Date(Date.UTC(2026, 0, 2, 3, 4, 5))
    })
    const entries = readZipEntries(epub)

    expect(entries.map((entry) => entry.name)).toEqual([
      'mimetype',
      'META-INF/container.xml',
      'OEBPS/content.opf',
      'OEBPS/nav.xhtml',
      'OEBPS/styles.css',
      'OEBPS/chapter-001.xhtml',
      'OEBPS/chapter-002.xhtml',
      'OEBPS/chapter-003.xhtml'
    ])
    const mimetype = entries[0]!
    expect(mimetype.localOffset).toBe(0)
    expect(mimetype.method).toBe(0)
    expect(mimetype.data.toString('utf8')).toBe('application/epub+zip')
    expect(mimetype.compressedSize).toBe(20)
    expect(mimetype.uncompressedSize).toBe(20)
    expect(entries.every((entry) => entry.flags === 0x0800)).toBe(true)
    expect(entries.slice(1).every((entry) => entry.method === 8)).toBe(true)

    const container = entryText(entries, 'META-INF/container.xml')
    expect(container).toContain(
      '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
    )
    expect(container).toContain('full-path="OEBPS/content.opf"')
    expect(container).toContain('media-type="application/oebps-package+xml"')
    expectValidAmpersands(container)

    const styles = entryText(entries, 'OEBPS/styles.css')
    expect(styles).toContain('body')
    expect(styles).toContain('h1')
    expect(styles).toContain('p')
  })

  it('writes a valid OPF with metadata, manifest, and spine matching the entries', () => {
    const epub = buildEpubBuffer({
      projectId: 'project-42',
      title: '星海拾遗',
      chapters: SAMPLE_CHAPTERS,
      modifiedAt: new Date(Date.UTC(2026, 0, 2, 3, 4, 5))
    })
    const entries = readZipEntries(epub)
    const entryNames = entries.map((entry) => entry.name)
    const opf = entryText(entries, 'OEBPS/content.opf')

    expect(opf).toContain(
      '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id">'
    )
    expect(opf).toContain(
      '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
    )
    expect(opf).toContain(
      '<dc:identifier id="book-id">urn:novel-studio:project-42</dc:identifier>'
    )
    expect(opf).toContain('<dc:title>星海拾遗</dc:title>')
    expect(opf).toContain('<dc:language>zh-CN</dc:language>')
    expect(opf).toContain(
      '<meta property="dcterms:modified">2026-01-02T03:04:05Z</meta>'
    )
    expectValidAmpersands(opf)

    const manifest = opfManifestItems(opf)
    expect(manifest).toEqual([
      {
        id: 'nav',
        href: 'nav.xhtml',
        mediaType: 'application/xhtml+xml',
        properties: 'nav'
      },
      {
        id: 'styles',
        href: 'styles.css',
        mediaType: 'text/css',
        properties: undefined
      },
      {
        id: 'chapter-001',
        href: 'chapter-001.xhtml',
        mediaType: 'application/xhtml+xml',
        properties: undefined
      },
      {
        id: 'chapter-002',
        href: 'chapter-002.xhtml',
        mediaType: 'application/xhtml+xml',
        properties: undefined
      },
      {
        id: 'chapter-003',
        href: 'chapter-003.xhtml',
        mediaType: 'application/xhtml+xml',
        properties: undefined
      }
    ])
    const ids = manifest.map((item) => item.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const item of manifest) {
      expect(entryNames).toContain(`OEBPS/${item.href}`)
    }

    const spine = opfSpineIdrefs(opf)
    expect(spine).toEqual(['chapter-001', 'chapter-002', 'chapter-003'])
    for (const idref of spine) {
      const item = manifest.find((candidate) => candidate.id === idref)
      expect(item?.mediaType).toBe('application/xhtml+xml')
      expect(item?.href).toBe(`${idref}.xhtml`)
    }
  })

  it('writes nav.xhtml with escaped toc links matching chapter files in spine order', () => {
    const epub = buildEpubBuffer({
      projectId: 'project-42',
      title: '星海拾遗',
      chapters: SAMPLE_CHAPTERS,
      modifiedAt: new Date(Date.UTC(2026, 0, 2, 3, 4, 5))
    })
    const entries = readZipEntries(epub)
    const entryNames = entries.map((entry) => entry.name)
    const nav = entryText(entries, 'OEBPS/nav.xhtml')
    const opf = entryText(entries, 'OEBPS/content.opf')

    expect(nav.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>')).toBe(
      true
    )
    expect(nav).toContain(
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN" lang="zh-CN">'
    )
    expect(nav).toContain('<nav epub:type="toc" id="toc">')
    expect(nav).toContain('<h1>目录</h1>')
    expect(nav).toContain(
      '<link rel="stylesheet" type="text/css" href="styles.css"/>'
    )
    expectValidAmpersands(nav)

    const links = epubNavLinks(nav)
    expect(links).toEqual([
      { href: 'chapter-001.xhtml', label: '雨夜' },
      { href: 'chapter-002.xhtml', label: '无光之城' },
      { href: 'chapter-003.xhtml', label: '第 3 章' }
    ])
    const spine = opfSpineIdrefs(opf)
    links.forEach((link, index) => {
      expect(`OEBPS/${link.href}`).toBe(`OEBPS/${spine[index]}.xhtml`)
      expect(entryNames).toContain(`OEBPS/${link.href}`)
    })
  })

  it('writes valid chapter XHTML with headings, paragraphs, and blank lines skipped', () => {
    const epub = buildEpubBuffer({
      projectId: 'project-42',
      title: '星海拾遗',
      chapters: [
        {
          order: 1,
          title: '雨夜',
          content: '雨夜降临。\n\n影子开口了。  \n'
        },
        { order: 2, title: '', content: '' },
        { order: 12, title: '终章', content: 'A\r\n\r\nB' }
      ]
    })
    const entries = readZipEntries(epub)
    const nav = entryText(entries, 'OEBPS/nav.xhtml')
    const opf = entryText(entries, 'OEBPS/content.opf')

    expect(opfSpineIdrefs(opf)).toEqual([
      'chapter-001',
      'chapter-002',
      'chapter-003'
    ])
    expect(epubNavLinks(nav)).toEqual([
      { href: 'chapter-001.xhtml', label: '雨夜' },
      { href: 'chapter-002.xhtml', label: '第 2 章' },
      { href: 'chapter-003.xhtml', label: '终章' }
    ])

    const expectedHeadings = [
      '第 1 章 · 雨夜',
      '第 2 章',
      '第 12 章 · 终章'
    ]
    const expectedParagraphs = [
      ['雨夜降临。', '影子开口了。  '],
      [],
      ['A', 'B']
    ]
    expectedHeadings.forEach((heading, index) => {
      const file = `OEBPS/chapter-00${index + 1}.xhtml`
      const xhtml = entryText(entries, file)
      expect(
        xhtml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>')
      ).toBe(true)
      expect(xhtml).toContain(
        '<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN" lang="zh-CN">'
      )
      expect(xhtml).toContain(`<title>${heading}</title>`)
      expect(xhtml).toContain(`<h1>${heading}</h1>`)
      expect(xhtml).toContain(
        '<link rel="stylesheet" type="text/css" href="styles.css"/>'
      )
      expect(xhtml).toContain('</body>')
      expect(xhtml.endsWith('</html>')).toBe(true)
      expect(epubParagraphs(xhtml)).toEqual(expectedParagraphs[index])
      expectValidAmpersands(xhtml)
      expect(xhtml.indexOf('<h1>')).toBeLessThan(xhtml.indexOf('</h1>'))
    })

    const firstChapter = entryText(entries, 'OEBPS/chapter-001.xhtml')
    expect(firstChapter).toContain(
      '<p>影子开口了。  </p>'
    )
    expect(firstChapter).not.toContain('<p></p>')
    const emptyChapter = entryText(entries, 'OEBPS/chapter-002.xhtml')
    expect(emptyChapter).not.toContain('<p>')
  })

  it('escapes special characters and applies language and modified defaults', () => {
    const epub = buildEpubBuffer({
      projectId: 'proj & <1> "q" \'s\'',
      title: 'A & B <C> "D" \'E\'',
      language: 'en-US',
      chapters: [
        {
          order: 5,
          title: 'Q & <R> "S" \'T\'',
          content: 'x & y < z > q "r" \'s\'\n&amp; literal\n'
        }
      ]
    })
    const entries = readZipEntries(epub)
    const opf = entryText(entries, 'OEBPS/content.opf')
    const nav = entryText(entries, 'OEBPS/nav.xhtml')
    const chapter = entryText(entries, 'OEBPS/chapter-001.xhtml')

    expect(opf).toContain(
      '<dc:identifier id="book-id">urn:novel-studio:proj &amp; &lt;1&gt; &quot;q&quot; &apos;s&apos;</dc:identifier>'
    )
    expect(opf).toContain(
      '<dc:title>A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;</dc:title>'
    )
    expect(opf).toContain('<dc:language>en-US</dc:language>')
    expect(opf).toContain(
      '<meta property="dcterms:modified">1970-01-01T00:00:00Z</meta>'
    )
    expect(nav).toContain(
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en-US" lang="en-US">'
    )
    expect(nav).toContain(
      '<li><a href="chapter-001.xhtml">Q &amp; &lt;R&gt; &quot;S&quot; &apos;T&apos;</a></li>'
    )
    expect(chapter).toContain(
      '<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en-US" lang="en-US">'
    )
    const escapedHeading =
      '第 5 章 · Q &amp; &lt;R&gt; &quot;S&quot; &apos;T&apos;'
    expect(chapter).toContain(`<title>${escapedHeading}</title>`)
    expect(chapter).toContain(`<h1>${escapedHeading}</h1>`)
    expect(chapter).toContain(
      '<p>x &amp; y &lt; z &gt; q &quot;r&quot; &apos;s&apos;</p>'
    )
    expect(chapter).toContain('<p>&amp;amp; literal</p>')
    expect(epubParagraphs(chapter)).toEqual([
      'x & y < z > q "r" \'s\'',
      '&amp; literal'
    ])
    expectValidAmpersands(opf)
    expectValidAmpersands(nav)
    expectValidAmpersands(chapter)

    for (const entry of entries) {
      expect(entry.dosTime).toBe(0)
      expect(entry.dosDate).toBe(0x21)
    }
  })

  it('replaces XML 1.0-illegal control characters in OPF, nav, and chapter XHTML', () => {
    const epub = buildEpubBuffer({
      projectId: 'proj\u0000id\u000B',
      title: '书\u0000名\u000B\t标\uFFFE\uFFFF',
      chapters: [
        {
          order: 1,
          title: '章\u000C题\u000B尾\u0000',
          content: '第一\u000B段\u0000落\t保留\n第二\u000C段\uD800尾\n😀保留'
        }
      ]
    })
    const entries = readZipEntries(epub)
    const container = entryText(entries, 'META-INF/container.xml')
    const opf = entryText(entries, 'OEBPS/content.opf')
    const nav = entryText(entries, 'OEBPS/nav.xhtml')
    const chapter = entryText(entries, 'OEBPS/chapter-001.xhtml')

    for (const xml of [container, opf, nav, chapter]) {
      expectNoIllegalXmlChars(xml)
      expectValidAmpersands(xml)
    }
    expect(container).not.toContain('\uFFFD')
    expect(opf).toContain('urn:novel-studio:proj\uFFFDid\uFFFD')
    expect(opf).toContain(
      '<dc:title>书\uFFFD名\uFFFD\t标\uFFFD\uFFFD</dc:title>'
    )
    expect(opf).toContain('\uFFFD')
    expect(nav).toContain(
      '<li><a href="chapter-001.xhtml">章\uFFFD题\uFFFD尾\uFFFD</a></li>'
    )
    expect(nav).toContain('\uFFFD')
    expect(epubNavLinks(nav)).toEqual([
      { href: 'chapter-001.xhtml', label: '章\uFFFD题\uFFFD尾\uFFFD' }
    ])
    expect(chapter).toContain(
      '<title>第 1 章 · 章\uFFFD题\uFFFD尾\uFFFD</title>'
    )
    expect(chapter).toContain('<h1>第 1 章 · 章\uFFFD题\uFFFD尾\uFFFD</h1>')
    expect(chapter).toContain('\uFFFD')
    expect(chapter).toContain('\t')
    expect(chapter).toContain('\n')
    expect(epubParagraphs(chapter)).toEqual([
      '第一\uFFFD段\uFFFD落\t保留',
      '第二\uFFFD段\uFFFD尾',
      '😀保留'
    ])
  })

  it('builds a valid ePub with no chapters', () => {
    const epub = buildEpubBuffer({
      projectId: 'empty-project',
      title: '空书',
      chapters: []
    })
    const entries = readZipEntries(epub)
    expect(entries.map((entry) => entry.name)).toEqual([
      'mimetype',
      'META-INF/container.xml',
      'OEBPS/content.opf',
      'OEBPS/nav.xhtml',
      'OEBPS/styles.css'
    ])
    const opf = entryText(entries, 'OEBPS/content.opf')
    const nav = entryText(entries, 'OEBPS/nav.xhtml')
    expect(opfManifestItems(opf)).toEqual([
      {
        id: 'nav',
        href: 'nav.xhtml',
        mediaType: 'application/xhtml+xml',
        properties: 'nav'
      },
      {
        id: 'styles',
        href: 'styles.css',
        mediaType: 'text/css',
        properties: undefined
      }
    ])
    expect(opfSpineIdrefs(opf)).toEqual([])
    expect(epubNavLinks(nav)).toEqual([])
    expect(nav).toContain('<ol>')
    expect(nav).toContain('</ol>')
    expect(nav).not.toContain('<li>')
    expectValidAmpersands(opf)
    expectValidAmpersands(nav)
  })

  it('is deterministic and encodes modifiedAt in UTC for OPF and zip entries', () => {
    const input = {
      projectId: 'project-42',
      title: '星海拾遗',
      chapters: SAMPLE_CHAPTERS
    }
    const date = new Date(Date.UTC(2026, 11, 16, 8, 30, 45))
    const first = buildEpubBuffer({ ...input, modifiedAt: date })
    const second = buildEpubBuffer({ ...input, modifiedAt: date })
    expect(first.equals(second)).toBe(true)

    const defaultFirst = buildEpubBuffer(input)
    const defaultSecond = buildEpubBuffer(input)
    expect(defaultFirst.equals(defaultSecond)).toBe(true)
    expect(entryText(readZipEntries(defaultFirst), 'OEBPS/content.opf')).toContain(
      '<meta property="dcterms:modified">1970-01-01T00:00:00Z</meta>'
    )

    const explicitEntries = readZipEntries(first)
    expect(entryText(explicitEntries, 'OEBPS/content.opf')).toContain(
      '<meta property="dcterms:modified">2026-12-16T08:30:45Z</meta>'
    )
    for (const entry of explicitEntries) {
      expect(entry.dosTime).toBe((8 << 11) | (30 << 5) | 22)
      expect(entry.dosDate).toBe(((2026 - 1980) << 9) | (12 << 5) | 16)
    }

    const invalidEntries = readZipEntries(
      buildEpubBuffer({ ...input, modifiedAt: new Date(Number.NaN) })
    )
    expect(entryText(invalidEntries, 'OEBPS/content.opf')).toContain(
      '<meta property="dcterms:modified">1970-01-01T00:00:00Z</meta>'
    )
    for (const entry of invalidEntries) {
      expect(entry.dosTime).toBe(0)
      expect(entry.dosDate).toBe(0x21)
    }

    const differentTitle = buildEpubBuffer({
      ...input,
      title: '另一本书',
      modifiedAt: date
    })
    expect(first.equals(differentTitle)).toBe(false)
  })
})
