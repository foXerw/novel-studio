import { deflateSync } from 'node:zlib'
import {
  AppError,
  type PdfLayoutOptions,
  type PdfOrientation,
  type PdfPaper
} from '@novel-studio/core'
import type { PublishingChapter } from './publishingExport'
import type { TrueTypeFont } from './truetypeFont'

/**
 * Pure PDF 1.4 publisher for canon manuscripts. Lays out the book title,
 * chapter headings, and body paragraphs on A4 pages with CJK-aware wrapping
 * and pagination, then writes a minimal PDF with a Type0/Identity-H CID font,
 * a CID→GID map, widths, a ToUnicode CMap, and the full TrueType font program
 * embedded as a Flate-compressed FontFile2 stream. Output is deterministic for
 * a given input and `modifiedAt`.
 */

export interface PdfExportOptions {
  title: string
  chapters: readonly PublishingChapter[]
  font: TrueTypeFont
  modifiedAt?: Date
  /** Optional layout overrides; omitted fields fall back to the M10 defaults. */
  layout?: PdfLayoutOptions
}

export const PDF_PAGE_WIDTH = 595
export const PDF_PAGE_HEIGHT = 842
export const PDF_A5_WIDTH = 420
export const PDF_A5_HEIGHT = 595

/** Default PDF layout; matches the M10 constants so default output is unchanged. */
export const DEFAULT_PDF_LAYOUT: Readonly<Required<PdfLayoutOptions>> = {
  paper: 'A4',
  orientation: 'portrait',
  bodyFontSize: 12,
  marginX: 64,
  marginY: 72
}

interface ResolvedPdfLayout {
  paper: PdfPaper
  orientation: PdfOrientation
  pageWidth: number
  pageHeight: number
  marginX: number
  marginY: number
  contentWidth: number
  titleFontSize: number
  titleLeading: number
  titleSpaceAfter: number
  headingFontSize: number
  headingLeading: number
  headingSpaceBefore: number
  headingSpaceAfter: number
  bodyFontSize: number
  bodyLeading: number
  paragraphSpaceAfter: number
}

function clampLayoutInteger(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number
): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback
  }
  return Math.min(max, Math.max(min, Math.round(value)))
}

function resolveLayout(layout: PdfLayoutOptions | undefined): ResolvedPdfLayout {
  const paper: PdfPaper = layout?.paper === 'A5' ? 'A5' : 'A4'
  const orientation: PdfOrientation = layout?.orientation === 'landscape' ? 'landscape' : 'portrait'
  const portraitWidth = paper === 'A5' ? PDF_A5_WIDTH : PDF_PAGE_WIDTH
  const portraitHeight = paper === 'A5' ? PDF_A5_HEIGHT : PDF_PAGE_HEIGHT
  const pageWidth = orientation === 'landscape' ? portraitHeight : portraitWidth
  const pageHeight = orientation === 'landscape' ? portraitWidth : portraitHeight
  const bodyFontSize = clampLayoutInteger(
    layout?.bodyFontSize,
    10,
    18,
    DEFAULT_PDF_LAYOUT.bodyFontSize
  )
  const marginX = clampLayoutInteger(layout?.marginX, 40, 100, DEFAULT_PDF_LAYOUT.marginX)
  const marginY = clampLayoutInteger(layout?.marginY, 40, 120, DEFAULT_PDF_LAYOUT.marginY)
  const scale = bodyFontSize / 12
  const titleFontSize = Math.round(20 * scale)
  const headingFontSize = Math.round(16 * scale)
  return {
    paper,
    orientation,
    pageWidth,
    pageHeight,
    marginX,
    marginY,
    contentWidth: pageWidth - marginX * 2,
    titleFontSize,
    titleLeading: Math.round(titleFontSize * 1.4),
    titleSpaceAfter: Math.round(14 * scale),
    headingFontSize,
    headingLeading: Math.round(headingFontSize * 1.5),
    headingSpaceBefore: Math.round(14 * scale),
    headingSpaceAfter: Math.round(8 * scale),
    bodyFontSize,
    bodyLeading: Math.round((bodyFontSize * 19) / 12),
    paragraphSpaceAfter: Math.round(6 * scale)
  }
}
const MAX_CIDS = 65535
const TOO_MANY_CHARACTERS_MESSAGE = 'PDF 导出文本包含过多不同字符'
const DEFAULT_CREATION_DATE = 'D:19700101000000Z'

interface LogicalLine {
  text: string
  fontSize: number
  leading: number
  centered: boolean
  spaceBefore: number
  spaceAfter: number
}

interface DrawLine {
  text: string
  fontSize: number
  x: number
  y: number
}

function charUnits(font: TrueTypeFont, codePoint: number): number {
  const glyphId = font.glyphIdForCodePoint(codePoint)
  if (glyphId !== 0) {
    return Math.round((font.glyphWidth(glyphId) * 1000) / font.unitsPerEm)
  }
  return codePoint === 0x20 ? 250 : 1000
}

function textWidth(text: string, fontSize: number, font: TrueTypeFont): number {
  let units = 0
  for (const character of text) {
    units += charUnits(font, character.codePointAt(0) ?? 0)
  }
  return (units * fontSize) / 1000
}

function isWordCharacter(codePoint: number): boolean {
  return (
    (codePoint >= 0x30 && codePoint <= 0x39) ||
    (codePoint >= 0x41 && codePoint <= 0x5a) ||
    (codePoint >= 0x61 && codePoint <= 0x7a) ||
    codePoint === 0x5f
  )
}

function wrapText(
  text: string,
  fontSize: number,
  maxWidth: number,
  font: TrueTypeFont
): string[] {
  const characters = Array.from(text)
  if (characters.length === 0) return ['']
  const widthOf = (character: string): number =>
    (charUnits(font, character.codePointAt(0) ?? 0) * fontSize) / 1000
  const lines: string[] = []
  let current: string[] = []
  let currentWidth = 0

  for (const character of characters) {
    const width = widthOf(character)
    if (current.length > 0 && currentWidth + width > maxWidth) {
      const incomingCodePoint = character.codePointAt(0) ?? 0
      const last = current[current.length - 1] ?? ''
      const lastCodePoint = last.codePointAt(0) ?? 0
      let carry: string[] = []
      if (isWordCharacter(incomingCodePoint) && isWordCharacter(lastCodePoint)) {
        let boundary = current.length
        while (
          boundary > 0 &&
          isWordCharacter(current[boundary - 1]?.codePointAt(0) ?? 0)
        ) {
          boundary -= 1
        }
        if (boundary > 0) {
          carry = current.splice(boundary)
          currentWidth = carry.reduce((sum, item) => sum + widthOf(item), 0)
        }
      }
      lines.push(current.join(''))
      current = carry
      currentWidth = carry.reduce((sum, item) => sum + widthOf(item), 0)
    }
    current.push(character)
    currentWidth += width
  }
  lines.push(current.join(''))
  return lines
}

function headingText(order: number, title: string): string {
  const trimmed = title.trim()
  return trimmed === '' ? `第 ${order} 章` : `第 ${order} 章 ${trimmed}`
}

function buildLogicalLines(
  options: PdfExportOptions,
  layout: ResolvedPdfLayout
): LogicalLine[] {
  const { font } = options
  const logical: LogicalLine[] = []

  if (options.title.length > 0) {
    const titleLines = wrapText(options.title, layout.titleFontSize, layout.contentWidth, font)
    titleLines.forEach((text, index) => {
      logical.push({
        text,
        fontSize: layout.titleFontSize,
        leading: layout.titleLeading,
        centered: true,
        spaceBefore: 0,
        spaceAfter: index === titleLines.length - 1 ? layout.titleSpaceAfter : 0
      })
    })
  }

  for (const chapter of options.chapters) {
    const headingLines = wrapText(
      headingText(chapter.order, chapter.title),
      layout.headingFontSize,
      layout.contentWidth,
      font
    )
    headingLines.forEach((text, index) => {
      logical.push({
        text,
        fontSize: layout.headingFontSize,
        leading: layout.headingLeading,
        centered: false,
        spaceBefore: index === 0 ? layout.headingSpaceBefore : 0,
        spaceAfter: index === headingLines.length - 1 ? layout.headingSpaceAfter : 0
      })
    })

    for (const paragraph of chapter.content.split(/\r?\n/)) {
      if (paragraph.trim() === '') continue
      const bodyLines = wrapText(paragraph, layout.bodyFontSize, layout.contentWidth, font)
      bodyLines.forEach((text, index) => {
        logical.push({
          text,
          fontSize: layout.bodyFontSize,
          leading: layout.bodyLeading,
          centered: false,
          spaceBefore: 0,
          spaceAfter: index === bodyLines.length - 1 ? layout.paragraphSpaceAfter : 0
        })
      })
    }
  }
  return logical
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function paginate(
  logical: readonly LogicalLine[],
  font: TrueTypeFont,
  layout: ResolvedPdfLayout
): DrawLine[][] {
  const pages: DrawLine[][] = []
  let current: DrawLine[] = []
  let cursorY = layout.pageHeight - layout.marginY
  let atTop = true

  const startNewPage = (): void => {
    if (current.length > 0) {
      pages.push(current)
      current = []
    }
    cursorY = layout.pageHeight - layout.marginY
    atTop = true
  }

  for (const line of logical) {
    const spaceBefore = atTop ? 0 : line.spaceBefore
    if (!atTop && cursorY - spaceBefore - line.leading < layout.marginY) {
      startNewPage()
    }
    const effectiveSpaceBefore = atTop ? 0 : line.spaceBefore
    cursorY -= effectiveSpaceBefore
    const baselineY = cursorY - line.fontSize
    const x = line.centered
      ? (layout.pageWidth - textWidth(line.text, line.fontSize, font)) / 2
      : layout.marginX
    current.push({
      text: line.text,
      fontSize: line.fontSize,
      x: round2(x),
      y: round2(baselineY)
    })
    cursorY -= line.leading
    if (line.spaceAfter > 0) {
      cursorY -= line.spaceAfter
    }
    atTop = false
  }

  if (current.length > 0) {
    pages.push(current)
  }
  if (pages.length === 0) {
    pages.push([])
  }
  return pages
}

function utf16BeHex(text: string): string {
  let hex = ''
  for (let index = 0; index < text.length; index += 1) {
    hex += text.charCodeAt(index).toString(16).toUpperCase().padStart(4, '0')
  }
  return hex
}

function codePointUtf16BeHex(codePoint: number): string {
  return utf16BeHex(String.fromCodePoint(codePoint))
}

function buildToUnicodeCMap(codePoints: readonly number[]): string {
  let cmap = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
`
  for (let start = 0; start < codePoints.length; start += 100) {
    const chunk = codePoints.slice(start, start + 100)
    cmap += `${chunk.length} beginbfchar\n`
    chunk.forEach((codePoint, index) => {
      const cid = (start + index + 1).toString(16).toUpperCase().padStart(4, '0')
      cmap += `<${cid}> <${codePointUtf16BeHex(codePoint)}>\n`
    })
    cmap += 'endbfchar\n'
  }
  cmap += `endcmap
CMapName currentdict /CMap defineresource pop
end
end
`
  return cmap
}

function padTwo(value: number): string {
  return String(value).padStart(2, '0')
}

function formatPdfDate(modifiedAt?: Date): string {
  const valid =
    modifiedAt instanceof Date && !Number.isNaN(modifiedAt.getTime())
  const date = valid && modifiedAt instanceof Date ? modifiedAt : new Date(0)
  if (!valid) return DEFAULT_CREATION_DATE
  return `D:${String(date.getUTCFullYear()).padStart(4, '0')}${padTwo(
    date.getUTCMonth() + 1
  )}${padTwo(date.getUTCDate())}${padTwo(date.getUTCHours())}${padTwo(
    date.getUTCMinutes()
  )}${padTwo(date.getUTCSeconds())}Z`
}

function formatNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100
  if (Number.isInteger(rounded)) return String(rounded)
  return rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
}

function toUnit1000(font: TrueTypeFont, value: number): number {
  return Math.round((value * 1000) / font.unitsPerEm)
}

function streamObject(dictionary: string, data: Buffer): Buffer {
  const dictPart = dictionary.length > 0 ? ` ${dictionary}` : ''
  return Buffer.concat([
    Buffer.from(`<<${dictPart} /Length ${data.length} >>\nstream\n`, 'latin1'),
    data,
    Buffer.from('\nendstream', 'latin1')
  ])
}

/**
 * Builds a complete PDF 1.4 document for the given title, chapters, and font.
 */
export function buildPdfBuffer(options: PdfExportOptions): Buffer {
  const { font } = options
  const layout = resolveLayout(options.layout)
  const pages = paginate(buildLogicalLines(options, layout), font, layout)

  const codePoints: number[] = []
  const cidByCodePoint = new Map<number, number>()
  for (const page of pages) {
    for (const line of page) {
      for (const character of line.text) {
        const codePoint = character.codePointAt(0) ?? 0
        if (!cidByCodePoint.has(codePoint)) {
          if (cidByCodePoint.size >= MAX_CIDS) {
            throw new AppError('INVALID_INPUT', TOO_MANY_CHARACTERS_MESSAGE)
          }
          cidByCodePoint.set(codePoint, cidByCodePoint.size + 1)
          codePoints.push(codePoint)
        }
      }
    }
  }

  const cidCount = codePoints.length
  const widths: number[] = []
  const cidToGid = Buffer.alloc((cidCount + 1) * 2)
  codePoints.forEach((codePoint, index) => {
    const cid = index + 1
    const glyphId = font.glyphIdForCodePoint(codePoint)
    cidToGid.writeUInt16BE(glyphId <= 0xffff ? glyphId : 0, cid * 2)
    widths.push(charUnits(font, codePoint))
  })

  const fontStreamData = deflateSync(font.data)
  const cidMapStreamData = deflateSync(cidToGid)
  const toUnicodeData = Buffer.from(buildToUnicodeCMap(codePoints), 'latin1')
  const postScriptName = font.postScriptName
  const wArray =
    widths.length === 0 ? '[ ]' : `[1 [${widths.join(' ')}]]`
  const bbox = `[${toUnit1000(font, font.xMin)} ${toUnit1000(font, font.yMin)} ${toUnit1000(
    font,
    font.xMax
  )} ${toUnit1000(font, font.yMax)}]`
  const ascent = toUnit1000(font, font.ascent)
  const descent = toUnit1000(font, font.descent)

  const objectCount = 9 + pages.length * 2
  const objects: Buffer[] = new Array<Buffer>(objectCount)
  const setObject = (objectNumber: number, body: Buffer | string): void => {
    objects[objectNumber - 1] = Buffer.isBuffer(body)
      ? body
      : Buffer.from(body, 'latin1')
  }

  const pageObjectNumbers = pages.map((_, index) => 10 + index * 2)
  const kids = pageObjectNumbers.map((objectNumber) => `${objectNumber} 0 R`).join(' ')

  setObject(1, '<< /Type /Catalog /Pages 2 0 R >>')
  setObject(2, `<< /Type /Pages /Kids [ ${kids} ] /Count ${pages.length} >>`)
  setObject(
    3,
    `<< /Type /Font /Subtype /Type0 /BaseFont /${postScriptName} /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 8 0 R >>`
  )
  setObject(
    4,
    `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${postScriptName} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 5 0 R /DW 1000 /W ${wArray} /CIDToGIDMap 7 0 R >>`
  )
  setObject(
    5,
    `<< /Type /FontDescriptor /FontName /${postScriptName} /Flags 4 /FontBBox ${bbox} /ItalicAngle 0 /Ascent ${ascent} /Descent ${descent} /CapHeight ${ascent} /StemV 80 /FontFile2 6 0 R >>`
  )
  setObject(
    6,
    streamObject(`/Length1 ${font.data.length} /Filter /FlateDecode`, fontStreamData)
  )
  setObject(7, streamObject('/Filter /FlateDecode', cidMapStreamData))
  setObject(8, streamObject('', toUnicodeData))
  setObject(
    9,
    `<< /Producer (Novel Studio) /CreationDate (${formatPdfDate(
      options.modifiedAt
    )}) /Title <FEFF${utf16BeHex(options.title)}> >>`
  )

  pages.forEach((lines, index) => {
    const pageNumber = pageObjectNumbers[index] ?? 0
    const contentNumber = pageNumber + 1
    const commands = lines
      .filter((line) => line.text.length > 0)
      .map((line) => {
        const hex = Array.from(line.text)
          .map((character) =>
            (cidByCodePoint.get(character.codePointAt(0) ?? 0) ?? 0)
              .toString(16)
              .toUpperCase()
              .padStart(4, '0')
          )
          .join('')
        return `BT /F1 ${formatNumber(line.fontSize)} Tf 1 0 0 1 ${formatNumber(
          line.x
        )} ${formatNumber(line.y)} Tm <${hex}> Tj ET`
      })
      .join('\n')
    const contentText = commands.length > 0 ? `${commands}\n` : ''
    const contentData = deflateSync(Buffer.from(contentText, 'latin1'))
    setObject(
      pageNumber,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${layout.pageWidth} ${layout.pageHeight}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentNumber} 0 R >>`
    )
    setObject(contentNumber, streamObject('/Filter /FlateDecode', contentData))
  })

  const header = Buffer.concat([
    Buffer.from('%PDF-1.4\n', 'latin1'),
    Buffer.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])
  ])
  const parts: Buffer[] = []
  const offsets = new Array<number>(objectCount + 1).fill(0)
  let offset = header.length
  objects.forEach((body, index) => {
    const objectNumber = index + 1
    offsets[objectNumber] = offset
    const part = Buffer.concat([
      Buffer.from(`${objectNumber} 0 obj\n`, 'latin1'),
      body,
      Buffer.from('\nendobj\n', 'latin1')
    ])
    parts.push(part)
    offset += part.length
  })
  const xrefOffset = offset
  let xref = `xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`
  for (let objectNumber = 1; objectNumber <= objectCount; objectNumber += 1) {
    xref += `${String(offsets[objectNumber] ?? 0).padStart(10, '0')} 00000 n \n`
  }
  const trailer = `trailer\n<< /Size ${objectCount + 1} /Root 1 0 R /Info 9 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.concat([header, ...parts, Buffer.from(xref + trailer, 'latin1')])
}
