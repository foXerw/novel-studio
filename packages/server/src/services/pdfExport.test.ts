import { AppError } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { buildPdfBuffer } from './pdfExport'
import {
  buildTestTrueTypeFont,
  decodePdfTextForTest,
  pdfObjectBodiesForTest,
  pdfXrefForTest,
  readPdfStreamForTest
} from './pdfTestUtils'
import { parseTrueTypeFont } from './truetypeFont'

const MODIFIED_AT = new Date('2026-12-18T01:02:03.000Z')

function defaultFont() {
  return parseTrueTypeFont(buildTestTrueTypeFont())
}

function bodiesText(pdf: Buffer): string[] {
  return [...pdfObjectBodiesForTest(pdf).values()].map((body) => body.toString('latin1'))
}

function pageCount(pdf: Buffer): number {
  return bodiesText(pdf).filter((text) => /\/Type \/Page\b/.test(text)).length
}

function normalize(text: string): string {
  return text.replace(/\s+/g, '')
}

describe('buildPdfBuffer', () => {
  it('writes a valid PDF structure with embedded font program and metadata', () => {
    const font = defaultFont()
    const pdf = buildPdfBuffer({
      title: '星海',
      chapters: [
        { order: 1, title: '雨夜', content: '雨落在城墙上。\n\n少年听见低语。' },
        { order: 2, title: '归途', content: '第二章正文。' }
      ],
      font,
      modifiedAt: MODIFIED_AT
    })

    expect(pdf.subarray(0, 9).toString('latin1')).toBe('%PDF-1.4\n')
    expect(
      pdf.subarray(9, 14).equals(Buffer.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3]))
    ).toBe(true)
    expect(pdf.subarray(-6).toString('latin1')).toBe('%%EOF\n')

    const xref = pdfXrefForTest(pdf)
    expect(xref.size).toBeGreaterThan(10)
    for (let objectNumber = 1; objectNumber < xref.size; objectNumber += 1) {
      const offset = xref.offsets[objectNumber] ?? -1
      expect(
        pdf.subarray(offset, offset + `${objectNumber} 0 obj\n`.length).toString('latin1')
      ).toBe(`${objectNumber} 0 obj\n`)
    }
    const tail = pdf.subarray(xref.xrefOffset).toString('latin1')
    expect(tail).toContain(`xref\n0 ${xref.size}\n`)
    expect(tail).toContain(`/Size ${xref.size}`)
    expect(tail).toContain('/Root 1 0 R')
    expect(tail).toContain('/Info 9 0 R')
    expect(tail).toContain(`startxref\n${xref.xrefOffset}\n%%EOF\n`)

    const texts = bodiesText(pdf)
    expect(texts.some((text) => text.includes('/Type /Catalog') && text.includes('/Pages 2 0 R'))).toBe(true)
    const pagesObject = texts.find((text) => text.includes('/Type /Pages'))
    expect(pagesObject).toContain('/Count 1')
    expect(pagesObject).toMatch(/\/Kids \[ \d+ 0 R \]/)
    const pageObject = texts.find((text) => /\/Type \/Page\b/.test(text))
    expect(pageObject).toContain('/MediaBox [0 0 595 842]')
    expect(pageObject).toContain('/Resources << /Font << /F1 3 0 R >> >>')

    expect(texts[2]).toContain('/Subtype /Type0')
    expect(texts[2]).toContain('/BaseFont /NovelTestFont')
    expect(texts[2]).toContain('/Encoding /Identity-H')
    expect(texts[2]).toContain('/DescendantFonts [4 0 R]')
    expect(texts[2]).toContain('/ToUnicode 8 0 R')
    expect(texts[3]).toContain('/Subtype /CIDFontType2')
    expect(texts[3]).toContain('/FontDescriptor 5 0 R')
    expect(texts[3]).toContain('/CIDToGIDMap 7 0 R')
    expect(texts[3]).toContain('/DW 1000')
    expect(texts[3]).toContain('/W [1 [')
    expect(texts[3]).toContain('/Registry (Adobe)')
    expect(texts[3]).toContain('/Ordering (Identity)')
    expect(texts[4]).toContain('/FontFile2 6 0 R')
    expect(texts[4]).toContain('/Flags 4')
    expect(texts[4]).toContain('/FontBBox [0 -200 1000 800]')
    expect(texts[4]).toContain('/Ascent 800')
    expect(texts[4]).toContain('/Descent -200')

    expect(texts[8]).toContain('/Producer (Novel Studio)')
    expect(texts[8]).toContain('/CreationDate (D:20261218010203Z)')
    expect(texts[8]).toContain('/Title <FEFF661F6D77>')

    expect(texts[5]).toContain('/Length1 ' + String(font.data.length))
    expect(texts[5]).toContain('/Filter /FlateDecode')
    expect(readPdfStreamForTest(pdf, 6).equals(font.data)).toBe(true)

    const cidMap = readPdfStreamForTest(pdf, 7)
    expect(cidMap.length).toBeGreaterThan(2)
    expect(cidMap.readUInt16BE(0)).toBe(0)

    const toUnicode = readPdfStreamForTest(pdf, 8).toString('latin1')
    expect(toUnicode).toContain('/CIDInit /ProcSet findresource begin')
    expect(toUnicode).toContain('/CMapName /Adobe-Identity-UCS def')
    expect(toUnicode).toContain('1 begincodespacerange')
    expect(toUnicode).toContain('<0000> <FFFF>')
    expect(toUnicode).toContain('<0001> <661F>')
    expect(toUnicode).toContain('<0002> <6D77>')

    expect(normalize(decodePdfTextForTest(pdf))).toBe(
      '星海第1章雨夜雨落在城墙上。少年听见低语。第2章归途第二章正文。'
    )
  })

  it('maps CIDs to glyphs and Unicode, falling back to glyph 0 for missing characters', () => {
    const chars = 'AB第一章的雨夜星海\u{20000}'
    const font = parseTrueTypeFont(buildTestTrueTypeFont({ chars }))
    const pdf = buildPdfBuffer({
      title: '星海',
      chapters: [{ order: 1, title: '雨夜', content: 'A\u{20000}B 缺字' }],
      font,
      modifiedAt: new Date(0)
    })

    const bodies = pdfObjectBodiesForTest(pdf)
    const cidMap = readPdfStreamForTest(pdf, 7)
    const toUnicode = readPdfStreamForTest(pdf, 8).toString('latin1')
    const cidFont = bodies.get(4)?.toString('latin1') ?? ''
    const widthMatch = /\/W \[1 \[([^\]]*)\]\]/.exec(cidFont)
    expect(widthMatch).not.toBeNull()
    const widths = (widthMatch?.[1] ?? '').trim().split(/\s+/).map(Number)

    expect(toUnicode).toContain('<0001> <661F>')
    expect(toUnicode).toContain('<0002> <6D77>')
    expect(toUnicode).toContain('<D840DC00>')

    const cidFor = (hex: string): number => {
      const match = new RegExp(`<([0-9A-F]{4})> <${hex}>`).exec(toUnicode)
      expect(match, `missing CID mapping for ${hex}`).not.toBeNull()
      return Number.parseInt(match?.[1] ?? '0', 16)
    }
    const supplementaryCid = cidFor('D840DC00')
    expect(cidMap.readUInt16BE(supplementaryCid * 2)).toBe(
      font.glyphIdForCodePoint(0x20000)
    )
    expect(widths[supplementaryCid - 1]).toBe(1000)

    const missingCid = cidFor('7F3A')
    expect(cidMap.readUInt16BE(missingCid * 2)).toBe(0)
    expect(widths[missingCid - 1]).toBe(1000)

    const aCid = cidFor('0041')
    expect(cidMap.readUInt16BE(aCid * 2)).toBe(font.glyphIdForCodePoint(0x41))
    expect(widths[aCid - 1]).toBe(500)
    expect(cidMap.readUInt16BE(cidFor('0020') * 2)).toBe(font.glyphIdForCodePoint(0x20))
    expect(widths[cidFor('0020') - 1]).toBe(250)

    expect(normalize(decodePdfTextForTest(pdf))).toBe('星海第1章雨夜A\u{20000}B缺字')
  })

  it('splits ToUnicode mappings into beginbfchar blocks of at most 100 entries', () => {
    const extraChars = Array.from({ length: 80 }, (_, index) =>
      String.fromCodePoint(0x4e00 + index)
    ).join('')
    const ascii = Array.from({ length: 0x7e - 0x20 + 1 }, (_, index) =>
      String.fromCharCode(0x20 + index)
    ).join('')
    const chars = `${ascii}${extraChars}字`
    const font = parseTrueTypeFont(buildTestTrueTypeFont({ chars }))
    const content = `${extraChars}${ascii}`
    const pdf = buildPdfBuffer({
      title: '字',
      chapters: [{ order: 1, title: '', content }],
      font
    })

    const toUnicode = readPdfStreamForTest(pdf, 8).toString('latin1')
    const blocks = [...toUnicode.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)]
    expect(blocks.length).toBeGreaterThan(1)
    let total = 0
    for (const block of blocks) {
      const entries = [...(block[1] ?? '').matchAll(/<[0-9A-F]{4}> <[0-9A-F]{4,}>/g)]
      expect(entries.length).toBeGreaterThan(0)
      expect(entries.length).toBeLessThanOrEqual(100)
      total += entries.length
    }
    expect(total).toBeGreaterThan(170)
    expect(normalize(decodePdfTextForTest(pdf))).toBe(
      normalize(`字第 1 章${content}`)
    )
  })

  it('wraps long Chinese text and paginates while keeping coordinates inside margins', () => {
    const font = defaultFont()
    const sentence = '雨落在无光之城的城墙上，少年听见影子低语。'
    const content = sentence.repeat(300)
    const pdf = buildPdfBuffer({
      title: '长篇',
      chapters: [{ order: 1, title: '第一章', content }],
      font,
      modifiedAt: MODIFIED_AT
    })

    expect(pageCount(pdf)).toBeGreaterThan(3)
    const decoded = decodePdfTextForTest(pdf)
    expect(normalize(decoded)).toBe(normalize(`长篇第 1 章 第一章${content}`))
    const lines = decoded.split('\n')
    expect(lines.length).toBeGreaterThan(150)
    for (const line of lines) {
      expect(Array.from(line).length).toBeLessThanOrEqual(38)
    }

    const bodies = pdfObjectBodiesForTest(pdf)
    for (const body of bodies.values()) {
      const text = body.toString('latin1')
      if (!text.includes('/Type /Page')) continue
      const contentsMatch = /\/Contents (\d+) 0 R/.exec(text)
      if (contentsMatch === null) continue
      const stream = readPdfStreamForTest(pdf, Number(contentsMatch[1])).toString('latin1')
      const positions = [...stream.matchAll(/1 0 0 1 ([-\d.]+) ([-\d.]+) Tm/g)]
      expect(positions.length).toBeGreaterThan(0)
      for (const position of positions) {
        const x = Number(position[1])
        const y = Number(position[2])
        expect(x).toBeGreaterThanOrEqual(64)
        expect(x).toBeLessThanOrEqual(595 - 64)
        expect(y).toBeGreaterThanOrEqual(72)
        expect(y).toBeLessThanOrEqual(842 - 72)
      }
    }
  })

  it('avoids splitting ASCII words when wrapping and preserves special characters', () => {
    const font = defaultFont()
    const content = `${'一'.repeat(36)} hello world ("quotes") \\ slash <angle> & ampersand`
    const pdf = buildPdfBuffer({
      title: '星海',
      chapters: [{ order: 1, title: '雨夜', content }],
      font,
      modifiedAt: MODIFIED_AT
    })

    const decoded = decodePdfTextForTest(pdf)
    const lines = decoded.split('\n')
    const wordLine = lines.find((line) => line.startsWith('一'))
    expect(wordLine).toBeDefined()
    expect(wordLine?.endsWith(' hello')).toBe(true)
    expect(lines.some((line) => line.startsWith(' world'))).toBe(true)
    expect(decoded).toContain('"quotes"')
    expect(decoded).toContain('\\ slash')
    expect(decoded).toContain('<angle>')
    expect(decoded).toContain('& ampersand')
    expect(normalize(decoded)).toBe(
      normalize(`星海第 1 章 雨夜${content}`)
    )
  })

  it('produces valid PDFs for empty chapters and deterministic output for a fixed date', () => {
    const font = defaultFont()
    const empty = buildPdfBuffer({ title: '空书', chapters: [], font })
    expect(pageCount(empty)).toBe(1)
    expect(normalize(decodePdfTextForTest(empty))).toBe('空书')
    expect(empty.toString('latin1')).toContain('/CreationDate (D:19700101000000Z)')

    const emptyContent = buildPdfBuffer({
      title: '空书',
      chapters: [{ order: 1, title: '', content: '' }],
      font
    })
    expect(normalize(decodePdfTextForTest(emptyContent))).toBe('空书第1章')

    const input = {
      title: '星海',
      chapters: [{ order: 1, title: '雨夜', content: '雨落在城墙上。' }],
      font,
      modifiedAt: MODIFIED_AT
    }
    const first = buildPdfBuffer(input)
    const second = buildPdfBuffer(input)
    expect(first.equals(second)).toBe(true)
    const later = buildPdfBuffer({ ...input, modifiedAt: new Date('2026-12-19T01:02:03.000Z') })
    expect(first.equals(later)).toBe(false)
    expect(later.toString('latin1')).toContain('/CreationDate (D:20261219010203Z)')

    const invalidDate = buildPdfBuffer({ ...input, modifiedAt: new Date('not a date') })
    expect(invalidDate.toString('latin1')).toContain('/CreationDate (D:19700101000000Z)')
  })

  it('rejects text with more unique code points than CIDs can address', () => {
    const font = defaultFont()
    const content = Array.from({ length: 65536 }, (_, index) =>
      String.fromCodePoint(0x10000 + index)
    ).join('')
    try {
      buildPdfBuffer({
        title: '书',
        chapters: [{ order: 1, title: '', content }],
        font
      })
      throw new Error('expected buildPdfBuffer to throw')
    } catch (error) {
      expect(error).toBeInstanceOf(AppError)
      if (error instanceof AppError) {
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe('PDF 导出文本包含过多不同字符')
      }
    }
  })

  it('keeps output byte-identical when layout is omitted or the defaults are passed explicitly', () => {
    const font = defaultFont()
    const base = {
      title: '星海',
      chapters: [{ order: 1, title: '雨夜', content: '雨落在城墙上。\n\n少年听见低语。' }],
      font,
      modifiedAt: MODIFIED_AT
    }
    const omitted = buildPdfBuffer(base)
    expect(
      buildPdfBuffer({ ...base, layout: { bodyFontSize: 12, marginX: 64, marginY: 72 } }).equals(
        omitted
      )
    ).toBe(true)
  })

  it('applies custom body font size and margins, scaling headings and pagination deterministically', () => {
    const font = defaultFont()
    const content = '雨落在无光之城的城墙上。'.repeat(60)
    const base = {
      title: '星海',
      chapters: [{ order: 1, title: '第一章', content }],
      font,
      modifiedAt: MODIFIED_AT
    }
    const layout = { bodyFontSize: 16, marginX: 40, marginY: 40 }
    const defaultPdf = buildPdfBuffer(base)
    const customPdf = buildPdfBuffer({ ...base, layout })
    expect(customPdf.equals(defaultPdf)).toBe(false)
    expect(buildPdfBuffer({ ...base, layout: { ...layout } }).equals(customPdf)).toBe(true)
    expect(normalize(decodePdfTextForTest(customPdf))).toBe(
      normalize(decodePdfTextForTest(defaultPdf))
    )
    expect(pageCount(customPdf)).toBeGreaterThanOrEqual(pageCount(defaultPdf))

    const sizes = new Set<number>()
    let bodyLines = 0
    for (const body of pdfObjectBodiesForTest(customPdf).values()) {
      const text = body.toString('latin1')
      if (!text.includes('/Type /Page')) continue
      const match = /\/Contents (\d+) 0 R/.exec(text)
      if (match === null) continue
      const stream = readPdfStreamForTest(customPdf, Number(match[1])).toString('latin1')
      for (const line of stream.split('\n')) {
        const op = /^BT \/F1 ([\d.]+) Tf 1 0 0 1 ([-\d.]+) ([-\d.]+) Tm /.exec(line)
        if (op === null) continue
        const fontSize = Number(op[1])
        const x = Number(op[2])
        const y = Number(op[3])
        sizes.add(fontSize)
        expect(x).toBeGreaterThanOrEqual(40)
        expect(x).toBeLessThanOrEqual(595 - 40)
        expect(y).toBeGreaterThanOrEqual(40)
        expect(y).toBeLessThanOrEqual(842 - 40)
        if (fontSize === 16) bodyLines += 1
      }
    }
    // Title 20×16/12 → 27, heading 16×16/12 → 21, body 16.
    expect([...sizes].sort((a, b) => a - b)).toEqual([16, 21, 27])
    expect(bodyLines).toBeGreaterThan(0)
  })


  it('lays out A5 pages with a 420×595 MediaBox and coordinates inside the paper', () => {
    const font = defaultFont()
    const content = '雨落在无光之城的城墙上。'.repeat(40)
    const base = {
      title: '星海',
      chapters: [{ order: 1, title: '第一章', content }],
      font,
      modifiedAt: MODIFIED_AT
    }
    const a4 = buildPdfBuffer(base)
    const layout = { paper: 'A5' as const, bodyFontSize: 12, marginX: 64, marginY: 72 }
    const a5 = buildPdfBuffer({ ...base, layout })
    const a5Again = buildPdfBuffer({ ...base, layout: { ...layout } })
    expect(a5.equals(a4)).toBe(false)
    expect(a5.equals(a5Again)).toBe(true)
    expect(normalize(decodePdfTextForTest(a5))).toBe(normalize(decodePdfTextForTest(a4)))
    expect(pageCount(a5)).toBeGreaterThanOrEqual(pageCount(a4))

    let pageObjects = 0
    for (const body of pdfObjectBodiesForTest(a5).values()) {
      const text = body.toString('latin1')
      if (!/\/Type \/Page\b/.test(text)) continue
      pageObjects += 1
      expect(text).toContain('/MediaBox [0 0 420 595]')
      const match = /\/Contents (\d+) 0 R/.exec(text)
      if (match === null) continue
      const stream = readPdfStreamForTest(a5, Number(match[1])).toString('latin1')
      for (const line of stream.split('\n')) {
        const op = /^BT \/F1 ([\d.]+) Tf 1 0 0 1 ([-\d.]+) ([-\d.]+) Tm /.exec(line)
        if (op === null) continue
        const x = Number(op[2])
        const y = Number(op[3])
        expect(x).toBeGreaterThanOrEqual(64)
        expect(x).toBeLessThanOrEqual(420 - 64)
        expect(y).toBeGreaterThanOrEqual(72)
        expect(y).toBeLessThanOrEqual(595 - 72)
      }
    }
    expect(pageObjects).toBeGreaterThan(1)
  })


  it('lays out landscape pages by swapping the paper dimensions', () => {
    const font = defaultFont()
    const content = '雨落在无光之城的城墙上。'.repeat(40)
    const base = {
      title: '星海',
      chapters: [{ order: 1, title: '第一章', content }],
      font,
      modifiedAt: MODIFIED_AT
    }
    const portraitA4 = buildPdfBuffer(base)
    const layoutA4Landscape = {
      paper: 'A4' as const,
      orientation: 'landscape' as const,
      bodyFontSize: 12,
      marginX: 64,
      marginY: 72
    }
    const landscapeA4 = buildPdfBuffer({ ...base, layout: { orientation: 'landscape', bodyFontSize: 12, marginX: 64, marginY: 72 } })
    const landscapeA4Explicit = buildPdfBuffer({ ...base, layout: layoutA4Landscape })
    expect(landscapeA4.equals(portraitA4)).toBe(false)
    expect(landscapeA4.equals(landscapeA4Explicit)).toBe(true)
    expect(normalize(decodePdfTextForTest(landscapeA4))).toBe(normalize(decodePdfTextForTest(portraitA4)))
    expect(pageCount(landscapeA4)).toBeLessThanOrEqual(pageCount(portraitA4))

    const landscapeA5 = buildPdfBuffer({
      ...base,
      layout: { paper: 'A5', orientation: 'landscape', bodyFontSize: 12, marginX: 64, marginY: 72 }
    })
    expect(normalize(decodePdfTextForTest(landscapeA5))).toBe(normalize(decodePdfTextForTest(portraitA4)))

    const cases: Array<[Buffer, number, number]> = [
      [landscapeA4, 842, 595],
      [landscapeA5, 595, 420]
    ]
    for (const [pdf, width, height] of cases) {
      let pageObjects = 0
      for (const body of pdfObjectBodiesForTest(pdf).values()) {
        const text = body.toString('latin1')
        if (!/\/Type \/Page\b/.test(text)) continue
        pageObjects += 1
        expect(text).toContain(`/MediaBox [0 0 ${width} ${height}]`)
        const match = /\/Contents (\d+) 0 R/.exec(text)
        if (match === null) continue
        const stream = readPdfStreamForTest(pdf, Number(match[1])).toString('latin1')
        for (const line of stream.split('\n')) {
          const op = /^BT \/F1 ([\d.]+) Tf 1 0 0 1 ([-\d.]+) ([-\d.]+) Tm /.exec(line)
          if (op === null) continue
          const x = Number(op[2])
          const y = Number(op[3])
          expect(x).toBeGreaterThanOrEqual(64)
          expect(x).toBeLessThanOrEqual(width - 64)
          expect(y).toBeGreaterThanOrEqual(72)
          expect(y).toBeLessThanOrEqual(height - 72)
        }
      }
      expect(pageObjects).toBeGreaterThanOrEqual(1)
    }
  })
})
