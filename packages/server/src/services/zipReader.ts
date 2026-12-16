import { inflateRawSync } from 'node:zlib'
import { AppError } from '@novel-studio/core'
import { crc32 } from './zipWriter'

/**
 * Dependency-free ZIP reader for project archives.
 *
 * Parses the central directory (the authoritative record of every entry) and
 * extracts stored/deflated entries using only Node's `node:zlib`. It is
 * deliberately strict: archive paths must be safe relative POSIX paths,
 * encrypted entries / unsupported compression methods / Zip64 / multi-disk
 * markers are rejected, sizes and CRC-32 checksums are verified, and entry
 * count / uncompressed size limits guard against decompression bombs. Every
 * failure throws `AppError('INVALID_INPUT', ...)`.
 */

export interface ZipReadEntry {
  path: string
  content: Buffer
}

export interface ZipReadLimits {
  maxEntries?: number
  maxEntryUncompressedBytes?: number
  maxTotalUncompressedBytes?: number
}

export const DEFAULT_ZIP_READ_LIMITS = {
  maxEntries: 10_000,
  maxEntryUncompressedBytes: 256 * 1024 * 1024,
  maxTotalUncompressedBytes: 512 * 1024 * 1024
} as const

const INVALID_MESSAGE = '压缩包无效'
const ENCRYPTED_MESSAGE = '压缩包已加密，暂不支持'
const UNSUPPORTED_METHOD_MESSAGE = '不支持的压缩方式'
const INVALID_PATH_MESSAGE = '压缩包路径无效'
const DUPLICATE_PATH_MESSAGE = '压缩包条目重复'
const TOO_MANY_ENTRIES_MESSAGE = '压缩包条目过多'
const TOO_LARGE_MESSAGE = '压缩包内容过大'

const ZIP_LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50
const ZIP_CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50
const ZIP_EOCD_SIGNATURE = 0x06054b50
const ZIP_METHOD_STORED = 0
const ZIP_METHOD_DEFLATE = 8
const ZIP_FLAG_ENCRYPTED = 0x0001
const ZIP_FLAG_STRONG_ENCRYPTION = 0x0040
const UINT16_MAX = 0xffff
const UINT32_MAX = 0xffffffff
const EOCD_MIN_LENGTH = 22
const MAX_EOCD_COMMENT = 0xffff

const WINDOWS_RESERVED_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9'
])
const ILLEGAL_SEGMENT_CHARACTERS = '<>:"|?*'

function fail(message: string): never {
  throw new AppError('INVALID_INPUT', message)
}

/** Rejects traversal, absolute, Windows-hostile, and duplicated entries. */
function validateArchivePath(path: string): void {
  if (path.length === 0 || path.includes('\u0000')) {
    fail(INVALID_PATH_MESSAGE)
  }
  if (path.startsWith('/') || path.startsWith('\\') || path.includes('\\')) {
    fail(INVALID_PATH_MESSAGE)
  }
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') {
      fail(INVALID_PATH_MESSAGE)
    }
    if (segment.endsWith('.') || segment.endsWith(' ')) {
      fail(INVALID_PATH_MESSAGE)
    }
    for (const character of segment) {
      const code = character.codePointAt(0) ?? 0
      if (
        code <= 0x1f ||
        (code >= 0x7f && code <= 0x9f) ||
        ILLEGAL_SEGMENT_CHARACTERS.includes(character)
      ) {
        fail(INVALID_PATH_MESSAGE)
      }
    }
    const base = segment.split('.')[0] ?? ''
    if (
      WINDOWS_RESERVED_NAMES.has(segment.toUpperCase()) ||
      WINDOWS_RESERVED_NAMES.has(base.toUpperCase())
    ) {
      fail(INVALID_PATH_MESSAGE)
    }
  }
}

function decodeName(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return fail(INVALID_MESSAGE)
  }
}

function findEocdOffset(buffer: Buffer): number {
  const earliest = Math.max(0, buffer.length - EOCD_MIN_LENGTH - MAX_EOCD_COMMENT)
  for (let offset = buffer.length - EOCD_MIN_LENGTH; offset >= earliest; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== ZIP_EOCD_SIGNATURE) {
      continue
    }
    const commentLength = buffer.readUInt16LE(offset + 20)
    if (offset + EOCD_MIN_LENGTH + commentLength === buffer.length) {
      return offset
    }
  }
  return fail(INVALID_MESSAGE)
}

function readEntry(
  buffer: Buffer,
  centralHeaderOffset: number,
  cdOffset: number,
  limits: Required<ZipReadLimits>,
  totalUncompressed: number
): { entry: ZipReadEntry | null; nextOffset: number; uncompressedBytes: number } {
  const flags = buffer.readUInt16LE(centralHeaderOffset + 8)
  if ((flags & ZIP_FLAG_ENCRYPTED) !== 0 || (flags & ZIP_FLAG_STRONG_ENCRYPTION) !== 0) {
    fail(ENCRYPTED_MESSAGE)
  }

  const method = buffer.readUInt16LE(centralHeaderOffset + 10)
  if (method !== ZIP_METHOD_STORED && method !== ZIP_METHOD_DEFLATE) {
    fail(UNSUPPORTED_METHOD_MESSAGE)
  }

  const expectedCrc = buffer.readUInt32LE(centralHeaderOffset + 16)
  const compressedSize = buffer.readUInt32LE(centralHeaderOffset + 20)
  const uncompressedSize = buffer.readUInt32LE(centralHeaderOffset + 24)
  const nameLength = buffer.readUInt16LE(centralHeaderOffset + 28)
  const extraLength = buffer.readUInt16LE(centralHeaderOffset + 30)
  const commentLength = buffer.readUInt16LE(centralHeaderOffset + 32)
  const diskStart = buffer.readUInt16LE(centralHeaderOffset + 34)
  const localHeaderOffset = buffer.readUInt32LE(centralHeaderOffset + 42)

  if (
    compressedSize === UINT32_MAX ||
    uncompressedSize === UINT32_MAX ||
    localHeaderOffset === UINT32_MAX ||
    diskStart !== 0
  ) {
    fail(INVALID_MESSAGE)
  }

  const nextOffset = centralHeaderOffset + 46 + nameLength + extraLength + commentLength
  const nameStart = centralHeaderOffset + 46
  const nameBytes = buffer.subarray(nameStart, nameStart + nameLength)
  const name = decodeName(nameBytes)

  if (name.endsWith('/')) {
    validateArchivePath(name.slice(0, -1))
    return { entry: null, nextOffset, uncompressedBytes: 0 }
  }

  validateArchivePath(name)

  if (
    uncompressedSize > limits.maxEntryUncompressedBytes ||
    totalUncompressed + uncompressedSize > limits.maxTotalUncompressedBytes
  ) {
    fail(TOO_LARGE_MESSAGE)
  }

  if (localHeaderOffset + 30 > buffer.length) {
    fail(INVALID_MESSAGE)
  }
  if (buffer.readUInt32LE(localHeaderOffset) !== ZIP_LOCAL_FILE_HEADER_SIGNATURE) {
    fail(INVALID_MESSAGE)
  }
  const localNameLength = buffer.readUInt16LE(localHeaderOffset + 26)
  const localExtraLength = buffer.readUInt16LE(localHeaderOffset + 28)
  const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength
  const dataEnd = dataStart + compressedSize
  if (dataStart > buffer.length || dataEnd > buffer.length || dataEnd > cdOffset) {
    fail(INVALID_MESSAGE)
  }
  const raw = buffer.subarray(dataStart, dataEnd)

  let content: Buffer
  if (method === ZIP_METHOD_STORED) {
    if (compressedSize !== uncompressedSize) {
      fail(INVALID_MESSAGE)
    }
    content = Buffer.from(raw)
  } else {
    try {
      content = inflateRawSync(raw, { maxOutputLength: Math.max(1, uncompressedSize) })
    } catch {
      return fail(INVALID_MESSAGE)
    }
    if (content.length !== uncompressedSize) {
      fail(INVALID_MESSAGE)
    }
  }

  if (crc32(content) !== expectedCrc) {
    fail(INVALID_MESSAGE)
  }

  return { entry: { path: name, content }, nextOffset, uncompressedBytes: uncompressedSize }
}

/**
 * Reads every file entry from a ZIP archive in central-directory order.
 * Directory entries (names ending in `/`) are validated and skipped.
 */
export function readZip(buffer: Buffer, limits: ZipReadLimits = {}): ZipReadEntry[] {
  if (!Buffer.isBuffer(buffer) || buffer.length < EOCD_MIN_LENGTH) {
    return fail(INVALID_MESSAGE)
  }

  const resolvedLimits: Required<ZipReadLimits> = {
    maxEntries: limits.maxEntries ?? DEFAULT_ZIP_READ_LIMITS.maxEntries,
    maxEntryUncompressedBytes:
      limits.maxEntryUncompressedBytes ??
      DEFAULT_ZIP_READ_LIMITS.maxEntryUncompressedBytes,
    maxTotalUncompressedBytes:
      limits.maxTotalUncompressedBytes ?? DEFAULT_ZIP_READ_LIMITS.maxTotalUncompressedBytes
  }

  const eocdOffset = findEocdOffset(buffer)
  const diskNumber = buffer.readUInt16LE(eocdOffset + 4)
  const centralDisk = buffer.readUInt16LE(eocdOffset + 6)
  const entriesOnDisk = buffer.readUInt16LE(eocdOffset + 8)
  const entriesTotal = buffer.readUInt16LE(eocdOffset + 10)
  const cdSize = buffer.readUInt32LE(eocdOffset + 12)
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16)

  if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== entriesTotal) {
    fail(INVALID_MESSAGE)
  }
  if (entriesTotal === UINT16_MAX || cdSize === UINT32_MAX || cdOffset === UINT32_MAX) {
    fail(INVALID_MESSAGE)
  }
  if (entriesTotal > resolvedLimits.maxEntries) {
    fail(TOO_MANY_ENTRIES_MESSAGE)
  }
  if (cdOffset + cdSize > eocdOffset) {
    fail(INVALID_MESSAGE)
  }

  const cdEnd = cdOffset + cdSize
  let cursor = cdOffset
  let totalUncompressed = 0
  const seenPaths = new Set<string>()
  const entries: ZipReadEntry[] = []

  for (let index = 0; index < entriesTotal; index += 1) {
    if (cursor + 46 > cdEnd) {
      fail(INVALID_MESSAGE)
    }
    if (buffer.readUInt32LE(cursor) !== ZIP_CENTRAL_DIRECTORY_SIGNATURE) {
      fail(INVALID_MESSAGE)
    }
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const recordEnd = cursor + 46 + nameLength + extraLength + commentLength
    if (recordEnd > cdEnd) {
      fail(INVALID_MESSAGE)
    }

    const { entry, nextOffset, uncompressedBytes } = readEntry(
      buffer,
      cursor,
      cdOffset,
      resolvedLimits,
      totalUncompressed
    )
    cursor = nextOffset
    totalUncompressed += uncompressedBytes

    if (entry === null) {
      continue
    }
    if (seenPaths.has(entry.path)) {
      fail(DUPLICATE_PATH_MESSAGE)
    }
    seenPaths.add(entry.path)
    entries.push(entry)
  }

  if (cursor !== cdEnd) {
    fail(INVALID_MESSAGE)
  }
  return entries
}
