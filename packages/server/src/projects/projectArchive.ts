import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import { AppError } from '@novel-studio/core'
import type { ZipReadEntry } from '../services/zipReader'
import { PROJECT_LOCK_FILE } from './lock'
import { PROJECT_DB_FILE, PROJECT_MANIFEST_FILE, readProjectManifest } from './workspace'

/** File extension accepted for project archives. */
export const PROJECT_ARCHIVE_EXTENSION = '.zip'
/** Maximum archive file size and uncompressed payload size accepted on import. */
export const PROJECT_ARCHIVE_MAX_BYTES = 512 * 1024 * 1024
/** Hidden workspace directory prefix used while extracting an archive. */
export const ARCHIVE_IMPORT_STAGING_PREFIX = '.archive-import-'
export const PROJECT_ARCHIVE_ERROR_MESSAGE = '项目压缩包无效'
export const PROJECT_ARCHIVE_EXPORT_ERROR_MESSAGE = '导出项目压缩包失败，请稍后重试'

export interface ProjectArchiveFile {
  path: string
  content: Buffer
}

const ROOT_EXCLUDED_NAMES = new Set([
  PROJECT_MANIFEST_FILE,
  PROJECT_LOCK_FILE,
  PROJECT_DB_FILE,
  'backups',
  'exports',
  'project.db-wal',
  'project.db-shm',
  'project.db-journal'
])
const ROOT_EXCLUDED_PREFIXES = ['.project.json.', '.restore-']

function comparePaths(left: string, right: string): number {
  if (left < right) {
    return -1
  }
  return left > right ? 1 : 0
}

/**
 * Collects the files that make up a project archive: `project.json` (exact
 * bytes), the consistent `project.db` snapshot, and every other project file
 * except runtime artifacts (`project.lock`, `backups/`, `exports/`, WAL/journal
 * sidecars, and archive/restore temp files at the root). Paths use `/` and
 * order is deterministic.
 */
export function collectProjectArchiveFiles(
  projectDir: string,
  snapshotDb: Buffer
): ProjectArchiveFile[] {
  const manifestPath = join(projectDir, PROJECT_MANIFEST_FILE)
  if (!existsSync(manifestPath)) {
    throw new AppError('NOT_FOUND', '项目文件夹缺少 project.json')
  }
  try {
    readProjectManifest(projectDir)
  } catch {
    throw new AppError('INVALID_INPUT', '项目清单无效')
  }
  const manifestBytes = readFileSync(manifestPath)

  const extraFiles: ProjectArchiveFile[] = []
  const walk = (currentDir: string, prefix: string): void => {
    const entries = readdirSync(currentDir, { withFileTypes: true }).sort((left, right) =>
      comparePaths(left.name, right.name)
    )
    for (const entry of entries) {
      if (
        prefix === '' &&
        (ROOT_EXCLUDED_NAMES.has(entry.name) ||
          ROOT_EXCLUDED_PREFIXES.some((excludedPrefix) =>
            entry.name.startsWith(excludedPrefix)
          ))
      ) {
        continue
      }
      const relativePath = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      const fullPath = join(currentDir, entry.name)
      const stat = lstatSync(fullPath)
      if (stat.isSymbolicLink()) {
        continue
      }
      if (stat.isDirectory()) {
        walk(fullPath, relativePath)
      } else if (stat.isFile()) {
        extraFiles.push({ path: relativePath, content: readFileSync(fullPath) })
      }
    }
  }
  walk(projectDir, '')
  extraFiles.sort((left, right) => comparePaths(left.path, right.path))

  return [
    { path: PROJECT_MANIFEST_FILE, content: manifestBytes },
    { path: PROJECT_DB_FILE, content: snapshotDb },
    ...extraFiles
  ]
}

/**
 * Extracts validated archive entries into `destinationDir`. Root
 * `project.lock` entries are skipped so an imported project never inherits a
 * foreign lock. Filesystem failures (e.g. file/directory collisions or
 * Windows-hostile names) surface as `INVALID_INPUT('项目压缩包无效')`.
 */
export function extractProjectArchive(
  entries: readonly ZipReadEntry[],
  destinationDir: string
): void {
  try {
    mkdirSync(destinationDir, { recursive: true })
  } catch {
    throw new AppError('INVALID_INPUT', PROJECT_ARCHIVE_ERROR_MESSAGE)
  }
  for (const entry of entries) {
    if (entry.path === PROJECT_LOCK_FILE) {
      continue
    }
    const targetPath = join(destinationDir, ...entry.path.split('/'))
    try {
      mkdirSync(dirname(targetPath), { recursive: true })
      writeFileSync(targetPath, entry.content)
    } catch {
      throw new AppError('INVALID_INPUT', PROJECT_ARCHIVE_ERROR_MESSAGE)
    }
  }
}
