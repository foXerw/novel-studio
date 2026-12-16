import { deflateRawSync } from 'node:zlib'
import { AppError } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { readZip } from './zipReader'
import { buildZip } from './zipWriter'

const INVALID = '压缩包无效'
const ENCRYPTED = '压缩包已加密，暂不支持'
const UNSUPPORTED_METHOD = '不支持的压缩方式'
const INVALID_PATH = '压缩包路径无效'
const DUPLICATE_PATH = '压缩包条目重复'
const TOO_MANY = '压缩包条目过多'
const TOO_LARGE = '压缩包内容过大'

function captureError(action: () => unknown): AppError {
  try {
    action()
  } catch (error) {
    if (error instanceof AppError) {
      return error
    }
    throw error
  }
  throw new Error('expected an AppError')
}

function expectZipError(action: () => unknown, message: string): void {
  const error = captureError(action)
  expect(error).toBeInstanceOf(AppError)
  expect(error.code).toBe('INVALID_INPUT')
  expect(error.message).toBe(message)
}

function eocdOffset(zip: Buffer): number {
  return zip.length - 22
}

function centralOffset(zip: Buffer): number {
  return zip.readUInt32LE(eocdOffset(zip) + 16)
}

function localDataStart(zip: Buffer, centralHeaderOffset: number): number {
  const localOffset = zip.readUInt32LE(centralHeaderOffset + 42)
  const nameLength = zip.readUInt16LE(localOffset + 26)
  const extraLength = zip.readUInt16LE(localOffset + 28)
  return localOffset + 30 + nameLength + extraLength
}

/** Replaces every occurrence of an equal-length name in local and central headers. */
function replaceEntryName(zip: Buffer, placeholder: string, replacement: Buffer): Buffer {
  const placeholderBytes = Buffer.from(placeholder, 'utf8')
  expect(replacement.length).toBe(placeholderBytes.length)
  const copy = Buffer.from(zip)
  let from = 0
  let replacements = 0
  while (true) {
    const at = copy.indexOf(placeholderBytes, from)
    if (at === -1) break
    replacement.copy(copy, at)
    replacements += 1
    from = at + replacement.length
  }
  expect(replacements).toBe(2)
  return copy
}

describe('readZip', () => {
  it('round-trips stored, deflated, empty, binary, and UTF-8 entries in order', () => {
    const binary = Buffer.from([0x00, 0xff, 0x10, 0x80, 0x7f])
    const zip = buildZip([
      { path: 'project.json', content: '{"title":"星海"}' },
      { path: 'assets/cover.bin', content: binary, compress: false },
      { path: 'empty.txt', content: '' },
      { path: '深层/目录/第三章.md', content: '# 雨夜\n\n正文。' }
    ])

    const entries = readZip(zip)

    expect(entries.map((entry) => entry.path)).toEqual([
      'project.json',
      'assets/cover.bin',
      'empty.txt',
      '深层/目录/第三章.md'
    ])
    expect(entries[0]?.content.toString('utf8')).toBe('{"title":"星海"}')
    expect(entries[1]?.content.equals(binary)).toBe(true)
    expect(entries[2]?.content.length).toBe(0)
    expect(entries[3]?.content.toString('utf8')).toBe('# 雨夜\n\n正文。')
  })

  it('returns an empty list for an empty archive', () => {
    expect(readZip(buildZip([]))).toEqual([])
  })

  it('skips directory entries', () => {
    const zip = replaceEntryName(buildZip([{ path: 'dir1', content: '' }]), 'dir1', Buffer.from('dir/'))

    expect(readZip(zip)).toEqual([])
  })

  it('accepts the data-descriptor flag and relies on central directory sizes', () => {
    const zip = buildZip([{ path: 'note.txt', content: 'hello' }])
    const central = centralOffset(zip)
    const mutated = Buffer.from(zip)
    mutated.writeUInt16LE(mutated.readUInt16LE(central + 8) | 0x0008, central + 8)

    expect(readZip(mutated)).toEqual([{ path: 'note.txt', content: Buffer.from('hello') }])
  })

  it('accepts an archive with an EOCD comment', () => {
    const zip = buildZip([{ path: 'note.txt', content: 'hello' }])
    const comment = Buffer.from('shared archive', 'utf8')
    const withComment = Buffer.concat([zip, comment])
    const eocd = withComment.length - 22 - comment.length
    withComment.writeUInt16LE(comment.length, eocd + 20)

    expect(readZip(withComment)[0]?.content.toString('utf8')).toBe('hello')
  })

  it('rejects non-buffer, too-short, and missing-EOCD inputs', () => {
    expectZipError(() => readZip('not a buffer' as unknown as Buffer), INVALID)
    expectZipError(() => readZip(Buffer.alloc(0)), INVALID)
    expectZipError(() => readZip(Buffer.alloc(23)), INVALID)
    const zip = Buffer.from(buildZip([{ path: 'a.txt', content: 'a' }]))
    zip.writeUInt32LE(0, eocdOffset(zip))
    expectZipError(() => readZip(zip), INVALID)
  })

  it('rejects multi-disk and Zip64 archives', () => {
    const multiDisk = Buffer.from(buildZip([{ path: 'a.txt', content: 'a' }]))
    multiDisk.writeUInt16LE(1, eocdOffset(multiDisk) + 4)
    expectZipError(() => readZip(multiDisk), INVALID)

    const diskEntries = Buffer.from(buildZip([{ path: 'a.txt', content: 'a' }]))
    diskEntries.writeUInt16LE(0, eocdOffset(diskEntries) + 8)
    expectZipError(() => readZip(diskEntries), INVALID)

    const zip64Count = Buffer.from(buildZip([{ path: 'a.txt', content: 'a' }]))
    zip64Count.writeUInt16LE(0xffff, eocdOffset(zip64Count) + 10)
    expectZipError(() => readZip(zip64Count), INVALID)

    const zip64Offset = Buffer.from(buildZip([{ path: 'a.txt', content: 'a' }]))
    zip64Offset.writeUInt32LE(0xffffffff, eocdOffset(zip64Offset) + 16)
    expectZipError(() => readZip(zip64Offset), INVALID)

    const zip64Entry = Buffer.from(buildZip([{ path: 'a.txt', content: 'a' }]))
    zip64Entry.writeUInt32LE(0xffffffff, centralOffset(zip64Entry) + 24)
    expectZipError(() => readZip(zip64Entry), INVALID)
  })

  it('rejects encrypted entries and unsupported compression methods', () => {
    const encrypted = Buffer.from(buildZip([{ path: 'a.txt', content: 'secret' }]))
    const encryptedCentral = centralOffset(encrypted)
    encrypted.writeUInt16LE(0x0001, encryptedCentral + 8)
    expectZipError(() => readZip(encrypted), ENCRYPTED)

    const strongEncrypted = Buffer.from(buildZip([{ path: 'a.txt', content: 'secret' }]))
    strongEncrypted.writeUInt16LE(0x0040, centralOffset(strongEncrypted) + 8)
    expectZipError(() => readZip(strongEncrypted), ENCRYPTED)

    const unsupported = Buffer.from(buildZip([{ path: 'a.txt', content: 'data' }]))
    unsupported.writeUInt16LE(12, centralOffset(unsupported) + 10)
    expectZipError(() => readZip(unsupported), UNSUPPORTED_METHOD)
  })

  it('rejects truncated archives, bad headers, and out-of-bounds offsets', () => {
    const zip = buildZip([{ path: 'a.txt', content: 'hello world' }])
    expectZipError(() => readZip(zip.subarray(0, zip.length - 5)), INVALID)
    expectZipError(() => readZip(zip.subarray(0, 20)), INVALID)

    const badCentralSig = Buffer.from(zip)
    badCentralSig.writeUInt32LE(0, centralOffset(badCentralSig))
    expectZipError(() => readZip(badCentralSig), INVALID)

    const badLocalSig = Buffer.from(zip)
    badLocalSig.writeUInt32LE(0, badLocalSig.readUInt32LE(centralOffset(badLocalSig) + 42))
    expectZipError(() => readZip(badLocalSig), INVALID)

    const badLocalOffset = Buffer.from(zip)
    badLocalOffset.writeUInt32LE(9999, centralOffset(badLocalOffset) + 42)
    expectZipError(() => readZip(badLocalOffset), INVALID)

    const centralPastEocd = Buffer.from(zip)
    centralPastEocd.writeUInt32LE(10_000, eocdOffset(centralPastEocd) + 12)
    expectZipError(() => readZip(centralPastEocd), INVALID)

    const truncatedData = Buffer.from(zip)
    truncatedData.writeUInt32LE(9999, centralOffset(truncatedData) + 20)
    expectZipError(() => readZip(truncatedData), INVALID)

    const truncatedNames = Buffer.from(zip)
    truncatedNames.writeUInt16LE(999, centralOffset(truncatedNames) + 28)
    expectZipError(() => readZip(truncatedNames), INVALID)
  })

  it('rejects CRC mismatches and inflated-size mismatches', () => {
    const badCrc = Buffer.from(buildZip([{ path: 'a.txt', content: 'hello' }]))
    badCrc.writeUInt32LE(0, centralOffset(badCrc) + 16)
    expectZipError(() => readZip(badCrc), INVALID)

    const badSize = Buffer.from(buildZip([{ path: 'a.txt', content: 'hello' }]))
    badSize.writeUInt32LE(4, centralOffset(badSize) + 24)
    expectZipError(() => readZip(badSize), INVALID)

    const storedSizeMismatch = Buffer.from(
      buildZip([{ path: 'a.txt', content: 'hello', compress: false }])
    )
    storedSizeMismatch.writeUInt32LE(4, centralOffset(storedSizeMismatch) + 24)
    expectZipError(() => readZip(storedSizeMismatch), INVALID)
  })

  it('rejects invalid deflate data', () => {
    const zip = Buffer.from(buildZip([{ path: 'a.txt', content: 'hello hello hello' }]))
    const central = centralOffset(zip)
    const dataStart = localDataStart(zip, central)
    zip.writeUInt32LE(0xffffffff, dataStart)

    expectZipError(() => readZip(zip), INVALID)
  })

  it('rejects unsafe archive paths', () => {
    const unsafe: Array<{ placeholder: string; target: string | Buffer }> = [
      { placeholder: 'aaaaaaa', target: '../evil' },
      { placeholder: 'aaaa', target: '/abs' },
      { placeholder: 'aaa', target: 'a\\b' },
      { placeholder: 'aaaa', target: 'C:/x' },
      { placeholder: 'aaaa', target: 'a//b' },
      { placeholder: 'aaaaa', target: 'a/./b' },
      { placeholder: 'aaaa', target: 'a/..' },
      { placeholder: 'aaaaaaaa', target: 'foo./bar' },
      { placeholder: 'aaaaaaaa', target: 'foo /bar' },
      { placeholder: 'aaa', target: 'CON' },
      { placeholder: 'aaaaaaa', target: 'aux.txt' },
      { placeholder: 'aaaaa', target: 'a\x00b/c' },
      { placeholder: 'aaaaa', target: 'a:b/c' },
      { placeholder: 'aaaaa', target: 'a*b/c' },
      { placeholder: 'aaaaaa', target: 'com1/x' },
      { placeholder: 'aaaaa', target: 'a\tb/c' }
    ]

    for (const { placeholder, target } of unsafe) {
      const zip = buildZip([{ path: placeholder, content: 'x' }])
      expect(placeholder.length).toBe(target.length)
      const replacement =
        typeof target === 'string' ? Buffer.from(target, 'utf8') : target
      const mutated = replaceEntryName(zip, placeholder, replacement)
      expectZipError(() => readZip(mutated), INVALID_PATH)
    }
  })

  it('rejects duplicate paths and invalid UTF-8 names', () => {
    const duplicate = buildZip([
      { path: 'one.txt', content: 'a' },
      { path: 'two.txt', content: 'b' }
    ])
    const shared = Buffer.from('dup.txt')
    const duplicated = replaceEntryName(duplicate, 'one.txt', shared)
    const both = replaceEntryName(duplicated, 'two.txt', shared)
    expectZipError(() => readZip(both), DUPLICATE_PATH)

    const badName = buildZip([{ path: 'ok', content: 'x' }])
    const mutated = replaceEntryName(badName, 'ok', Buffer.from([0xff, 0xfe]))
    expectZipError(() => readZip(mutated), INVALID)
  })

  it('enforces entry-count and uncompressed-size limits', () => {
    const zip = buildZip([
      { path: 'a.txt', content: 'hello' },
      { path: 'b.txt', content: 'world' }
    ])

    expectZipError(() => readZip(zip, { maxEntries: 1 }), TOO_MANY)
    expectZipError(() => readZip(zip, { maxEntryUncompressedBytes: 4 }), TOO_LARGE)
    expectZipError(() => readZip(zip, { maxTotalUncompressedBytes: 9 }), TOO_LARGE)
    expect(readZip(zip, { maxEntries: 2, maxTotalUncompressedBytes: 10 })).toHaveLength(2)
  })

  it('rejects an archive whose declared uncompressed size is far larger than the limit', () => {
    const zip = Buffer.from(buildZip([{ path: 'a.txt', content: 'hello' }]))
    zip.writeUInt32LE(10_000, centralOffset(zip) + 24)
    expectZipError(() => readZip(zip, { maxEntryUncompressedBytes: 1024 }), TOO_LARGE)
  })

  it('rejects an entry whose compressed bytes overlap the central directory', () => {
    const zip = Buffer.from(buildZip([{ path: 'a.txt', content: 'hello' }]))
    zip.writeUInt32LE(4096, centralOffset(zip) + 20)
    expectZipError(() => readZip(zip), INVALID)
  })

  it('round-trips a directory entry followed by a file entry', () => {
    const entries = readZip(
      buildZip([
        { path: 'a', content: '' },
        { path: 'a/b.txt', content: 'body' }
      ])
    )
    expect(entries.map((entry) => entry.path)).toEqual(['a', 'a/b.txt'])
  })

  it('handles a stored empty file and a deflated empty file', () => {
    const storedEmpty = deflateRawSync(Buffer.alloc(0))
    expect(storedEmpty.length).toBeGreaterThan(0)
    const entries = readZip(
      buildZip([
        { path: 'stored.txt', content: '', compress: false },
        { path: 'deflated.txt', content: '', compress: true }
      ])
    )
    expect(entries.map((entry) => entry.content.length)).toEqual([0, 0])
  })

  it('rejects a central directory count larger than the records present', () => {
    const zip = Buffer.from(buildZip([{ path: 'a.txt', content: 'a' }]))
    zip.writeUInt16LE(2, eocdOffset(zip) + 10)
    zip.writeUInt16LE(2, eocdOffset(zip) + 8)
    expectZipError(() => readZip(zip), INVALID)
  })

  it('rejects a central directory with mismatched size', () => {
    const zip = Buffer.from(buildZip([{ path: 'a.txt', content: 'a' }]))
    const eocd = eocdOffset(zip)
    zip.writeUInt32LE(zip.readUInt32LE(eocd + 12) + 1, eocd + 12)
    expectZipError(() => readZip(zip), INVALID)
  })
})
