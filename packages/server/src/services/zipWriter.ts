import { deflateRawSync } from 'node:zlib'
import { AppError } from '@novel-studio/core'

/**
 * Dependency-free ZIP archive writer for publishing exports (DOCX/ePub).
 *
 * Produces a deterministic, standards-compliant ZIP using only Node's
 * `node:zlib` for raw deflate. Entries are written in input order, filenames
 * are encoded as UTF-8 (general purpose bit 11), and timestamps use DOS date
 * and time encoded from a single fixed UTC date so repeated builds produce
 * identical bytes.
 */

/** A single file entry to write into a ZIP archive. */
export interface ZipEntryInput {
  path: string
  content: string | Buffer
  /** Deflate when true (the default); store uncompressed when false. */
  compress?: boolean
}

/** Options for `buildZip`. */
export interface ZipBuildOptions {
  modifiedAt?: Date
}

const INVALID_PATH_MESSAGE = '无效的压缩包路径'
const DUPLICATE_PATH_MESSAGE = '压缩包路径重复'
const TOO_MANY_ENTRIES_MESSAGE = '压缩包条目过多'

const DEFAULT_MODIFIED_AT = new Date(Date.UTC(1980, 0, 1))
const MIN_DOS_YEAR = 1980
const MAX_DOS_YEAR = 2107

const ZIP_LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50
const ZIP_CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50
const ZIP_EOCD_SIGNATURE = 0x06054b50
const ZIP_VERSION = 20
const ZIP_VERSION_MADE_BY = 20
const ZIP_FLAG_UTF8 = 0x0800
const ZIP_METHOD_STORED = 0
const ZIP_METHOD_DEFLATE = 8
const UINT16_MAX = 0xffff

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[index] = value >>> 0
  }
  return table
})()

/** Standard CRC-32 (IEEE 802.3, polynomial 0xEDB88320) over raw bytes. */
export function crc32(data: Buffer): number {
  let crc = 0xffffffff
  for (let index = 0; index < data.length; index += 1) {
    crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ data[index]) & 0xff]
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** Rejects empty, absolute, backslash-separated, dot-segment, or malformed paths. */
function validateEntryPath(path: string): void {
  if (typeof path !== 'string' || path.trim() === '') {
    throw new AppError('INVALID_INPUT', INVALID_PATH_MESSAGE)
  }
  if (path.startsWith('/') || path.startsWith('\\') || path.includes('\\')) {
    throw new AppError('INVALID_INPUT', INVALID_PATH_MESSAGE)
  }
  if (path.includes('\u0000')) {
    throw new AppError('INVALID_INPUT', INVALID_PATH_MESSAGE)
  }
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new AppError('INVALID_INPUT', INVALID_PATH_MESSAGE)
    }
  }
}

/** Converts a UTC date to the fixed DOS date/time fields used on every entry. */
function encodeDosDateTime(modifiedAt?: Date): { time: number; date: number } {
  const valid =
    modifiedAt instanceof Date && !Number.isNaN(modifiedAt.getTime())
  const source: Date = valid && modifiedAt instanceof Date ? modifiedAt : DEFAULT_MODIFIED_AT
  let year = source.getUTCFullYear()
  let month = source.getUTCMonth()
  let day = source.getUTCDate()
  let hours = source.getUTCHours()
  let minutes = source.getUTCMinutes()
  let seconds = source.getUTCSeconds()

  if (year < MIN_DOS_YEAR) {
    // DOS timestamps cannot represent dates before 1980; clamp to the epoch.
    year = MIN_DOS_YEAR
    month = 0
    day = 1
    hours = 0
    minutes = 0
    seconds = 0
  } else if (year > MAX_DOS_YEAR) {
    year = MAX_DOS_YEAR
    month = 11
    day = 31
    hours = 23
    minutes = 59
    seconds = 59
  }

  const time = (hours << 11) | (minutes << 5) | Math.floor(seconds / 2)
  const date = ((year - MIN_DOS_YEAR) << 9) | ((month + 1) << 5) | day
  return { time, date }
}

/**
 * Builds a ZIP archive from `entries` in input order.
 *
 * Paths must be relative POSIX paths (no leading `/`, no `\` separators, no
 * empty/`.`/`..` segments) and unique; violations throw
 * `AppError('INVALID_INPUT', ...)`. `compress` defaults to true; false stores
 * the entry uncompressed (required for the ePub `mimetype` entry).
 */
export function buildZip(
  entries: readonly ZipEntryInput[],
  options: ZipBuildOptions = {}
): Buffer {
  if (entries.length > UINT16_MAX) {
    throw new AppError('INVALID_INPUT', TOO_MANY_ENTRIES_MESSAGE)
  }
  const { time, date } = encodeDosDateTime(options.modifiedAt)
  const seenPaths = new Set<string>()
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    validateEntryPath(entry.path)
    if (seenPaths.has(entry.path)) {
      throw new AppError('INVALID_INPUT', DUPLICATE_PATH_MESSAGE)
    }
    seenPaths.add(entry.path)

    const name = Buffer.from(entry.path, 'utf8')
    if (name.length > UINT16_MAX) {
      throw new AppError('INVALID_INPUT', INVALID_PATH_MESSAGE)
    }
    const raw =
      typeof entry.content === 'string'
        ? Buffer.from(entry.content, 'utf8')
        : entry.content
    const compress = entry.compress !== false
    const method = compress ? ZIP_METHOD_DEFLATE : ZIP_METHOD_STORED
    const data = compress ? deflateRawSync(raw) : raw
    const checksum = crc32(raw)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(ZIP_LOCAL_FILE_HEADER_SIGNATURE, 0)
    localHeader.writeUInt16LE(ZIP_VERSION, 4)
    localHeader.writeUInt16LE(ZIP_FLAG_UTF8, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(time, 10)
    localHeader.writeUInt16LE(date, 12)
    localHeader.writeUInt32LE(checksum, 14)
    localHeader.writeUInt32LE(data.length, 18)
    localHeader.writeUInt32LE(raw.length, 22)
    localHeader.writeUInt16LE(name.length, 26)
    localHeader.writeUInt16LE(0, 28)

    const localOffset = offset
    localParts.push(localHeader, name, data)
    offset += localHeader.length + name.length + data.length

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(ZIP_CENTRAL_DIRECTORY_SIGNATURE, 0)
    centralHeader.writeUInt16LE(ZIP_VERSION_MADE_BY, 4)
    centralHeader.writeUInt16LE(ZIP_VERSION, 6)
    centralHeader.writeUInt16LE(ZIP_FLAG_UTF8, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(time, 12)
    centralHeader.writeUInt16LE(date, 14)
    centralHeader.writeUInt32LE(checksum, 16)
    centralHeader.writeUInt32LE(data.length, 20)
    centralHeader.writeUInt32LE(raw.length, 24)
    centralHeader.writeUInt16LE(name.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(localOffset, 42)
    centralParts.push(centralHeader, name)
  }

  const centralDirectory = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(ZIP_EOCD_SIGNATURE, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDirectory.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDirectory, eocd])
}
