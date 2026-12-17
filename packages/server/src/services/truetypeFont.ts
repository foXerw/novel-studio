import { AppError } from '@novel-studio/core'

/**
 * Minimal, dependency-free TrueType font reader for PDF embedding.
 *
 * Supports plain sfnt fonts (`0x00010000` / `true`) and the first face of a
 * TrueType Collection (`ttcf`), which is repackaged into a standalone sfnt
 * with valid table checksums. Only TrueType outline fonts (`glyf`/`loca`) are
 * accepted; CFF/OpenType (`OTTO`) fonts are rejected. The reader exposes font
 * metrics, Unicode→glyph mapping via `cmap` formats 4 and 12, and horizontal
 * advance widths; it never parses glyph outlines because the whole font
 * program is embedded in the PDF.
 */

export const PDF_FONT_UNSUPPORTED_MESSAGE = 'PDF 字体格式不受支持（仅支持 TrueType 轮廓字体）'
export const PDF_FONT_INVALID_MESSAGE = 'PDF 字体无效'

export interface TrueTypeFontMetrics {
  unitsPerEm: number
  xMin: number
  yMin: number
  xMax: number
  yMax: number
  ascent: number
  descent: number
}

export interface TrueTypeFont extends TrueTypeFontMetrics {
  postScriptName: string
  glyphCount: number
  /** Standalone sfnt font program bytes embedded in PDF as FontFile2. */
  data: Buffer
  glyphIdForCodePoint(codePoint: number): number
  hasCodePoint(codePoint: number): boolean
  glyphWidth(glyphId: number): number
}

interface TableRecord {
  checksum: number
  offset: number
  length: number
}

const SFNT_TRUETYPE = 0x00010000
const SFNT_TRUE = 0x74727565
const SFNT_CFF = 0x4f54544f
const TTC_TAG = 0x74746366
const HEAD_MAGIC = 0x5f0f3cf5
const DEFAULT_POSTSCRIPT_NAME = 'NovelStudioFont'

function invalid(): never {
  throw new AppError('INVALID_INPUT', PDF_FONT_INVALID_MESSAGE)
}

function unsupported(): never {
  throw new AppError('INVALID_INPUT', PDF_FONT_UNSUPPORTED_MESSAGE)
}

function pad4Length(length: number): number {
  return (length + 3) & ~3
}

function bufferChecksum(data: Buffer): number {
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

function sanitizePostScriptName(raw: string): string {
  const cleaned = Array.from(raw)
    .map((character) => (/^[A-Za-z0-9._-]$/.test(character) ? character : '_'))
    .join('')
    .slice(0, 63)
  return cleaned.length === 0 ? DEFAULT_POSTSCRIPT_NAME : cleaned
}

function parsePostScriptName(buffer: Buffer, record: TableRecord | undefined): string | null {
  if (record === undefined) return null
  if (record.length < 6) return null
  const table = buffer.subarray(record.offset, record.offset + record.length)
  const count = table.readUInt16BE(2)
  const stringOffset = table.readUInt16BE(4)
  if (stringOffset > table.length) return null
  for (let index = 0; index < count; index += 1) {
    const recordOffset = 6 + index * 12
    if (recordOffset + 12 > table.length) break
    const platformId = table.readUInt16BE(recordOffset)
    const encodingId = table.readUInt16BE(recordOffset + 2)
    const nameId = table.readUInt16BE(recordOffset + 6)
    const length = table.readUInt16BE(recordOffset + 8)
    const offset = table.readUInt16BE(recordOffset + 10)
    if (nameId !== 6) continue
    const start = stringOffset + offset
    if (start + length > table.length) continue
    const bytes = table.subarray(start, start + length)
    if (platformId === 3 && (encodingId === 1 || encodingId === 10)) {
      let text = ''
      for (let cursor = 0; cursor + 1 < bytes.length; cursor += 2) {
        text += String.fromCharCode(bytes.readUInt16BE(cursor))
      }
      const sanitized = sanitizePostScriptName(text)
      if (sanitized !== DEFAULT_POSTSCRIPT_NAME || text.trim() !== '') return sanitized
    } else if (platformId === 1 && encodingId === 0) {
      let text = ''
      for (const byte of bytes) {
        if (byte >= 0x20 && byte <= 0x7e) text += String.fromCharCode(byte)
      }
      if (text.length > 0) return sanitizePostScriptName(text)
    }
  }
  return null
}

type CodePointLookup = (codePoint: number) => number

function parseCmapFormat4(
  buffer: Buffer,
  tableOffset: number,
  tableLength: number,
  glyphCount: number
): CodePointLookup {
  const subtableOffset = tableOffset + 0
  if (subtableOffset + 14 > tableLength) invalid()
  const length = buffer.readUInt16BE(subtableOffset + 2)
  if (length < 16 || subtableOffset + length > tableLength) invalid()
  const segCountX2 = buffer.readUInt16BE(subtableOffset + 6)
  if (segCountX2 === 0 || segCountX2 % 2 !== 0) invalid()
  const segCount = segCountX2 / 2
  const endCodesOffset = subtableOffset + 14
  const startCodesOffset = endCodesOffset + segCount * 2 + 2
  const deltasOffset = startCodesOffset + segCount * 2
  const rangeOffsetsOffset = deltasOffset + segCount * 2
  const endOffset = rangeOffsetsOffset + segCount * 2
  if (endOffset > subtableOffset + length || endOffset > tableLength) invalid()
  const subtableEnd = subtableOffset + length

  return (codePoint: number): number => {
    if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0xffff) return 0
    for (let index = 0; index < segCount; index += 1) {
      const endCode = buffer.readUInt16BE(endCodesOffset + index * 2)
      if (endCode < codePoint) continue
      const startCode = buffer.readUInt16BE(startCodesOffset + index * 2)
      if (startCode > codePoint) return 0
      const delta = buffer.readUInt16BE(deltasOffset + index * 2)
      const rangeOffset = buffer.readUInt16BE(rangeOffsetsOffset + index * 2)
      let glyphId: number
      if (rangeOffset === 0) {
        glyphId = (codePoint + delta) & 0xffff
      } else {
        const glyphAddress =
          rangeOffsetsOffset + index * 2 + rangeOffset + (codePoint - startCode) * 2
        if (glyphAddress + 2 > subtableEnd) return 0
        glyphId = buffer.readUInt16BE(glyphAddress)
        if (glyphId !== 0) {
          glyphId = (glyphId + delta) & 0xffff
        }
      }
      return glyphId > 0 && glyphId < glyphCount ? glyphId : 0
    }
    return 0
  }
}

function parseCmapFormat12(
  buffer: Buffer,
  subtableOffset: number,
  tableLength: number,
  glyphCount: number
): CodePointLookup {
  if (subtableOffset + 16 > tableLength) invalid()
  const length = buffer.readUInt32BE(subtableOffset + 4)
  if (length < 16 || subtableOffset + length > tableLength) invalid()
  const groupCount = buffer.readUInt32BE(subtableOffset + 12)
  const groupsOffset = subtableOffset + 16
  if (groupsOffset + groupCount * 12 > subtableOffset + length) invalid()

  return (codePoint: number): number => {
    if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return 0
    let low = 0
    let high = groupCount - 1
    while (low <= high) {
      const middle = (low + high) >> 1
      const groupOffset = groupsOffset + middle * 12
      const start = buffer.readUInt32BE(groupOffset)
      const end = buffer.readUInt32BE(groupOffset + 4)
      if (codePoint < start) {
        high = middle - 1
      } else if (codePoint > end) {
        low = middle + 1
      } else {
        const startGlyph = buffer.readUInt32BE(groupOffset + 8)
        const glyphId = startGlyph + (codePoint - start)
        return glyphId > 0 && glyphId < glyphCount ? glyphId : 0
      }
    }
    return 0
  }
}

function parseCmap(buffer: Buffer, record: TableRecord, glyphCount: number): CodePointLookup {
  if (record.length < 4) invalid()
  const table = buffer.subarray(record.offset, record.offset + record.length)
  if (table.readUInt16BE(0) !== 0) invalid()
  const numTables = table.readUInt16BE(2)
  if (4 + numTables * 8 > record.length) invalid()

  let bestScore = 0
  let bestLookup: CodePointLookup | null = null
  for (let index = 0; index < numTables; index += 1) {
    const recordOffset = 4 + index * 8
    const platformId = table.readUInt16BE(recordOffset)
    const encodingId = table.readUInt16BE(recordOffset + 2)
    const subtableOffset = table.readUInt32BE(recordOffset + 4)
    if (subtableOffset + 2 > record.length) continue
    const format = table.readUInt16BE(subtableOffset)
    let score = 0
    if (format === 12) {
      if (platformId === 3 && encodingId === 10) score = 4
      else if (platformId === 0 && (encodingId === 4 || encodingId === 6)) score = 4
    } else if (format === 4) {
      if (platformId === 3 && encodingId === 1) score = 3
      else if (platformId === 0) score = 2
    }
    if (score === 0 || score <= bestScore) continue
    const lookup =
      format === 12
        ? parseCmapFormat12(buffer, record.offset + subtableOffset, record.offset + record.length, glyphCount)
        : parseCmapFormat4(buffer, record.offset + subtableOffset, record.offset + record.length, glyphCount)
    bestScore = score
    bestLookup = lookup
  }
  if (bestLookup === null) invalid()
  return bestLookup
}

function extractStandaloneFont(
  buffer: Buffer,
  sfntVersion: number,
  numTables: number,
  faceOffset: number
): Buffer {
  const records: Array<{ tag: string; data: Buffer }> = []
  for (let index = 0; index < numTables; index += 1) {
    const recordOffset = faceOffset + 12 + index * 16
    const tag = buffer.toString('latin1', recordOffset, recordOffset + 4)
    const offset = buffer.readUInt32BE(recordOffset + 8)
    const length = buffer.readUInt32BE(recordOffset + 12)
    records.push({ tag, data: Buffer.from(buffer.subarray(offset, offset + length)) })
  }
  records.sort((left, right) => (left.tag < right.tag ? -1 : left.tag > right.tag ? 1 : 0))

  const headerSize = 12 + 16 * records.length
  let cursor = headerSize
  const placed = records.map((record) => {
    const offset = cursor
    cursor += pad4Length(record.data.length)
    return { ...record, offset }
  })
  const output = Buffer.alloc(cursor)
  output.writeUInt32BE(sfntVersion, 0)
  let entrySelector = 0
  while ((1 << (entrySelector + 1)) <= placed.length) {
    entrySelector += 1
  }
  const searchRange = 16 * (1 << entrySelector)
  output.writeUInt16BE(placed.length, 4)
  output.writeUInt16BE(searchRange, 6)
  output.writeUInt16BE(entrySelector, 8)
  output.writeUInt16BE(16 * placed.length - searchRange, 10)

  for (const record of placed) {
    record.data.copy(output, record.offset)
  }
  const headRecord =
    placed.find((record) => record.tag === 'head') ??
    (() => {
      throw new AppError('INVALID_INPUT', PDF_FONT_INVALID_MESSAGE)
    })()
  output.writeUInt32BE(0, headRecord.offset + 8)

  placed.forEach((record, index) => {
    const recordOffset = 12 + index * 16
    output.write(record.tag, recordOffset, 'latin1')
    const padded = output.subarray(record.offset, record.offset + pad4Length(record.data.length))
    output.writeUInt32BE(bufferChecksum(padded), recordOffset + 4)
    output.writeUInt32BE(record.offset, recordOffset + 8)
    output.writeUInt32BE(record.data.length, recordOffset + 12)
  })

  const whole = bufferChecksum(output)
  const adjustment = (0xb1b0afba - whole) >>> 0
  output.writeUInt32BE(adjustment, headRecord.offset + 8)
  return output
}

/**
 * Parses a TrueType font buffer (plain sfnt or the first face of a TTC).
 * Rejects CFF/OpenType fonts and malformed/truncated data with typed errors.
 */
export function parseTrueTypeFont(input: Buffer): TrueTypeFont {
  if (!Buffer.isBuffer(input) || input.length < 12) invalid()

  let sfntOffset = 0
  let isCollection = false
  const firstTag = input.toString('latin1', 0, 4)
  if (firstTag === 'ttcf') {
    if (input.length < 16) invalid()
    if (input.readUInt32BE(0) === TTC_TAG) {
      const version = input.readUInt32BE(4)
      if (version !== 0x00010000 && version !== 0x00020000) invalid()
      const numFonts = input.readUInt32BE(8)
      if (numFonts < 1) invalid()
      const firstFaceOffset = input.readUInt32BE(12)
      if (firstFaceOffset + 12 > input.length) invalid()
      sfntOffset = firstFaceOffset
      isCollection = true
    }
  } else if (input.readUInt32BE(0) === SFNT_CFF || firstTag === 'OTTO') {
    unsupported()
  }

  const sfntVersion = input.readUInt32BE(sfntOffset)
  if (sfntVersion === SFNT_CFF) unsupported()
  if (sfntVersion !== SFNT_TRUETYPE && sfntVersion !== SFNT_TRUE) invalid()
  if (sfntOffset + 12 > input.length) invalid()
  const numTables = input.readUInt16BE(sfntOffset + 4)
  if (numTables === 0) invalid()
  if (sfntOffset + 12 + numTables * 16 > input.length) invalid()

  const tables = new Map<string, TableRecord>()
  for (let index = 0; index < numTables; index += 1) {
    const recordOffset = sfntOffset + 12 + index * 16
    const tag = input.toString('latin1', recordOffset, recordOffset + 4)
    const checksum = input.readUInt32BE(recordOffset + 4)
    const offset = input.readUInt32BE(recordOffset + 8)
    const length = input.readUInt32BE(recordOffset + 12)
    if (offset > input.length || length > input.length - offset) invalid()
    tables.set(tag, { checksum, offset, length })
  }
  if (tables.has('CFF ') || tables.has('CFF2')) unsupported()

  const requireTable = (tag: string): TableRecord => {
    const record = tables.get(tag)
    if (record === undefined) invalid()
    return record
  }
  const head = requireTable('head')
  const hhea = requireTable('hhea')
  const maxp = requireTable('maxp')
  const hmtx = requireTable('hmtx')
  const cmap = requireTable('cmap')
  const loca = requireTable('loca')
  const glyf = requireTable('glyf')
  if (head.length < 54 || hhea.length < 36 || maxp.length < 6) invalid()

  const headBuffer = input.subarray(head.offset, head.offset + head.length)
  if (headBuffer.readUInt32BE(12) !== HEAD_MAGIC) invalid()
  const unitsPerEm = headBuffer.readUInt16BE(18)
  if (unitsPerEm < 16 || unitsPerEm > 16384) invalid()
  const xMin = headBuffer.readInt16BE(36)
  const yMin = headBuffer.readInt16BE(38)
  const xMax = headBuffer.readInt16BE(40)
  const yMax = headBuffer.readInt16BE(42)
  if (xMin > xMax || yMin > yMax) invalid()
  const indexToLocFormat = headBuffer.readInt16BE(50)
  if (indexToLocFormat !== 0 && indexToLocFormat !== 1) invalid()

  const hheaBuffer = input.subarray(hhea.offset, hhea.offset + hhea.length)
  const ascent = hheaBuffer.readInt16BE(4)
  const descent = hheaBuffer.readInt16BE(6)
  if (!(ascent > descent) || ascent < 0 || descent > 0) invalid()
  const numberOfHMetrics = hheaBuffer.readUInt16BE(34)

  const glyphCount = input.readUInt16BE(maxp.offset + 4)
  if (glyphCount < 1) invalid()
  if (numberOfHMetrics < 1 || numberOfHMetrics > glyphCount) invalid()
  const minHmtxLength =
    numberOfHMetrics * 4 + (glyphCount - numberOfHMetrics) * 2
  if (hmtx.length < minHmtxLength) invalid()
  const locaEntrySize = indexToLocFormat === 0 ? 2 : 4
  if (loca.length < (glyphCount + 1) * locaEntrySize) invalid()
  if (glyf.length === 0) invalid()

  const lookup = parseCmap(input, cmap, glyphCount)
  const rawName = parsePostScriptName(input, tables.get('name'))
  const postScriptName = rawName ?? DEFAULT_POSTSCRIPT_NAME

  const hmtxBuffer = input.subarray(hmtx.offset, hmtx.offset + hmtx.length)
  const glyphWidth = (glyphId: number): number => {
    if (!Number.isInteger(glyphId) || glyphId < 0 || glyphId >= glyphCount) return 0
    const metricIndex = Math.min(glyphId, numberOfHMetrics - 1)
    return hmtxBuffer.readUInt16BE(metricIndex * 4)
  }
  const glyphIdForCodePoint = (codePoint: number): number => lookup(codePoint)
  const hasCodePoint = (codePoint: number): boolean => glyphIdForCodePoint(codePoint) !== 0

  const data = isCollection
    ? extractStandaloneFont(input, sfntVersion, numTables, sfntOffset)
    : Buffer.from(input)

  return {
    postScriptName,
    glyphCount,
    unitsPerEm,
    xMin,
    yMin,
    xMax,
    yMax,
    ascent,
    descent,
    data,
    glyphIdForCodePoint,
    hasCodePoint,
    glyphWidth
  }
}
