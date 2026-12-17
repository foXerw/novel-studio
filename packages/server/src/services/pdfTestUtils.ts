import { inflateSync } from 'node:zlib'

/**
 * Test-only helpers for PDF export tests: a minimal valid TrueType font
 * builder (with optional TTC wrapper) and a small PDF text extractor that
 * decodes CID hex strings through the document's ToUnicode CMap. Nothing in
 * production imports this module.
 */

export interface TestFontOptions {
  chars?: string
  unitsPerEm?: number
  widths?: Record<string, number>
  format4?: boolean
  postScriptName?: string
  collection?: boolean
}

const ASCII_PRINTABLE = Array.from({ length: 0x7e - 0x20 + 1 }, (_, index) =>
  String.fromCharCode(0x20 + index)
).join('')
const DEFAULT_TEST_FONT_CHARS = `${ASCII_PRINTABLE}第一章雨夜归途星海的标准测试，。！？`

function defaultWidth(codePoint: number): number {
  if (codePoint === 0x20) return 250
  if (codePoint < 0x7f) return 500
  return 1000
}

function pad4(buffer: Buffer): Buffer {
  const remainder = buffer.length % 4
  if (remainder === 0) return buffer
  return Buffer.concat([buffer, Buffer.alloc(4 - remainder)])
}

function tableChecksum(data: Buffer): number {
  let sum = 0
  for (let offset = 0; offset < data.length; offset += 4) {
    const word =
      ((data[offset] ?? 0) << 24) |
      ((data[offset + 1] ?? 0) << 16) |
      ((data[offset + 2] ?? 0) << 8) |
      (data[offset + 3] ?? 0)
    sum = (sum + (word >>> 0)) >>> 0
  }
  return sum >>> 0
}

function utf16Be(text: string): Buffer {
  const out = Buffer.alloc(text.length * 2)
  for (let index = 0; index < text.length; index += 1) {
    out.writeUInt16BE(text.charCodeAt(index), index * 2)
  }
  return out
}

function buildCmapFormat12(
  glyphOf: ReadonlyMap<number, number>
): Buffer {
  const codePoints = [...glyphOf.keys()].sort((left, right) => left - right)
  const length = 16 + 12 * codePoints.length
  const table = Buffer.alloc(length)
  table.writeUInt16BE(12, 0)
  table.writeUInt16BE(0, 2)
  table.writeUInt32BE(length, 4)
  table.writeUInt32BE(0, 8)
  table.writeUInt32BE(codePoints.length, 12)
  codePoints.forEach((codePoint, index) => {
    const offset = 16 + index * 12
    table.writeUInt32BE(codePoint, offset)
    table.writeUInt32BE(codePoint, offset + 4)
    table.writeUInt32BE(glyphOf.get(codePoint) ?? 0, offset + 8)
  })
  return table
}

function buildCmapFormat4(glyphOf: ReadonlyMap<number, number>): Buffer {
  const entries = [...glyphOf.entries()]
    .filter(([codePoint]) => codePoint <= 0xfffe)
    .sort((left, right) => left[0] - right[0])
  const segCount = entries.length + 1
  const length = 16 + 8 * segCount
  const table = Buffer.alloc(length)
  table.writeUInt16BE(4, 0)
  table.writeUInt16BE(length, 2)
  table.writeUInt16BE(0, 4)
  table.writeUInt16BE(segCount * 2, 6)
  let entrySelector = 0
  while ((1 << (entrySelector + 1)) <= segCount) {
    entrySelector += 1
  }
  const searchRange = 2 * (1 << entrySelector)
  table.writeUInt16BE(searchRange, 8)
  table.writeUInt16BE(entrySelector, 10)
  table.writeUInt16BE(segCount * 2 - searchRange, 12)

  const endCodesOffset = 14
  const startCodesOffset = 16 + segCount * 2
  const deltasOffset = 16 + segCount * 4
  const rangeOffsetsOffset = 16 + segCount * 6

  entries.forEach(([codePoint, glyphId], index) => {
    table.writeUInt16BE(codePoint, endCodesOffset + index * 2)
    table.writeUInt16BE(codePoint, startCodesOffset + index * 2)
    table.writeUInt16BE((glyphId - codePoint) & 0xffff, deltasOffset + index * 2)
    table.writeUInt16BE(0, rangeOffsetsOffset + index * 2)
  })
  const sentinel = entries.length
  table.writeUInt16BE(0xffff, endCodesOffset + sentinel * 2)
  table.writeUInt16BE(0xffff, startCodesOffset + sentinel * 2)
  table.writeUInt16BE(1, deltasOffset + sentinel * 2)
  table.writeUInt16BE(0, rangeOffsetsOffset + sentinel * 2)
  return table
}

function buildCmap(glyphOf: ReadonlyMap<number, number>, format4: boolean): Buffer {
  const subtable = format4 ? buildCmapFormat4(glyphOf) : buildCmapFormat12(glyphOf)
  const header = Buffer.alloc(12)
  header.writeUInt16BE(0, 0)
  header.writeUInt16BE(1, 2)
  header.writeUInt16BE(3, 4)
  header.writeUInt16BE(format4 ? 1 : 10, 6)
  header.writeUInt32BE(12, 8)
  return Buffer.concat([header, subtable])
}

function buildName(postScriptName: string): Buffer {
  const nameBytes = utf16Be(postScriptName)
  const table = Buffer.alloc(18 + nameBytes.length)
  table.writeUInt16BE(0, 0)
  table.writeUInt16BE(1, 2)
  table.writeUInt16BE(18, 4)
  table.writeUInt16BE(3, 6)
  table.writeUInt16BE(1, 8)
  table.writeUInt16BE(0x0409, 10)
  table.writeUInt16BE(6, 12)
  table.writeUInt16BE(nameBytes.length, 14)
  table.writeUInt16BE(0, 16)
  nameBytes.copy(table, 18)
  return table
}

/**
 * Builds a minimal valid TrueType font whose glyphs are empty outlines with
 * configurable advance widths. Useful for deterministic font/PDF tests.
 */
export function buildTestTrueTypeFont(options: TestFontOptions = {}): Buffer {
  const chars = options.chars ?? DEFAULT_TEST_FONT_CHARS
  const unitsPerEm = options.unitsPerEm ?? 1000
  const ascent = Math.round(unitsPerEm * 0.8)
  const descent = -Math.round(unitsPerEm * 0.2)
  const postScriptName = options.postScriptName ?? 'NovelTestFont'

  const uniqueCodePoints: number[] = []
  const seen = new Set<number>()
  for (const character of chars) {
    const codePoint = character.codePointAt(0) ?? 0
    if (!seen.has(codePoint)) {
      seen.add(codePoint)
      uniqueCodePoints.push(codePoint)
    }
  }
  uniqueCodePoints.sort((left, right) => left - right)
  const glyphOf = new Map<number, number>()
  uniqueCodePoints.forEach((codePoint, index) => {
    glyphOf.set(codePoint, index + 1)
  })
  const numGlyphs = uniqueCodePoints.length + 1

  const widthsForGlyph = new Array<number>(numGlyphs).fill(0)
  widthsForGlyph[0] = 600
  uniqueCodePoints.forEach((codePoint, index) => {
    const override = options.widths?.[String.fromCodePoint(codePoint)]
    widthsForGlyph[index + 1] = override ?? defaultWidth(codePoint)
  })

  const head = Buffer.alloc(54)
  head.writeUInt32BE(0x00010000, 0)
  head.writeUInt32BE(0x00010000, 4)
  head.writeUInt32BE(0, 8)
  head.writeUInt32BE(0x5f0f3cf5, 12)
  head.writeUInt16BE(0, 16)
  head.writeUInt16BE(unitsPerEm, 18)
  head.writeInt16BE(0, 36)
  head.writeInt16BE(descent, 38)
  head.writeInt16BE(unitsPerEm, 40)
  head.writeInt16BE(ascent, 42)
  head.writeUInt16BE(0, 44)
  head.writeUInt16BE(8, 46)
  head.writeInt16BE(2, 48)
  head.writeInt16BE(0, 50)
  head.writeInt16BE(0, 52)

  const hhea = Buffer.alloc(36)
  hhea.writeUInt32BE(0x00010000, 0)
  hhea.writeInt16BE(ascent, 4)
  hhea.writeInt16BE(descent, 6)
  hhea.writeInt16BE(0, 8)
  hhea.writeUInt16BE(Math.max(...widthsForGlyph), 10)
  hhea.writeInt16BE(0, 12)
  hhea.writeInt16BE(0, 14)
  hhea.writeInt16BE(unitsPerEm, 16)
  hhea.writeInt16BE(1, 18)
  hhea.writeInt16BE(0, 20)
  hhea.writeInt16BE(0, 22)
  hhea.writeUInt16BE(numGlyphs, 34)

  const maxp = Buffer.alloc(32)
  maxp.writeUInt32BE(0x00010000, 0)
  maxp.writeUInt16BE(numGlyphs, 4)

  const hmtx = Buffer.alloc(numGlyphs * 4)
  widthsForGlyph.forEach((width, glyphId) => {
    hmtx.writeUInt16BE(width, glyphId * 4)
    hmtx.writeInt16BE(0, glyphId * 4 + 2)
  })

  const glyphSize = 10
  const loca = Buffer.alloc((numGlyphs + 1) * 2)
  for (let glyphId = 0; glyphId <= numGlyphs; glyphId += 1) {
    loca.writeUInt16BE((glyphId * glyphSize) / 2, glyphId * 2)
  }
  const glyf = Buffer.alloc(numGlyphs * glyphSize)

  const os2 = Buffer.alloc(96)
  const post = Buffer.alloc(32)
  post.writeUInt32BE(0x00030000, 0)

  const tables: Record<string, Buffer> = {
    'OS/2': os2,
    cmap: buildCmap(glyphOf, options.format4 === true),
    glyf,
    head,
    hhea,
    hmtx,
    loca,
    maxp,
    name: buildName(postScriptName),
    post
  }

  const tags = Object.keys(tables).sort()
  const numTables = tags.length
  const headerSize = 12 + 16 * numTables
  let cursor = headerSize
  const records: Array<{ tag: string; data: Buffer; offset: number; checksum: number }> = []
  for (const tag of tags) {
    const data = tables[tag]
    if (data === undefined) continue
    const checksum = tableChecksum(pad4(data))
    records.push({ tag, data, offset: cursor, checksum })
    cursor += pad4(data).length
  }
  const font = Buffer.alloc(cursor)
  font.writeUInt32BE(0x00010000, 0)
  let entrySelector = 0
  while ((1 << (entrySelector + 1)) <= numTables) {
    entrySelector += 1
  }
  const searchRange = 16 * (1 << entrySelector)
  font.writeUInt16BE(numTables, 4)
  font.writeUInt16BE(searchRange, 6)
  font.writeUInt16BE(entrySelector, 8)
  font.writeUInt16BE(16 * numTables - searchRange, 10)

  records.forEach((record, index) => {
    const recordOffset = 12 + index * 16
    font.write(record.tag, recordOffset, 'latin1')
    font.writeUInt32BE(record.checksum, recordOffset + 4)
    font.writeUInt32BE(record.offset, recordOffset + 8)
    font.writeUInt32BE(record.data.length, recordOffset + 12)
    record.data.copy(font, record.offset)
  })

  const headRecord = records.find((record) => record.tag === 'head')
  if (headRecord !== undefined) {
    const whole = tableChecksum(font)
    font.writeUInt32BE((0xb1b0afba - whole) >>> 0, headRecord.offset + 8)
  }

  if (options.collection !== true) {
    return font
  }

  const ttc = Buffer.alloc(16 + font.length)
  ttc.write('ttcf', 0, 'latin1')
  ttc.writeUInt32BE(0x00010000, 4)
  ttc.writeUInt32BE(1, 8)
  ttc.writeUInt32BE(16, 12)
  font.copy(ttc, 16)
  for (let index = 0; index < numTables; index += 1) {
    const recordOffset = 16 + 12 + index * 16
    ttc.writeUInt32BE(ttc.readUInt32BE(recordOffset + 8) + 16, recordOffset + 8)
  }
  return ttc
}

// ---------------------------------------------------------------------------
// Test-only PDF text extraction
// ---------------------------------------------------------------------------

function failPdfTest(message: string): never {
  throw new Error(`decodePdfTextForTest: ${message}`)
}

function parsePdfXref(pdf: Buffer): { size: number; offsets: number[]; xrefOffset: number } {
  const startxrefIndex = pdf.lastIndexOf(Buffer.from('startxref', 'latin1'))
  if (startxrefIndex < 0) failPdfTest('missing startxref')
  const tail = pdf.subarray(startxrefIndex).toString('latin1')
  const startxrefMatch = /^startxref\s+(\d+)/.exec(tail)
  if (startxrefMatch === null) failPdfTest('invalid startxref')
  const xrefOffset = Number(startxrefMatch[1])

  const xrefText = pdf.subarray(xrefOffset).toString('latin1')
  const xrefHeader = /^xref\n0 (\d+)\n/.exec(xrefText)
  if (xrefHeader === null) failPdfTest('invalid xref table')
  const size = Number(xrefHeader[1])
  const entriesStart = xrefOffset + xrefHeader[0].length
  const offsets: number[] = []
  for (let index = 0; index < size; index += 1) {
    const entry = pdf
      .subarray(entriesStart + index * 20, entriesStart + (index + 1) * 20)
      .toString('latin1')
    const match = /^(\d{10}) (\d{5}) ([nf])/.exec(entry)
    if (match === null) failPdfTest(`invalid xref entry ${index}`)
    if (index > 0 && match[3] !== 'n') failPdfTest(`object ${index} is not in use`)
    offsets[index] = Number(match[1])
  }
  return { size, offsets, xrefOffset }
}

function parsePdfObjects(pdf: Buffer): Map<number, Buffer> {
  const { size, offsets, xrefOffset } = parsePdfXref(pdf)
  const ordered = offsets
    .map((offset, objectNumber) => ({ offset, objectNumber }))
    .filter((item) => item.objectNumber > 0)
    .sort((left, right) => left.offset - right.offset)
  const objects = new Map<number, Buffer>()
  ordered.forEach((item, index) => {
    const end = ordered[index + 1]?.offset ?? xrefOffset
    objects.set(item.objectNumber, pdf.subarray(item.offset, end))
    if (objects.size > size) failPdfTest('too many objects')
  })
  return objects
}

/** Test helper: parsed xref offsets and size. */
export function pdfXrefForTest(pdf: Buffer): { size: number; offsets: number[]; xrefOffset: number } {
  return parsePdfXref(pdf)
}

/** Test helper: object bodies without their `N 0 obj` / `endobj` framing. */
export function pdfObjectBodiesForTest(pdf: Buffer): Map<number, Buffer> {
  const objects = parsePdfObjects(pdf)
  const bodies = new Map<number, Buffer>()
  for (const [objectNumber, object] of objects) {
    bodies.set(objectNumber, objectBody(object, objectNumber))
  }
  return bodies
}

/** Test helper: returns a decoded (Flate-inflated when needed) stream object payload. */
export function readPdfStreamForTest(pdf: Buffer, objectNumber: number): Buffer {
  const body = pdfObjectBodiesForTest(pdf).get(objectNumber)
  if (body === undefined) failPdfTest(`missing object ${objectNumber}`)
  return inflateStream(body)
}

function objectBody(object: Buffer, objectNumber: number): Buffer {
  const prefix = `${objectNumber} 0 obj\n`
  if (object.subarray(0, prefix.length).toString('latin1') !== prefix) {
    failPdfTest(`object ${objectNumber} has an unexpected header`)
  }
  const endMarker = Buffer.from('\nendobj\n', 'latin1')
  const end = object.indexOf(endMarker)
  if (end < 0) failPdfTest(`object ${objectNumber} has no endobj`)
  return object.subarray(prefix.length, end)
}

function inflateStream(body: Buffer): Buffer {
  const marker = Buffer.from('\nstream\n', 'latin1')
  const streamIndex = body.indexOf(marker)
  if (streamIndex < 0) failPdfTest('missing stream marker')
  const dict = body.subarray(0, streamIndex).toString('latin1')
  const lengthMatch = /\/Length (\d+)/.exec(dict)
  if (lengthMatch === null) failPdfTest('missing stream /Length')
  const length = Number(lengthMatch[1])
  const dataStart = streamIndex + marker.length
  const data = body.subarray(dataStart, dataStart + length)
  if (/\/Filter \/FlateDecode/.test(dict)) {
    return inflateSync(data)
  }
  return Buffer.from(data)
}

function decodeUtf16BeHex(hex: string): string {
  const bytes = Buffer.from(hex, 'hex')
  let result = ''
  for (let offset = 0; offset + 1 < bytes.length; offset += 2) {
    result += String.fromCharCode(bytes.readUInt16BE(offset))
  }
  return result
}

function parseToUnicode(cmapText: string): Map<string, string> {
  const mapping = new Map<string, string>()
  const blockPattern = /beginbfchar([\s\S]*?)endbfchar/g
  let block: RegExpExecArray | null
  while ((block = blockPattern.exec(cmapText)) !== null) {
    const pairPattern = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g
    let pair: RegExpExecArray | null
    while ((pair = pairPattern.exec(block[1] ?? '')) !== null) {
      const cid = (pair[1] ?? '').toUpperCase().padStart(4, '0')
      mapping.set(cid, decodeUtf16BeHex(pair[2] ?? ''))
    }
  }
  return mapping
}

/** Extracts drawn text from a PDF produced by `buildPdfBuffer` (test helper). */
export function decodePdfTextForTest(pdf: Buffer): string {
  const bodies = pdfObjectBodiesForTest(pdf)

  let toUnicode: Map<string, string> | null = null
  let pagesRefNumber: number | null = null
  for (const [objectNumber, body] of bodies) {
    const text = body.toString('latin1')
    if (text.includes('begincmap')) {
      toUnicode = parseToUnicode(inflateStream(body).toString('latin1'))
    }
    if (/\/Type \/Pages\b/.test(text)) {
      pagesRefNumber = objectNumber
    }
  }
  if (toUnicode === null) failPdfTest('missing ToUnicode CMap')

  const pageRefs: number[] = []
  if (pagesRefNumber !== null) {
    const pagesBody = bodies.get(pagesRefNumber)?.toString('latin1') ?? ''
    const kidsMatch = /\/Kids \[([\s\S]*?)\]/.exec(pagesBody)
    if (kidsMatch !== null) {
      const refPattern = /(\d+) 0 R/g
      let ref: RegExpExecArray | null
      while ((ref = refPattern.exec(kidsMatch[1] ?? '')) !== null) {
        pageRefs.push(Number(ref[1]))
      }
    }
  }

  const lines: string[] = []
  for (const pageRef of pageRefs) {
    const pageBody = bodies.get(pageRef)?.toString('latin1') ?? ''
    const contentsMatch = /\/Contents (\d+) 0 R/.exec(pageBody)
    if (contentsMatch === null) continue
    const contentNumber = Number(contentsMatch[1])
    const contentBody = bodies.get(contentNumber)
    if (contentBody === undefined) continue
    const content = inflateStream(contentBody).toString('latin1')
    const textPattern = /<([0-9A-Fa-f]+)>\s*Tj/g
    let textMatch: RegExpExecArray | null
    while ((textMatch = textPattern.exec(content)) !== null) {
      const hex = textMatch[1] ?? ''
      let line = ''
      for (let offset = 0; offset < hex.length; offset += 4) {
        const cid = hex.slice(offset, offset + 4).toUpperCase()
        const char = toUnicode.get(cid)
        if (char === undefined) failPdfTest(`unmapped CID ${cid}`)
        line += char
      }
      lines.push(line)
    }
  }
  return lines.join('\n')
}
