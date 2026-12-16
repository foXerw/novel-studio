import { inflateRawSync } from 'node:zlib'
import { AppError } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { buildZip } from './zipWriter'

interface ParsedZipEntry {
  name: string
  method: number
  flags: number
  localFlags: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  dosTime: number
  dosDate: number
  localDosTime: number
  localDosDate: number
  versionMadeBy: number
  versionNeeded: number
  externalAttributes: number
  localOffset: number
  data: Buffer
}

/** Independent bitwise CRC-32 implementation used to verify the writer. */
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

function decodeDosDateTime(time: number, date: number): {
  year: number
  month: number
  day: number
  hours: number
  minutes: number
  seconds: number
} {
  return {
    year: 1980 + (date >>> 9),
    month: (date >>> 5) & 0x0f,
    day: date & 0x1f,
    hours: (time >>> 11) & 0x1f,
    minutes: (time >>> 5) & 0x3f,
    seconds: (time & 0x1f) * 2
  }
}

function readZip(zip: Buffer): ParsedZipEntry[] {
  expect(zip.length).toBeGreaterThanOrEqual(22)
  const eocdOffset = zip.length - 22
  expect(zip.readUInt32LE(eocdOffset)).toBe(0x06054b50)
  expect(zip.readUInt16LE(eocdOffset + 4)).toBe(0)
  expect(zip.readUInt16LE(eocdOffset + 6)).toBe(0)
  const entryCount = zip.readUInt16LE(eocdOffset + 10)
  expect(zip.readUInt16LE(eocdOffset + 8)).toBe(entryCount)
  const centralSize = zip.readUInt32LE(eocdOffset + 12)
  const centralOffset = zip.readUInt32LE(eocdOffset + 16)
  expect(zip.readUInt16LE(eocdOffset + 20)).toBe(0)
  expect(centralOffset + centralSize).toBe(eocdOffset)

  const entries: ParsedZipEntry[] = []
  let cursor = centralOffset
  for (let index = 0; index < entryCount; index += 1) {
    expect(zip.readUInt32LE(cursor)).toBe(0x02014b50)
    const versionMadeBy = zip.readUInt16LE(cursor + 4)
    const versionNeeded = zip.readUInt16LE(cursor + 6)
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
    const diskStart = zip.readUInt16LE(cursor + 34)
    const internalAttributes = zip.readUInt16LE(cursor + 36)
    const externalAttributes = zip.readUInt32LE(cursor + 38)
    const localOffset = zip.readUInt32LE(cursor + 42)
    expect(diskStart).toBe(0)
    expect(internalAttributes).toBe(0)
    const name = zip
      .subarray(cursor + 46, cursor + 46 + nameLength)
      .toString('utf8')
    cursor += 46 + nameLength + extraLength + commentLength

    expect(zip.readUInt32LE(localOffset)).toBe(0x04034b50)
    expect(zip.readUInt16LE(localOffset + 4)).toBe(versionNeeded)
    const localFlags = zip.readUInt16LE(localOffset + 6)
    expect(zip.readUInt16LE(localOffset + 8)).toBe(method)
    const localDosTime = zip.readUInt16LE(localOffset + 10)
    const localDosDate = zip.readUInt16LE(localOffset + 12)
    const localCrc = zip.readUInt32LE(localOffset + 14)
    const localCompressedSize = zip.readUInt32LE(localOffset + 18)
    const localUncompressedSize = zip.readUInt32LE(localOffset + 22)
    const localNameLength = zip.readUInt16LE(localOffset + 26)
    const localExtraLength = zip.readUInt16LE(localOffset + 28)
    expect(localFlags).toBe(flags)
    expect(localDosTime).toBe(dosTime)
    expect(localDosDate).toBe(dosDate)
    expect(localCrc).toBe(crc)
    expect(localCompressedSize).toBe(compressedSize)
    expect(localUncompressedSize).toBe(uncompressedSize)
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
      localFlags,
      crc32: crc,
      compressedSize,
      uncompressedSize,
      dosTime,
      dosDate,
      localDosTime,
      localDosDate,
      versionMadeBy,
      versionNeeded,
      externalAttributes,
      localOffset,
      data
    })
  }
  expect(cursor).toBe(centralOffset + centralSize)
  return entries
}

function captureInvalidInput(fn: () => unknown): AppError {
  try {
    fn()
  } catch (error) {
    if (error instanceof AppError) {
      return error
    }
    throw error
  }
  throw new Error('Expected an AppError')
}

const DEFAULT_DOS_TIME = 0
const DEFAULT_DOS_DATE = 0x21

describe('buildZip', () => {
  it('writes entries in input order with UTF-8 names, CRCs, sizes, and roundtrip data', () => {
    const binary = Buffer.from([0x00, 0x01, 0x02, 0x7f, 0x80, 0xfe, 0xff])
    const entries = [
      { path: 'mimetype', content: 'application/epub+zip', compress: false },
      { path: '文本/你好.txt', content: '你好，世界！\n', compress: true },
      { path: 'data/binary.bin', content: binary },
      { path: 'crc-check.txt', content: '123456789' },
      { path: 'empty-compressed.txt', content: '' },
      { path: 'empty-stored.txt', content: '', compress: false }
    ]
    const zip = buildZip(entries, {
      modifiedAt: new Date(Date.UTC(2026, 11, 16, 8, 30, 45))
    })
    const parsed = readZip(zip)

    expect(parsed.map((entry) => entry.name)).toEqual([
      'mimetype',
      '文本/你好.txt',
      'data/binary.bin',
      'crc-check.txt',
      'empty-compressed.txt',
      'empty-stored.txt'
    ])
    expect(parsed.map((entry) => entry.method)).toEqual([0, 8, 8, 8, 8, 0])
    expect(parsed.map((entry) => entry.data)).toEqual([
      Buffer.from('application/epub+zip', 'utf8'),
      Buffer.from('你好，世界！\n', 'utf8'),
      binary,
      Buffer.from('123456789', 'utf8'),
      Buffer.alloc(0),
      Buffer.alloc(0)
    ])
    expect(parsed.map((entry) => entry.crc32)).toEqual([
      testCrc32(Buffer.from('application/epub+zip', 'utf8')),
      testCrc32(Buffer.from('你好，世界！\n', 'utf8')),
      testCrc32(binary),
      0xcbf43926,
      testCrc32(Buffer.alloc(0)),
      testCrc32(Buffer.alloc(0))
    ])
    expect(parsed.map((entry) => entry.uncompressedSize)).toEqual([
      20,
      Buffer.byteLength('你好，世界！\n', 'utf8'),
      binary.length,
      9,
      0,
      0
    ])
    for (const entry of parsed) {
      expect(entry.flags).toBe(0x0800)
      expect(entry.localFlags).toBe(0x0800)
      expect(entry.versionMadeBy).toBe(20)
      expect(entry.versionNeeded).toBe(20)
      expect(entry.externalAttributes).toBe(0)
    }
    expect(parsed[0]!.compressedSize).toBe(parsed[0]!.uncompressedSize)
    expect(parsed[5]!.compressedSize).toBe(0)
    expect(parsed[4]!.compressedSize).toBeGreaterThan(0)
    expect(parsed[4]!.uncompressedSize).toBe(0)

    let expectedOffset = 0
    for (const entry of parsed) {
      expect(entry.localOffset).toBe(expectedOffset)
      expectedOffset += 30 + Buffer.byteLength(entry.name, 'utf8') + entry.compressedSize
    }

    const explicit = decodeDosDateTime(parsed[0]!.dosTime, parsed[0]!.dosDate)
    expect(explicit).toEqual({
      year: 2026,
      month: 12,
      day: 16,
      hours: 8,
      minutes: 30,
      seconds: 44
    })
  })

  it('uses the fixed 1980-01-01 UTC default timestamp and encodes modifiedAt in UTC', () => {
    const defaultZip = buildZip([{ path: 'a.txt', content: 'a' }])
    const [defaultEntry] = readZip(defaultZip)
    expect(defaultEntry!.dosTime).toBe(DEFAULT_DOS_TIME)
    expect(defaultEntry!.dosDate).toBe(DEFAULT_DOS_DATE)
    expect(decodeDosDateTime(defaultEntry!.dosTime, defaultEntry!.dosDate)).toEqual({
      year: 1980,
      month: 1,
      day: 1,
      hours: 0,
      minutes: 0,
      seconds: 0
    })

    const explicitZip = buildZip([{ path: 'a.txt', content: 'a' }], {
      modifiedAt: new Date(Date.UTC(2026, 0, 2, 3, 4, 5))
    })
    const [explicitEntry] = readZip(explicitZip)
    expect(explicitEntry!.dosTime).toBe((3 << 11) | (4 << 5) | 2)
    expect(explicitEntry!.dosDate).toBe(((2026 - 1980) << 9) | (1 << 5) | 2)
    expect(decodeDosDateTime(explicitEntry!.dosTime, explicitEntry!.dosDate)).toEqual({
      year: 2026,
      month: 1,
      day: 2,
      hours: 3,
      minutes: 4,
      seconds: 4
    })

    const invalidZip = buildZip([{ path: 'a.txt', content: 'a' }], {
      modifiedAt: new Date(Number.NaN)
    })
    const [invalidEntry] = readZip(invalidZip)
    expect(invalidEntry!.dosTime).toBe(DEFAULT_DOS_TIME)
    expect(invalidEntry!.dosDate).toBe(DEFAULT_DOS_DATE)

    const beforeEpochZip = buildZip([{ path: 'a.txt', content: 'a' }], {
      modifiedAt: new Date(Date.UTC(1979, 5, 15, 10, 20, 30))
    })
    const [beforeEpochEntry] = readZip(beforeEpochZip)
    expect(beforeEpochEntry!.dosTime).toBe(DEFAULT_DOS_TIME)
    expect(beforeEpochEntry!.dosDate).toBe(DEFAULT_DOS_DATE)

    const farFutureZip = buildZip([{ path: 'a.txt', content: 'a' }], {
      modifiedAt: new Date(Date.UTC(2200, 0, 1))
    })
    const [farFutureEntry] = readZip(farFutureZip)
    expect(decodeDosDateTime(farFutureEntry!.dosTime, farFutureEntry!.dosDate)).toEqual({
      year: 2107,
      month: 12,
      day: 31,
      hours: 23,
      minutes: 59,
      seconds: 58
    })
  })

  it('produces deterministic bytes for the same input and date', () => {
    const entries = [
      { path: 'one.txt', content: '第一个文件' },
      { path: 'nested/two.bin', content: Buffer.from([1, 2, 3, 4]) }
    ]
    const date = new Date(Date.UTC(2026, 5, 1, 12, 0, 0))
    const first = buildZip(entries, { modifiedAt: date })
    const second = buildZip(entries, { modifiedAt: date })
    expect(first.equals(second)).toBe(true)

    const defaultFirst = buildZip(entries)
    const defaultSecond = buildZip(entries)
    expect(defaultFirst.equals(defaultSecond)).toBe(true)

    const later = buildZip(entries, {
      modifiedAt: new Date(Date.UTC(2026, 5, 1, 12, 1, 0))
    })
    expect(first.equals(later)).toBe(false)
  })

  it('builds a valid empty archive', () => {
    const zip = buildZip([])
    expect(zip.length).toBe(22)
    expect(readZip(zip)).toEqual([])
  })

  it('accepts safe relative paths including hidden and dotted file names', () => {
    const paths = [
      'a.txt',
      'folder/sub/file.md',
      '.hidden',
      'folder/.hidden',
      'folder/..file',
      'folder/file..name',
      'folder/...',
      'A B.txt',
      '章节/第一章.txt'
    ]
    const parsed = readZip(
      buildZip(paths.map((path) => ({ path, content: path })))
    )
    expect(parsed.map((entry) => entry.name)).toEqual(paths)
  })

  it('rejects empty, absolute, backslash, and dot-segment paths with INVALID_INPUT', () => {
    const invalidPaths = [
      '',
      '   ',
      '/',
      '/abs.txt',
      '\\abs.txt',
      'a\\b.txt',
      '.',
      '..',
      './a.txt',
      '../evil.txt',
      'a/../b.txt',
      'a/./b.txt',
      'a//b.txt',
      'dir/',
      'a/\u0000b.txt'
    ]
    for (const path of invalidPaths) {
      const error = captureInvalidInput(() =>
        buildZip([{ path, content: 'x' }])
      )
      expect(error, JSON.stringify(path)).toBeInstanceOf(AppError)
      expect(error.code, JSON.stringify(path)).toBe('INVALID_INPUT')
      expect(error.message, JSON.stringify(path)).toBe('无效的压缩包路径')
    }
  })

  it('rejects duplicate entry paths with INVALID_INPUT', () => {
    const error = captureInvalidInput(() =>
      buildZip([
        { path: 'duplicate.txt', content: 'first' },
        { path: 'other.txt', content: 'other' },
        { path: 'duplicate.txt', content: 'second', compress: false }
      ])
    )
    expect(error).toBeInstanceOf(AppError)
    expect(error.code).toBe('INVALID_INPUT')
    expect(error.message).toBe('压缩包路径重复')

    const distinct = readZip(
      buildZip([
        { path: 'a/b.txt', content: '1' },
        { path: 'a/b.txt.bak', content: '2' }
      ])
    )
    expect(distinct.map((entry) => entry.name)).toEqual(['a/b.txt', 'a/b.txt.bak'])
  })

  it('defaults to deflate and stores uncompressed entries when compress is false', () => {
    const repeated = '重复内容'.repeat(50)
    const parsed = readZip(
      buildZip(
        [
          { path: 'default.txt', content: repeated },
          { path: 'explicit-compressed.txt', content: repeated, compress: true },
          { path: 'stored.txt', content: repeated, compress: false }
        ],
        { modifiedAt: new Date(Date.UTC(2026, 0, 1)) }
      )
    )
    expect(parsed.map((entry) => entry.method)).toEqual([8, 8, 0])
    expect(parsed[2]!.compressedSize).toBe(parsed[2]!.uncompressedSize)
    expect(parsed[2]!.compressedSize).toBe(Buffer.byteLength(repeated, 'utf8'))
    expect(parsed[0]!.compressedSize).toBeLessThan(parsed[0]!.uncompressedSize)
  })
})
