import { AppError } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { buildTestTrueTypeFont } from './pdfTestUtils'
import {
  PDF_FONT_INVALID_MESSAGE,
  PDF_FONT_UNSUPPORTED_MESSAGE,
  parseTrueTypeFont
} from './truetypeFont'

function expectFontError(action: () => unknown, message: string): void {
  try {
    action()
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)
    if (error instanceof AppError) {
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe(message)
    }
    return
  }
  throw new Error('expected an AppError')
}

function findTable(
  font: Buffer,
  tag: string
): { recordOffset: number; offset: number; length: number } {
  const numTables = font.readUInt16BE(4)
  for (let index = 0; index < numTables; index += 1) {
    const recordOffset = 12 + index * 16
    if (font.subarray(recordOffset, recordOffset + 4).toString('latin1') === tag) {
      return {
        recordOffset,
        offset: font.readUInt32BE(recordOffset + 8),
        length: font.readUInt32BE(recordOffset + 12)
      }
    }
  }
  throw new Error(`missing table ${tag}`)
}

function fontChecksum(font: Buffer): number {
  let sum = 0
  for (let offset = 0; offset < font.length; offset += 4) {
    sum = (sum + font.readUInt32BE(offset)) >>> 0
  }
  return sum
}

describe('parseTrueTypeFont', () => {
  it('parses a plain TrueType font with metrics, names, glyph mapping, and widths', () => {
    const buffer = buildTestTrueTypeFont({
      chars: 'AB中',
      widths: { A: 600, B: 700, 中: 900 },
      postScriptName: 'Custom Font!'
    })
    const font = parseTrueTypeFont(buffer)

    expect(font.unitsPerEm).toBe(1000)
    expect(font.ascent).toBe(800)
    expect(font.descent).toBe(-200)
    expect(font.xMin).toBe(0)
    expect(font.yMin).toBe(-200)
    expect(font.xMax).toBe(1000)
    expect(font.yMax).toBe(800)
    expect(font.glyphCount).toBe(4)
    expect(font.postScriptName).toBe('Custom_Font_')
    expect(font.data.equals(buffer)).toBe(true)

    // Sorted code points: 'A' -> 1, 'B' -> 2, '中' -> 3.
    expect(font.glyphIdForCodePoint('A'.codePointAt(0) ?? 0)).toBe(1)
    expect(font.glyphIdForCodePoint('B'.codePointAt(0) ?? 0)).toBe(2)
    expect(font.glyphIdForCodePoint('中'.codePointAt(0) ?? 0)).toBe(3)
    expect(font.glyphIdForCodePoint('Z'.codePointAt(0) ?? 0)).toBe(0)
    expect(font.hasCodePoint('中'.codePointAt(0) ?? 0)).toBe(true)
    expect(font.hasCodePoint('Z'.codePointAt(0) ?? 0)).toBe(false)

    expect(font.glyphWidth(0)).toBe(600)
    expect(font.glyphWidth(1)).toBe(600)
    expect(font.glyphWidth(2)).toBe(700)
    expect(font.glyphWidth(3)).toBe(900)
    expect(font.glyphWidth(99)).toBe(0)
  })

  it('parses cmap format 4 fonts and defaults missing names', () => {
    const buffer = buildTestTrueTypeFont({
      chars: 'A中',
      format4: true,
      postScriptName: ''
    })
    const font = parseTrueTypeFont(buffer)
    expect(font.postScriptName).toBe('NovelStudioFont')
    expect(font.glyphIdForCodePoint('A'.codePointAt(0) ?? 0)).toBe(1)
    expect(font.glyphIdForCodePoint('中'.codePointAt(0) ?? 0)).toBe(2)
    expect(font.glyphIdForCodePoint('B'.codePointAt(0) ?? 0)).toBe(0)
  })

  it('maps supplementary-plane code points only when the font has a format 12 cmap', () => {
    const format12 = parseTrueTypeFont(buildTestTrueTypeFont({ chars: 'A\u{20000}' }))
    expect(format12.hasCodePoint(0x20000)).toBe(true)
    expect(format12.glyphIdForCodePoint(0x20000)).toBe(2)

    const format4 = parseTrueTypeFont(
      buildTestTrueTypeFont({ chars: 'A\u{20000}', format4: true })
    )
    expect(format4.hasCodePoint(0x20000)).toBe(false)
    expect(format4.glyphIdForCodePoint(0x20000)).toBe(0)
  })

  it('parses a TTC collection and extracts a valid standalone sfnt with checksums', () => {
    const original = buildTestTrueTypeFont({ chars: 'AB中', postScriptName: 'CollectedFont' })
    const ttc = buildTestTrueTypeFont({
      chars: 'AB中',
      postScriptName: 'CollectedFont',
      collection: true
    })
    expect(ttc.subarray(0, 4).toString('latin1')).toBe('ttcf')

    const font = parseTrueTypeFont(ttc)
    expect(font.postScriptName).toBe('CollectedFont')
    expect(font.unitsPerEm).toBe(1000)
    expect(font.glyphIdForCodePoint('中'.codePointAt(0) ?? 0)).toBe(3)
    expect(font.glyphWidth(1)).toBe(500)

    expect(font.data.subarray(0, 4).toString('latin1')).not.toBe('ttcf')
    expect(font.data.readUInt32BE(0)).toBe(0x00010000)
    expect(font.data.length).toBe(original.length)
    expect(fontChecksum(font.data)).toBe(0xb1b0afba)
    // Same tables/data regardless of container framing.
    expect(parseTrueTypeFont(font.data).glyphIdForCodePoint('B'.codePointAt(0) ?? 0)).toBe(2)
  })

  it('falls back to the default PostScript name when the name table is absent', () => {
    const buffer = Buffer.from(buildTestTrueTypeFont({ chars: 'A' }))
    const name = findTable(buffer, 'name')
    buffer.write('xxxx', name.recordOffset, 'latin1')
    expect(parseTrueTypeFont(buffer).postScriptName).toBe('NovelStudioFont')
  })

  it('rejects non-buffers, truncated data, and unknown sfnt versions', () => {
    expectFontError(() => parseTrueTypeFont(null as unknown as Buffer), PDF_FONT_INVALID_MESSAGE)
    expectFontError(() => parseTrueTypeFont(Buffer.alloc(0)), PDF_FONT_INVALID_MESSAGE)
    expectFontError(() => parseTrueTypeFont(Buffer.alloc(11)), PDF_FONT_INVALID_MESSAGE)

    const font = buildTestTrueTypeFont({ chars: 'A' })
    expectFontError(() => parseTrueTypeFont(font.subarray(0, font.length - 10)), PDF_FONT_INVALID_MESSAGE)

    const badVersion = Buffer.from(font)
    badVersion.writeUInt32BE(0x12345678, 0)
    expectFontError(() => parseTrueTypeFont(badVersion), PDF_FONT_INVALID_MESSAGE)

    const emptyCollection = Buffer.alloc(16)
    emptyCollection.write('ttcf', 0, 'latin1')
    emptyCollection.writeUInt32BE(0x00010000, 4)
    emptyCollection.writeUInt32BE(0, 8)
    expectFontError(() => parseTrueTypeFont(emptyCollection), PDF_FONT_INVALID_MESSAGE)
  })

  it('rejects CFF/OpenType outline fonts with the unsupported copy', () => {
    const otto = Buffer.alloc(12)
    otto.write('OTTO', 0, 'latin1')
    otto.writeUInt16BE(0, 4)
    expectFontError(() => parseTrueTypeFont(otto), PDF_FONT_UNSUPPORTED_MESSAGE)

    const cffTagged = Buffer.from(buildTestTrueTypeFont({ chars: 'A' }))
    const glyf = findTable(cffTagged, 'glyf')
    cffTagged.write('CFF ', glyf.recordOffset, 'latin1')
    expectFontError(() => parseTrueTypeFont(cffTagged), PDF_FONT_UNSUPPORTED_MESSAGE)
  })

  it('rejects missing required tables and out-of-bounds table data', () => {
    for (const tag of ['head', 'hhea', 'maxp', 'hmtx', 'cmap', 'loca', 'glyf']) {
      const buffer = Buffer.from(buildTestTrueTypeFont({ chars: 'A' }))
      const table = findTable(buffer, tag)
      buffer.write('xxxx', table.recordOffset, 'latin1')
      expectFontError(() => parseTrueTypeFont(buffer), PDF_FONT_INVALID_MESSAGE)
    }

    const badOffset = Buffer.from(buildTestTrueTypeFont({ chars: 'A' }))
    const cmap = findTable(badOffset, 'cmap')
    badOffset.writeUInt32BE(badOffset.length + 100, cmap.recordOffset + 8)
    expectFontError(() => parseTrueTypeFont(badOffset), PDF_FONT_INVALID_MESSAGE)

    const badLength = Buffer.from(buildTestTrueTypeFont({ chars: 'A' }))
    const hmtx = findTable(badLength, 'hmtx')
    badLength.writeUInt32BE(1, hmtx.recordOffset + 12)
    expectFontError(() => parseTrueTypeFont(badLength), PDF_FONT_INVALID_MESSAGE)
  })

  it('rejects invalid metrics and malformed cmap subtables', () => {
    const zeroUnits = Buffer.from(buildTestTrueTypeFont({ chars: 'A' }))
    const head = findTable(zeroUnits, 'head')
    zeroUnits.writeUInt16BE(0, head.offset + 18)
    expectFontError(() => parseTrueTypeFont(zeroUnits), PDF_FONT_INVALID_MESSAGE)

    const zeroGlyphs = Buffer.from(buildTestTrueTypeFont({ chars: 'A' }))
    const maxp = findTable(zeroGlyphs, 'maxp')
    zeroGlyphs.writeUInt16BE(0, maxp.offset + 4)
    expectFontError(() => parseTrueTypeFont(zeroGlyphs), PDF_FONT_INVALID_MESSAGE)

    const badCmapFormat = Buffer.from(buildTestTrueTypeFont({ chars: 'A' }))
    const cmap = findTable(badCmapFormat, 'cmap')
    badCmapFormat.writeUInt16BE(99, cmap.offset + 12)
    expectFontError(() => parseTrueTypeFont(badCmapFormat), PDF_FONT_INVALID_MESSAGE)

    const badCmapOffset = Buffer.from(buildTestTrueTypeFont({ chars: 'A' }))
    const cmapTable = findTable(badCmapOffset, 'cmap')
    badCmapOffset.writeUInt32BE(cmapTable.length + 50, cmapTable.offset + 8)
    expectFontError(() => parseTrueTypeFont(badCmapOffset), PDF_FONT_INVALID_MESSAGE)
  })

  it('handles custom unitsPerEm and empty glyph sets cleanly', () => {
    const scaled = parseTrueTypeFont(buildTestTrueTypeFont({ chars: 'A', unitsPerEm: 2048 }))
    expect(scaled.unitsPerEm).toBe(2048)
    expect(scaled.ascent).toBe(Math.round(2048 * 0.8))
    expect(scaled.descent).toBe(-Math.round(2048 * 0.2))

    const empty = parseTrueTypeFont(buildTestTrueTypeFont({ chars: '' }))
    expect(empty.glyphCount).toBe(1)
    expect(empty.hasCodePoint('A'.codePointAt(0) ?? 0)).toBe(false)
  })
})
