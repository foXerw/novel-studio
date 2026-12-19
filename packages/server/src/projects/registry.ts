import { createHash } from 'node:crypto'
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { basename, extname, join, resolve, sep } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type BackupListView,
  type BackupView,
  type ProjectArchiveView,
  type ProjectCreateInput,
  type ProjectStatus,
  type ProjectSummary,
  type RestoreAuditView
} from '@novel-studio/core'
import type { BackupReason } from '../db/librarySchema'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { PROJECT_MIGRATIONS, applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { readZip } from '../services/zipReader'
import { buildZip } from '../services/zipWriter'
import { backupProjectDatabase } from './backup'
import {
  ARCHIVE_IMPORT_STAGING_PREFIX,
  PROJECT_ARCHIVE_ERROR_MESSAGE,
  PROJECT_ARCHIVE_EXPORT_ERROR_MESSAGE,
  PROJECT_ARCHIVE_EXTENSION,
  PROJECT_ARCHIVE_MAX_BYTES,
  collectProjectArchiveFiles,
  extractProjectArchive
} from './projectArchive'
import { PROJECT_LOCK_FILE, acquireProjectLock, releaseProjectLock } from './lock'
import {
  PROJECT_DB_FILE,
  PROJECT_MANIFEST_FILE,
  PROJECT_SUBDIRECTORIES,
  TRASH_DIR_NAME,
  makeProjectFolderName,
  readProjectManifest,
  trashPath,
  writeProjectManifest
} from './workspace'

/** M1 project schema version recorded in both `project.json` and `library.db`. */
const PROJECT_SCHEMA_VERSION = 1

/** Latest project DB schema version supported by this build. */
const LATEST_PROJECT_SCHEMA_VERSION = PROJECT_MIGRATIONS.reduce(
  (highest, migration) => Math.max(highest, migration.version),
  0
)

export const DEFAULT_BACKUP_RETENTION = 5
export const MIN_BACKUP_RETENTION = 1
export const MAX_BACKUP_RETENTION = 50
export const BACKUP_RETENTION_SETTING_KEY = 'backup_retention'
export const BACKUP_AUTO_SETTING_KEY = 'backup.autoEnabled'
export const BACKUP_AUTO_INVALID_MESSAGE = '自动备份设置无效'
export const BACKUP_DAILY_INTERVAL_SETTING_KEY = 'backup.dailyIntervalDays'
export const BACKUP_DAILY_INTERVAL_INVALID_MESSAGE = '每日备份间隔必须是 1 到 30 之间的整数'
const MIN_BACKUP_DAILY_INTERVAL = 1
const MAX_BACKUP_DAILY_INTERVAL = 30
const DEFAULT_BACKUP_DAILY_INTERVAL = 1
export const BACKUP_RETENTION_INVALID_MESSAGE = '备份保留数量必须是 1 到 50 之间的整数'
const RESTORE_FAILURE_MESSAGE = '恢复备份失败，请稍后重试'
const PRE_RESTORE_FAILED_MESSAGE = '恢复前自动备份失败，已取消恢复'

export interface ProjectRegistryDeps {
  /** Already-migrated library DB; bundled migrations are re-applied idempotently. */
  library: SqliteDatabase
  /** Workspace root that holds project folders (injected by the desktop app). */
  workspaceDir: string
  /** Injectable clock for deterministic tests. */
  now?: () => string
}

interface LibraryProjectRow {
  id: string
  name: string
  folder_path: string
  manifest_hash: string | null
  genre: string | null
  status: ProjectStatus
  series_id: string | null
  cover_path: string | null
  word_count: number
  canon_word_count: number | null
  canon_chapter_count: number | null
  chapter_count: number
  last_opened_at: string | null
  created_at: string
  updated_at: string
  schema_version: number
  pinned: number
  sort_order: number
  last_error: string | null
}

interface BackupDbRow {
  id: string
  project_id: string
  path: string
  reason: BackupReason
  schema_version: number
  size_bytes: number
  created_at: string
  pinned: number
}

interface RestoreAuditDbRow {
  id: string
  project_id: string
  backup_id: string
  backup_reason: BackupReason
  backup_file_name: string
  backup_created_at: string
  pre_restore_backup_id: string | null
  restored_at: string
}

interface ActiveProject {
  projectId: string
  folderPath: string
  db: SqliteDatabase
  summary: ProjectSummary
}

function toSummary(row: LibraryProjectRow): ProjectSummary {
  return {
    id: row.id,
    name: row.name,
    genre: row.genre,
    status: row.status,
    folderPath: row.folder_path,
    wordCount: row.word_count,
    chapterCount: row.chapter_count,
    ...(row.canon_chapter_count != null && row.canon_word_count != null
      ? { canonChapterCount: row.canon_chapter_count, canonWordCount: row.canon_word_count }
      : {}),
    lastOpenedAt: row.last_opened_at,
    createdAt: row.created_at,
    pinned: row.pinned === 1
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const SQLITE_HEADER = 'SQLite format 3\u0000'
const SQLITE_HEADER_LENGTH = 100
const SQLITE_PAGE_SIZES = new Set([512, 1024, 2048, 4096, 8192, 16384, 32768, 65536])

/**
 * A valid project database must carry a plausible SQLite header and whole
 * pages. Checking before `openSqlite` rejects non-database bytes without
 * leaving an open handle behind, so the copied folder can always be cleaned up
 * on failure.
 */
function hasSqliteHeader(path: string): boolean {
  let fd: number | null = null
  try {
    fd = openSync(path, 'r')
    const header = Buffer.alloc(SQLITE_HEADER_LENGTH)
    const bytesRead = readSync(fd, header, 0, header.length, 0)
    if (bytesRead < header.length) {
      return false
    }
    if (header.subarray(0, SQLITE_HEADER.length).toString('latin1') !== SQLITE_HEADER) {
      return false
    }
    const writeVersion = header[18]
    const readVersion = header[19]
    if (
      (writeVersion !== 1 && writeVersion !== 2) ||
      (readVersion !== 1 && readVersion !== 2)
    ) {
      return false
    }
    const rawPageSize = header.readUInt16BE(16)
    const pageSize = rawPageSize === 1 ? 65536 : rawPageSize
    if (!SQLITE_PAGE_SIZES.has(pageSize)) {
      return false
    }
    const fileSize = statSync(path).size
    return fileSize >= pageSize && fileSize % pageSize === 0
  } catch {
    return false
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        // Preserve the probe result.
      }
    }
  }
}

function canonicalPath(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

function pathsEqual(first: string, second: string): boolean {
  const resolvedFirst = resolve(first)
  const resolvedSecond = resolve(second)
  return process.platform === 'win32'
    ? resolvedFirst.toLowerCase() === resolvedSecond.toLowerCase()
    : resolvedFirst === resolvedSecond
}

function isSameOrInsideDirectory(candidate: string, directory: string): boolean {
  const resolvedCandidate = resolve(candidate)
  const resolvedDirectory = resolve(directory)
  const caseInsensitive = process.platform === 'win32'
  const comparableCandidate = caseInsensitive ? resolvedCandidate.toLowerCase() : resolvedCandidate
  const comparableDirectory = caseInsensitive ? resolvedDirectory.toLowerCase() : resolvedDirectory
  if (comparableCandidate === comparableDirectory) {
    return true
  }
  const prefix = comparableDirectory.endsWith(sep)
    ? comparableDirectory
    : `${comparableDirectory}${sep}`
  return comparableCandidate.startsWith(prefix)
}

function isSqliteError(error: unknown): boolean {
  let current: unknown = error
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    const code = (current as Error & { code?: unknown }).code
    if (
      current.name === 'SqliteError' ||
      (typeof code === 'string' && code.startsWith('SQLITE_'))
    ) {
      return true
    }
    current = (current as Error & { cause?: unknown }).cause
  }
  return false
}

function normalizeProjectDatabaseError(error: unknown): unknown {
  if (error instanceof AppError || !isSqliteError(error)) {
    return error
  }
  return new AppError('INVALID_INPUT', '项目数据库无效', error)
}

interface ChapterCounts {
  chapterCount: number
  wordCount: number
  canonChapterCount: number
  canonWordCount: number
}

// One row per chapter. A revision in progress still has a publishable canon.
function readChapterCounts(database: SqliteDatabase): ChapterCounts {
  return database.prepare<[], ChapterCounts>(`
    SELECT COUNT(*) AS chapterCount, COALESCE(SUM(c.word_count), 0) AS wordCount,
           COUNT(r.id) AS canonChapterCount, COALESCE(SUM(r.word_count), 0) AS canonWordCount
    FROM chapters c LEFT JOIN chapter_revisions r
      ON r.id = c.canon_revision_id AND r.chapter_id = c.id AND r.status = 'canon'
  `).get()!
}

/**
 * Owns the lifecycle of projects in one workspace: creation, listing, opening,
 * switching, closing, deletion, renaming, and the single-writer lock.
 *
 * One registry instance holds at most one active project database.
 */
export class ProjectRegistry {
  private readonly library: SqliteDatabase
  private readonly workspaceDir: string
  private readonly now: () => string
  private active: ActiveProject | null = null

  constructor(deps: ProjectRegistryDeps) {
    this.library = deps.library
    this.workspaceDir = deps.workspaceDir
    this.now = deps.now ?? nowIso
    // R9: the library schema ships as bundled SQL, never a runtime filesystem path.
    applyLibraryMigrations(this.library)
  }

  /** Non-trash projects, newest first (creation order breaks identical timestamps). */
  list(): ProjectSummary[] {
    const counts = this.refreshActiveCounts()
    return this.library
      .prepare<[], LibraryProjectRow>(
        "SELECT * FROM projects WHERE status <> 'trash' ORDER BY created_at DESC, rowid DESC"
      )
      .all()
      .map(row => row.id === this.active?.projectId && counts
        ? { ...toSummary(row), ...counts } : toSummary(row))
  }

  /**
   * Creates the project folder (`project.json`, `project.db`, `assets/`,
   * `exports/`, `backups/`) and its library row. The folder is removed if any
   * part of the creation fails, leaving no half-registered project.
   */
  create(input: ProjectCreateInput): ProjectSummary {
    if (input.title.trim().length === 0) {
      throw new AppError('INVALID_INPUT', '项目标题不能为空')
    }

    const id = newId()
    const createdAt = this.now()
    const genre = input.genre ?? null
    const folderPath = join(this.workspaceDir, makeProjectFolderName(input.title, id))

    mkdirSync(this.workspaceDir, { recursive: true })
    if (existsSync(folderPath)) {
      throw new AppError('INTERNAL', '项目文件夹已存在，请重试')
    }

    let folderCreated = false
    let database: SqliteDatabase | null = null

    try {
      mkdirSync(folderPath)
      folderCreated = true
      for (const subdirectory of PROJECT_SUBDIRECTORIES) {
        mkdirSync(join(folderPath, subdirectory))
      }

      const manifestJson = writeProjectManifest(folderPath, {
        schemaVersion: PROJECT_SCHEMA_VERSION,
        projectId: id,
        title: input.title,
        genre,
        premise: '',
        createdAt
      })
      const manifestHash = createHash('sha256').update(manifestJson).digest('hex')

      database = openSqlite(join(folderPath, PROJECT_DB_FILE))
      applyProjectMigrations(database)
      database
        .prepare<[string, string, string | null, number | null, string, string, string, string]>(
          `INSERT INTO project (
             id, title, genre, seed_text, premise, target_length, language,
             permission_mode, review_preset, default_provider_id, ai_settings_json,
             story_contract_json, planning_horizon_json, style_profile_id,
             ledger_version, created_at, updated_at
           ) VALUES (?, ?, ?, NULL, NULL, ?, 'zh-CN', ?, ?, NULL, '{}', '{}', '{}', NULL, 0, ?, ?)`
        )
        .run(
          id,
          input.title,
          genre,
          input.targetLength ?? null,
          input.permissionMode,
          input.reviewPreset,
          createdAt,
          createdAt
        )
      database.close()
      database = null

      this.library
        .prepare<[string, string, string, string, string | null, string, string]>(
          `INSERT INTO projects (
             id, name, folder_path, manifest_hash, genre, status, series_id, cover_path,
             word_count, chapter_count, canon_word_count, canon_chapter_count,
             last_opened_at, created_at, updated_at, schema_version, pinned, sort_order, last_error
           ) VALUES (?, ?, ?, ?, ?, 'active', NULL, NULL, 0, 0, 0, 0, NULL, ?, ?, 1, 0, 0, NULL)`
        )
        .run(id, input.title, folderPath, manifestHash, genre, createdAt, createdAt)

      return {
        id,
        name: input.title,
        genre,
        status: 'active',
        folderPath,
        wordCount: 0,
        canonWordCount: 0,
        canonChapterCount: 0,
        chapterCount: 0,
        lastOpenedAt: null,
        createdAt,
        pinned: false
      }
    } catch (error) {
      if (database !== null) {
        try {
          database.close()
        } catch {
          // Preserve the original failure.
        }
      }
      if (folderCreated) {
        rmSync(folderPath, { recursive: true, force: true })
      }
      throw error
    }
  }

  /**
   * Imports a standalone project folder by cloning it under the workspace with a
   * new id. The source is never modified or locked, `project.lock` is excluded,
   * and any failure removes the copied folder and leaves no library row.
   */
  importFolder(sourcePath: string): ProjectSummary {
    const trimmedPath = sourcePath.trim()
    if (trimmedPath.length === 0) {
      throw new AppError('INVALID_INPUT', '请选择项目文件夹')
    }

    const resolvedSourceDir = resolve(trimmedPath)
    let sourceIsDirectory = false
    try {
      sourceIsDirectory = statSync(resolvedSourceDir).isDirectory()
    } catch {
      // Missing paths are reported as not found below.
    }
    if (!sourceIsDirectory) {
      throw new AppError('NOT_FOUND', '项目文件夹不存在')
    }

    const sourceDir = canonicalPath(resolvedSourceDir)
    const canonicalWorkspaceDir = canonicalPath(this.workspaceDir)
    if (
      isSameOrInsideDirectory(resolvedSourceDir, this.workspaceDir) ||
      isSameOrInsideDirectory(sourceDir, canonicalWorkspaceDir)
    ) {
      throw new AppError('INVALID_INPUT', '不能导入工作区内的项目文件夹')
    }
    if (
      isSameOrInsideDirectory(this.workspaceDir, resolvedSourceDir) ||
      isSameOrInsideDirectory(canonicalWorkspaceDir, sourceDir)
    ) {
      throw new AppError('INVALID_INPUT', '不能导入包含工作区的项目文件夹')
    }

    if (!existsSync(join(sourceDir, PROJECT_MANIFEST_FILE))) {
      throw new AppError('NOT_FOUND', '项目文件夹缺少 project.json')
    }

    let manifest: ReturnType<typeof readProjectManifest>
    try {
      manifest = readProjectManifest(sourceDir)
    } catch {
      throw new AppError('INVALID_INPUT', '项目清单无效')
    }
    if (manifest.title.trim().length === 0) {
      throw new AppError('INVALID_INPUT', '项目清单无效')
    }

    const sourceDatabasePath = join(sourceDir, PROJECT_DB_FILE)
    let sourceDatabaseIsFile = false
    try {
      sourceDatabaseIsFile = statSync(sourceDatabasePath).isFile()
    } catch {
      // Missing database files are reported as not found below.
    }
    if (!sourceDatabaseIsFile) {
      throw new AppError('NOT_FOUND', '项目文件夹缺少 project.db')
    }

    return this.cloneProjectFolder(sourceDir, manifest)
  }

  /**
   * Exports a project folder as a deterministic `.zip` archive: `project.json`,
   * a WAL-consistent `VACUUM INTO` snapshot of `project.db`, and every other
   * project file except root lock/backups/exports/runtime temp files. The
   * source project is only read, never modified or locked.
   */
  exportArchive(projectId: string, destinationDir: string): ProjectArchiveView {
    const row = this.requireProject(projectId)
    const trimmedDestination = destinationDir.trim()
    if (trimmedDestination.length === 0) {
      throw new AppError('INVALID_INPUT', '请选择导出目录')
    }
    const resolvedDestination = resolve(trimmedDestination)
    let destinationStat: ReturnType<typeof statSync> | null = null
    try {
      destinationStat = statSync(resolvedDestination)
    } catch {
      destinationStat = null
    }
    if (destinationStat === null) {
      throw new AppError('NOT_FOUND', '导出目录不存在')
    }
    if (!destinationStat.isDirectory()) {
      throw new AppError('INVALID_INPUT', '导出目录无效')
    }

    const databasePath = join(row.folder_path, PROJECT_DB_FILE)
    if (!existsSync(row.folder_path) || !existsSync(databasePath)) {
      throw new AppError('NOT_FOUND', '项目文件已丢失')
    }

    const exportedAt = this.now()
    const tempRoot = mkdtempSync(join(tmpdir(), 'novel-studio-archive-'))
    try {
      const snapshotPath = join(tempRoot, PROJECT_DB_FILE)
      try {
        const active = this.active?.projectId === projectId ? this.active.db : null
        const database = active ?? openSqlite(databasePath)
        try {
          const escapedSnapshot = snapshotPath.replace(/'/g, "''")
          database.exec(`VACUUM INTO '${escapedSnapshot}'`)
        } finally {
          if (active === null) {
            database.close()
          }
        }
        const snapshot = readFileSync(snapshotPath)
        const files = collectProjectArchiveFiles(row.folder_path, snapshot)
        const buffer = buildZip(files, { modifiedAt: new Date(exportedAt) })

        const baseName = makeProjectFolderName(row.name, projectId)
        let fileName = `${baseName}${PROJECT_ARCHIVE_EXTENSION}`
        let attempt = 1
        while (existsSync(join(resolvedDestination, fileName))) {
          fileName = `${baseName}-${attempt}${PROJECT_ARCHIVE_EXTENSION}`
          attempt += 1
        }
        const targetPath = join(resolvedDestination, fileName)
        const tempPath = join(resolvedDestination, `.${fileName}.${newId()}.tmp`)
        try {
          writeFileSync(tempPath, buffer)
          renameSync(tempPath, targetPath)
        } catch (error) {
          try {
            rmSync(tempPath, { force: true })
          } catch {
            // Preserve the original write failure.
          }
          throw error
        }
        return { path: targetPath, sizeBytes: buffer.length }
      } catch (error) {
        if (error instanceof AppError) {
          throw error
        }
        throw new AppError('INTERNAL', PROJECT_ARCHIVE_EXPORT_ERROR_MESSAGE, error)
      }
    } finally {
      try {
        rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
      } catch {
        // Best-effort temp cleanup.
      }
    }
  }

  /**
   * Imports a `.zip` project archive by extracting it into a hidden staging
   * directory under the workspace and cloning it with a new project id. The
   * archive is validated strictly, the source is untouched, and any failure
   * removes the staging directory, destination folder, and library row.
   */
  importArchive(archivePath: string): ProjectSummary {
    const trimmedPath = archivePath.trim()
    if (trimmedPath.length === 0) {
      throw new AppError('INVALID_INPUT', '请选择项目压缩包')
    }
    const resolvedArchive = resolve(trimmedPath)
    let archiveStat: ReturnType<typeof statSync> | null = null
    try {
      archiveStat = statSync(resolvedArchive)
    } catch {
      archiveStat = null
    }
    if (archiveStat === null || !archiveStat.isFile()) {
      throw new AppError('NOT_FOUND', '项目压缩包不存在')
    }
    if (extname(resolvedArchive).toLowerCase() !== PROJECT_ARCHIVE_EXTENSION) {
      throw new AppError('INVALID_INPUT', '只支持导入 .zip 项目压缩包')
    }
    if (archiveStat.size > PROJECT_ARCHIVE_MAX_BYTES) {
      throw new AppError('INVALID_INPUT', PROJECT_ARCHIVE_ERROR_MESSAGE)
    }

    let entries: ReturnType<typeof readZip>
    try {
      const buffer = readFileSync(resolvedArchive)
      entries = readZip(buffer, {
        maxEntries: 10_000,
        maxEntryUncompressedBytes: PROJECT_ARCHIVE_MAX_BYTES,
        maxTotalUncompressedBytes: PROJECT_ARCHIVE_MAX_BYTES
      })
    } catch {
      throw new AppError('INVALID_INPUT', PROJECT_ARCHIVE_ERROR_MESSAGE)
    }

    mkdirSync(this.workspaceDir, { recursive: true })
    const stagingDir = join(
      this.workspaceDir,
      `${ARCHIVE_IMPORT_STAGING_PREFIX}${newId()}`
    )
    try {
      extractProjectArchive(entries, stagingDir)

      if (!existsSync(join(stagingDir, PROJECT_MANIFEST_FILE))) {
        throw new AppError('NOT_FOUND', '项目压缩包缺少 project.json')
      }
      if (!existsSync(join(stagingDir, PROJECT_DB_FILE))) {
        throw new AppError('NOT_FOUND', '项目压缩包缺少 project.db')
      }
      let manifest: ReturnType<typeof readProjectManifest>
      try {
        manifest = readProjectManifest(stagingDir)
      } catch {
        throw new AppError('INVALID_INPUT', '项目清单无效')
      }
      if (manifest.title.trim().length === 0) {
        throw new AppError('INVALID_INPUT', '项目清单无效')
      }
      return this.cloneProjectFolder(stagingDir, manifest)
    } finally {
      try {
        rmSync(stagingDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
      } catch {
        // Best-effort staging cleanup.
      }
    }
  }

  /**
   * Copies a validated source project folder into the workspace under a new id
   * and registers it in the library. Shared by folder import and archive import.
   */
  private cloneProjectFolder(
    sourceDir: string,
    manifest: ReturnType<typeof readProjectManifest>
  ): ProjectSummary {
    const id = newId()
    const createdAt = this.now()
    const folderPath = join(this.workspaceDir, makeProjectFolderName(manifest.title, id))

    mkdirSync(this.workspaceDir, { recursive: true })
    if (existsSync(folderPath)) {
      throw new AppError('INTERNAL', '项目文件夹已存在，请重试')
    }

    let folderCreated = false
    let database: SqliteDatabase | null = null

    try {
      folderCreated = true
      const rootLockPath = resolve(join(sourceDir, PROJECT_LOCK_FILE))
      cpSync(sourceDir, folderPath, {
        recursive: true,
        dereference: true,
        filter: (source) => !pathsEqual(source, rootLockPath)
      })

      const copiedDatabasePath = join(folderPath, PROJECT_DB_FILE)
      if (!hasSqliteHeader(copiedDatabasePath)) {
        throw new AppError('INVALID_INPUT', '项目数据库无效')
      }

      let counts: ChapterCounts
      try {
        database = openSqlite(copiedDatabasePath)
        applyProjectMigrations(database)

        const project = database
          .prepare<[], { id: string }>('SELECT id FROM project LIMIT 1')
          .get()
        if (project === undefined) {
          throw new AppError('INVALID_INPUT', '项目数据库无效')
        }

        database.prepare<[string, string]>('UPDATE project SET id = ?, title = ?').run(
          id,
          manifest.title
        )

        counts = readChapterCounts(database)
      } catch (error) {
        throw normalizeProjectDatabaseError(error)
      } finally {
        if (database !== null) {
          try {
            database.close()
          } catch {
            // Preserve the original failure.
          }
          database = null
        }
      }

      const manifestJson = writeProjectManifest(folderPath, {
        ...manifest,
        projectId: id,
        title: manifest.title
      })
      const manifestHash = createHash('sha256').update(manifestJson).digest('hex')

      this.library
        .prepare<[string, string, string, string, string | null, number, number, number, number, string, string]>(
          `INSERT INTO projects (
             id, name, folder_path, manifest_hash, genre, status, series_id, cover_path,
             word_count, chapter_count, canon_word_count, canon_chapter_count,
             last_opened_at, created_at, updated_at, schema_version, pinned, sort_order, last_error
           ) VALUES (?, ?, ?, ?, ?, 'active', NULL, NULL, ?, ?, ?, ?, NULL, ?, ?, 1, 0, 0, NULL)`
        )
        .run(
          id,
          manifest.title,
          folderPath,
          manifestHash,
          manifest.genre,
          counts.wordCount,
          counts.chapterCount,
          counts.canonWordCount,
          counts.canonChapterCount,
          createdAt,
          createdAt
        )

      return {
        id,
        name: manifest.title,
        genre: manifest.genre,
        status: 'active',
        folderPath,
        ...counts,
        lastOpenedAt: null,
        createdAt,
        pinned: false
      }
    } catch (error) {
      if (folderCreated) {
        try {
          rmSync(folderPath, {
            recursive: true,
            force: true,
            maxRetries: 5,
            retryDelay: 50
          })
        } catch {
          // Preserve the original failure.
        }
      }
      throw error
    }
  }

  /**
   * Opens a project: closes any active project, takes the single-writer lock,
   * applies project migrations, and stamps `last_opened_at`.
   *
   * The lock is acquired before the project database is opened or migrated, so
   * a rejected second writer never writes schema or content.
   */
  open(projectId: string): ProjectSummary {
    return this.openProject(projectId, true)
  }

  private openProject(projectId: string, autoBackup: boolean): ProjectSummary {
    if (this.active?.projectId === projectId) {
      this.refreshActiveCounts()
      return this.active.summary
    }

    const row = this.requireProject(projectId)

    if (this.active !== null) {
      this.close()
    }

    const databasePath = join(row.folder_path, PROJECT_DB_FILE)
    if (!existsSync(databasePath)) {
      this.setLastError(projectId, '项目数据库文件不存在')
      throw new AppError('NOT_FOUND', '项目文件已丢失')
    }

    // Acquire outside the try: a failed acquisition must not release another
    // process's lock.
    acquireProjectLock(row.folder_path, process.pid, hostname())

    let database: SqliteDatabase | null = null
    try {
      if (autoBackup) {
        const appliedVersion = this.readAppliedProjectVersion(databasePath)
        if (appliedVersion > 0 && appliedVersion < LATEST_PROJECT_SCHEMA_VERSION) {
          // Migrating an older project is the one automatic backup whose
          // failure must abort the open so no schema change happens unprotected.
          backupProjectDatabase(row.folder_path, 'pre_migration', {
            library: this.library,
            projectId,
            now: this.now
          })
          this.pruneBackups(projectId)
        } else if (
          appliedVersion === LATEST_PROJECT_SCHEMA_VERSION &&
          this.getBackupAutoBackup()
        ) {
          const recentDaily = this.hasRecentDailyBackup(
            projectId,
            this.now(),
            this.getBackupDailyIntervalDays()
          )
          this.tryCreateAutoBackup(projectId, row.folder_path, recentDaily ? 'auto_open' : 'daily')
        }
      }

      database = openSqlite(databasePath)
      applyProjectMigrations(database)

      const openedAt = this.now()
      this.library
        .prepare<[string, string]>(
          'UPDATE projects SET last_opened_at = ?, last_error = NULL WHERE id = ?'
        )
        .run(openedAt, projectId)

      const summary: ProjectSummary = { ...toSummary(row), lastOpenedAt: openedAt }
      this.active = { projectId, folderPath: row.folder_path, db: database, summary }
      this.refreshActiveCounts()
      return this.active.summary
    } catch (error) {
      // Any post-lock failure must not leak the DB handle or wedge the lock:
      // retries would otherwise see a false PROJECT_LOCKED until process exit.
      try {
        database?.close()
      } catch {
        // Preserve the original failure.
      }
      releaseProjectLock(row.folder_path)
      try {
        this.setLastError(projectId, errorMessage(error))
      } catch {
        // The library write may be the original failure; keep the first error.
      }
      throw error
    }
  }

  /** The active project's summary and open database, or `null` when closed. */
  getActive(): { summary: ProjectSummary; db: SqliteDatabase } | null {
    if (this.active === null) {
      return null
    }
    return { summary: this.active.summary, db: this.active.db }
  }

  /** Closes the active database and releases its lock (if this process owns it). */
  close(): void {
    this.closeActive(true)
  }

  private closeActive(autoBackup: boolean): void {
    const active = this.active
    if (active === null) {
      return
    }
    this.refreshActiveCounts()
    this.active = null

    try {
      active.db.close()
    } finally {
      if (autoBackup && this.getBackupAutoBackup()) {
        this.tryCreateAutoBackup(active.projectId, active.folderPath, 'auto_close')
      }
      releaseProjectLock(active.folderPath)
    }
  }

  private readAppliedProjectVersion(databasePath: string): number {
    const database = openSqlite(databasePath)
    try {
      const table = database
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'"
        )
        .get()
      if (table === undefined) {
        return 0
      }
      const row = database
        .prepare<[], { version: number | null }>(
          'SELECT MAX(version) AS version FROM schema_migrations'
        )
        .get()
      return row?.version ?? 0
    } finally {
      database.close()
    }
  }

  private tryCreateAutoBackup(
    projectId: string,
    folderPath: string,
    reason: BackupReason
  ): void {
    try {
      backupProjectDatabase(folderPath, reason, {
        library: this.library,
        projectId,
        now: this.now
      })
      this.pruneBackups(projectId)
    } catch {
      // Automatic open/close/daily backups are best-effort and never block access.
    }
  }

  /**
   * Closes the project if active, takes the single-writer lock, moves its folder
   * to `<workspace>/.trash/<id>`, and marks the library row `trash` with the real
   * trash path. The row is kept for recovery. Deleting is a write, so a live
   * writer on another instance yields `PROJECT_LOCKED`.
   */
  delete(projectId: string): void {
    const row = this.findProject(projectId)
    if (row === null) {
      throw new AppError('NOT_FOUND', '项目不存在')
    }
    if (row.status === 'trash') {
      return
    }

    if (this.active?.projectId === projectId) {
      this.closeActive(false)
    }

    const source = row.folder_path
    const destination = trashPath(this.workspaceDir, projectId)
    const deletedAt = this.now()

    if (!existsSync(source)) {
      this.markTrashed(projectId, destination, deletedAt)
      return
    }

    acquireProjectLock(source, process.pid, hostname())
    let lockDirectory = source
    let moved = false
    try {
      mkdirSync(join(this.workspaceDir, TRASH_DIR_NAME), { recursive: true })
      rmSync(destination, { recursive: true, force: true })
      renameSync(source, destination)
      moved = true
      lockDirectory = destination
      this.markTrashed(projectId, destination, deletedAt)
    } catch (error) {
      // Keep the folder and row consistent when the library update fails: move
      // the folder back so the row's `folder_path` still points at real files.
      if (moved) {
        try {
          renameSync(destination, source)
          lockDirectory = source
        } catch {
          // Leave the folder in trash; the original error is still reported.
        }
      }
      throw error
    } finally {
      releaseProjectLock(lockDirectory)
    }
  }

  /**
   * Renames the project in content truth (`project.db.project.title`), the
   * manifest, and the library row. The folder name/path stays put and
   * `manifest_hash` is recomputed from the exact written manifest.
   */
  rename(projectId: string, name: string): ProjectSummary {
    const title = name.trim()
    if (title.length === 0) {
      throw new AppError('INVALID_INPUT', '项目名称不能为空')
    }

    const row = this.requireProject(projectId)
    const databasePath = join(row.folder_path, PROJECT_DB_FILE)
    if (!existsSync(row.folder_path) || !existsSync(databasePath)) {
      throw new AppError('NOT_FOUND', '项目文件已丢失')
    }

    const active = this.active?.projectId === projectId ? this.active : null
    let lockAcquired = false
    if (active === null) {
      // Renaming writes content truth, so it must take the single-writer lock.
      acquireProjectLock(row.folder_path, process.pid, hostname())
      lockAcquired = true
    }

    const renamedAt = this.now()
    try {
      const manifest = readProjectManifest(row.folder_path)

      const database = active?.db ?? openSqlite(databasePath)
      try {
        database
          .prepare<[string, string]>('UPDATE project SET title = ?, updated_at = ?')
          .run(title, renamedAt)
      } finally {
        if (active === null) {
          database.close()
        }
      }

      const manifestJson = writeProjectManifest(row.folder_path, { ...manifest, title })
      const manifestHash = createHash('sha256').update(manifestJson).digest('hex')

      this.library
        .prepare<[string, string, string, string]>(
          'UPDATE projects SET name = ?, manifest_hash = ?, updated_at = ? WHERE id = ?'
        )
        .run(title, manifestHash, renamedAt, projectId)

      const summary: ProjectSummary = { ...toSummary(row), name: title }
      if (active !== null) {
        active.summary = summary
      }
      return summary
    } finally {
      if (lockAcquired) {
        releaseProjectLock(row.folder_path)
      }
    }
  }

  /**
   * Recomputes a project's library summary counts (`word_count`,
   * `chapter_count`) from its project database and returns the updated summary.
   */
  syncProjectSummary(projectId: string): ProjectSummary {
    const row = this.requireProject(projectId)
    const databasePath = join(row.folder_path, PROJECT_DB_FILE)
    if (!existsSync(row.folder_path) || !existsSync(databasePath)) {
      throw new AppError('NOT_FOUND', '项目文件已丢失')
    }
    if (!hasSqliteHeader(databasePath)) {
      throw new AppError('INVALID_INPUT', '项目数据库无效')
    }

    let database: SqliteDatabase | null = null
    let counts: ChapterCounts
    try {
      database = openSqlite(databasePath)
      counts = readChapterCounts(database)
    } catch (error) {
      throw normalizeProjectDatabaseError(error)
    } finally {
      database?.close()
    }
    return this.writeCounts(toSummary(row), counts)
  }

  private writeCounts(summary: ProjectSummary, counts: ChapterCounts): ProjectSummary {
    this.library.prepare(
      `UPDATE projects SET word_count = ?, chapter_count = ?, canon_word_count = ?,
       canon_chapter_count = ?, updated_at = ? WHERE id = ?`
    ).run(counts.wordCount, counts.chapterCount, counts.canonWordCount,
      counts.canonChapterCount, this.now(), summary.id)
    const updated = { ...summary, ...counts }
    if (this.active?.projectId === summary.id) this.active.summary = updated
    return updated
  }

  /** Update only at navigation boundaries, never inside a manuscript transaction. */
  private refreshActiveCounts(): ChapterCounts | undefined {
    if (!this.active) return
    const { db, summary } = this.active
    let counts: ChapterCounts | undefined
    try {
      counts = readChapterCounts(db)
      if (counts.wordCount !== summary.wordCount || counts.chapterCount !== summary.chapterCount ||
          counts.canonWordCount !== summary.canonWordCount ||
          counts.canonChapterCount !== summary.canonChapterCount) {
        this.writeCounts(summary, counts)
      }
    } catch {
      // A stale library cache can be retried on the next list, close or open.
    }
    return counts
  }

  /**
   * Rollback helper for a project that failed right after creation: closes it if
   * active, removes its folder, and deletes its library row (best effort).
   */
  discardNewProject(projectId: string): void {
    if (this.active?.projectId === projectId) {
      this.closeActive(false)
    }

    const row = this.findProject(projectId)
    if (row === null) {
      return
    }

    try {
      if (row.folder_path.trim().length > 0) {
        rmSync(row.folder_path, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 50
        })
      }
    } catch {
      // Best-effort folder cleanup; still remove the library row.
    }

    this.library.prepare<[string]>('DELETE FROM projects WHERE id = ?').run(projectId)
  }

  /** Creates a backup snapshot and records a `backups` row for the project. */
  backup(projectId: string, reason: BackupReason): string {
    const row = this.findProject(projectId)
    if (row === null) {
      throw new AppError('NOT_FOUND', '项目不存在')
    }
    const backupPath = backupProjectDatabase(row.folder_path, reason, {
      library: this.library,
      projectId,
      now: this.now
    })
    this.pruneBackups(projectId)
    return backupPath
  }

  /** Lists a project's backups newest first, reporting whether each file exists. */
  listBackups(projectId: string): BackupView[] {
    this.requireProject(projectId)
    return this.library
      .prepare<[string], BackupDbRow>(
        'SELECT * FROM backups WHERE project_id = ? ORDER BY created_at DESC, rowid DESC'
      )
      .all(projectId)
      .map((row) => this.toBackupView(row))
  }

  /** Backup list plus the current project's retention limit. */
  getBackupListView(projectId: string): BackupListView {
    return { backups: this.listBackups(projectId), retention: this.getBackupRetention() }
  }

  /** Reads the stored retention limit, falling back to the default when invalid. */
  getBackupRetention(): number {
    const row = this.library
      .prepare<[string], { value_json: string }>(
        'SELECT value_json FROM app_settings WHERE key = ?'
      )
      .get(BACKUP_RETENTION_SETTING_KEY)
    if (row === undefined) {
      return DEFAULT_BACKUP_RETENTION
    }
    try {
      const parsed: unknown = JSON.parse(row.value_json)
      if (
        typeof parsed === 'number' &&
        Number.isInteger(parsed) &&
        parsed >= MIN_BACKUP_RETENTION &&
        parsed <= MAX_BACKUP_RETENTION
      ) {
        return parsed
      }
    } catch {
      // Fall through to the default for malformed stored values.
    }
    return DEFAULT_BACKUP_RETENTION
  }

  /** Validates and persists the number of backups kept per project. */
  setBackupRetention(retention: number): number {
    if (
      !Number.isInteger(retention) ||
      retention < MIN_BACKUP_RETENTION ||
      retention > MAX_BACKUP_RETENTION
    ) {
      throw new AppError('INVALID_INPUT', BACKUP_RETENTION_INVALID_MESSAGE)
    }
    this.library
      .prepare<[string, string, string]>(
        `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(BACKUP_RETENTION_SETTING_KEY, JSON.stringify(retention), this.now())
    return retention
  }

  /**
   * Whether automatic open/close/daily backups are enabled. Missing or
   * malformed stored values fall back to enabled (the M9–M19 behavior).
   */
  getBackupAutoBackup(): boolean {
    const row = this.library
      .prepare<[string], { value_json: string }>(
        'SELECT value_json FROM app_settings WHERE key = ?'
      )
      .get(BACKUP_AUTO_SETTING_KEY)
    if (row === undefined) {
      return true
    }
    try {
      const parsed: unknown = JSON.parse(row.value_json)
      if (typeof parsed === 'boolean') {
        return parsed
      }
    } catch {
      // Fall through to the default for malformed stored values.
    }
    return true
  }

  /**
   * Reads how many UTC days apart automatic `daily` backups are taken (1–30).
   * Missing or malformed stored values fall back to 1 (daily).
   */
  getBackupDailyIntervalDays(): number {
    const row = this.library
      .prepare<[string], { value_json: string }>(
        'SELECT value_json FROM app_settings WHERE key = ?'
      )
      .get(BACKUP_DAILY_INTERVAL_SETTING_KEY)
    if (row === undefined) {
      return DEFAULT_BACKUP_DAILY_INTERVAL
    }
    try {
      const parsed: unknown = JSON.parse(row.value_json)
      if (
        typeof parsed === 'number' &&
        Number.isInteger(parsed) &&
        parsed >= MIN_BACKUP_DAILY_INTERVAL &&
        parsed <= MAX_BACKUP_DAILY_INTERVAL
      ) {
        return parsed
      }
    } catch {
      // Fall through to the default for malformed stored values.
    }
    return DEFAULT_BACKUP_DAILY_INTERVAL
  }

  /** Validates and persists the daily backup interval in UTC days (1–30). */
  setBackupDailyIntervalDays(days: number): number {
    if (
      typeof days !== 'number' ||
      !Number.isInteger(days) ||
      days < MIN_BACKUP_DAILY_INTERVAL ||
      days > MAX_BACKUP_DAILY_INTERVAL
    ) {
      throw new AppError('INVALID_INPUT', BACKUP_DAILY_INTERVAL_INVALID_MESSAGE)
    }
    this.library
      .prepare<[string, string, string]>(
        `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(BACKUP_DAILY_INTERVAL_SETTING_KEY, JSON.stringify(days), this.now())
    return days
  }

  /**
   * True when a `daily` backup exists inside the last `intervalDays` UTC
   * calendar days (today plus the previous intervalDays − 1 days).
   */
  private hasRecentDailyBackup(projectId: string, now: string, intervalDays: number): boolean {
    const current = new Date(now)
    if (Number.isNaN(current.getTime())) {
      const today = now.slice(0, 10)
      const row = this.library
        .prepare<[string, string], { count: number }>(
          `SELECT COUNT(*) AS count FROM backups
           WHERE project_id = ? AND reason = 'daily' AND substr(created_at, 1, 10) = ?`
        )
        .get(projectId, today)
      return (row?.count ?? 0) > 0
    }
    const cutoff = new Date(
      Date.UTC(
        current.getUTCFullYear(),
        current.getUTCMonth(),
        current.getUTCDate() - (intervalDays - 1)
      )
    ).toISOString()
    const row = this.library
      .prepare<[string, string], { count: number }>(
        `SELECT COUNT(*) AS count FROM backups
         WHERE project_id = ? AND reason = 'daily' AND created_at >= ?`
      )
      .get(projectId, cutoff)
    return (row?.count ?? 0) > 0
  }

  /** Validates and persists the automatic open/close/daily backup switch. */
  setBackupAutoBackup(enabled: boolean): boolean {
    if (typeof enabled !== 'boolean') {
      throw new AppError('INVALID_INPUT', BACKUP_AUTO_INVALID_MESSAGE)
    }
    this.library
      .prepare<[string, string, string]>(
        `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(BACKUP_AUTO_SETTING_KEY, JSON.stringify(enabled), this.now())
    return enabled
  }

  /**
   * Deletes unpinned backups older than the retention limit for one project.
   * Pinned backups are never auto-pruned and do not count toward the limit.
   */
  pruneBackups(projectId: string): number {
    const project = this.findProject(projectId)
    const retention = this.getBackupRetention()
    const rows = this.library
      .prepare<[string], BackupDbRow>(
        'SELECT * FROM backups WHERE project_id = ? ORDER BY created_at DESC, rowid DESC'
      )
      .all(projectId)
    const unpinned = rows.filter((row) => row.pinned === 0)
    if (unpinned.length <= retention) {
      return 0
    }
    const staleRows = unpinned.slice(retention)
    for (const row of staleRows) {
      if (project !== null) {
        this.removeBackupFileIfOwned(project.folder_path, row.path)
      }
      this.library.prepare<[string]>('DELETE FROM backups WHERE id = ?').run(row.id)
    }
    return staleRows.length
  }

  /** Pins or unpins a backup so automatic retention pruning skips it. */
  setBackupPinned(backupId: string, pinned: boolean): void {
    const row = this.library
      .prepare<[string], BackupDbRow>('SELECT * FROM backups WHERE id = ?')
      .get(backupId)
    if (row === undefined) {
      throw new AppError('NOT_FOUND', '备份不存在')
    }
    this.library
      .prepare<[number, string]>('UPDATE backups SET pinned = ? WHERE id = ?')
      .run(pinned ? 1 : 0, backupId)
  }

  /** Deletes one backup row and its file when the file lives in the project's backups dir. */
  deleteBackup(backupId: string): void {
    const row = this.library
      .prepare<[string], BackupDbRow>('SELECT * FROM backups WHERE id = ?')
      .get(backupId)
    if (row === undefined) {
      throw new AppError('NOT_FOUND', '备份不存在')
    }
    const project = this.findProject(row.project_id)
    if (project !== null) {
      this.removeBackupFileIfOwned(project.folder_path, row.path)
    }
    this.library.prepare<[string]>('DELETE FROM backups WHERE id = ?').run(backupId)
  }

  /**
   * Restores `project.db` from a backup. The copy is validated and migrated on
   * a temp file first, then atomically swapped in with stale WAL/SHM/journal
   * sidecars moved aside. The project stays active when it was active.
   */
  restoreBackup(backupId: string): ProjectSummary {
    const backupRow = this.library
      .prepare<[string], BackupDbRow>('SELECT * FROM backups WHERE id = ?')
      .get(backupId)
    if (backupRow === undefined) {
      throw new AppError('NOT_FOUND', '备份不存在')
    }
    const projectRow = this.findProject(backupRow.project_id)
    if (projectRow === null || projectRow.status === 'trash') {
      throw new AppError('NOT_FOUND', '项目不存在')
    }
    let backupIsFile = false
    try {
      backupIsFile = statSync(backupRow.path).isFile()
    } catch {
      backupIsFile = false
    }
    if (!backupIsFile) {
      throw new AppError('NOT_FOUND', '备份文件不存在')
    }

    const projectId = projectRow.id
    const folderPath = projectRow.folder_path
    const tempPath = join(folderPath, `.restore-${newId()}.db`)
    let tempExists = true
    const cleanupTemp = (): void => {
      for (const suffix of ['', '-wal', '-shm', '-journal']) {
        try {
          rmSync(`${tempPath}${suffix}`, { force: true, maxRetries: 5, retryDelay: 50 })
        } catch {
          // Best-effort temp cleanup.
        }
      }
    }

    try {
      try {
        cpSync(backupRow.path, tempPath)
      } catch (error) {
        throw new AppError('INTERNAL', RESTORE_FAILURE_MESSAGE, error)
      }
      if (!hasSqliteHeader(tempPath)) {
        throw new AppError('INVALID_INPUT', '备份数据库无效')
      }

      let database: SqliteDatabase | null = null
      try {
        database = openSqlite(tempPath)
        database.pragma('journal_mode = DELETE')
        applyProjectMigrations(database)
        const project = database
          .prepare<[], { id: string }>('SELECT id FROM project LIMIT 1')
          .get()
        if (project === undefined) {
          throw new AppError('INVALID_INPUT', '备份数据库无效')
        }
        if (project.id !== projectId) {
          throw new AppError('INVALID_INPUT', '备份与项目不匹配')
        }
      } catch (error) {
        if (error instanceof AppError) {
          throw error
        }
        if (isSqliteError(error)) {
          throw new AppError('INVALID_INPUT', '备份数据库无效', error)
        }
        throw new AppError('INTERNAL', RESTORE_FAILURE_MESSAGE, error)
      } finally {
        try {
          database?.close()
        } catch {
          // Preserve the original failure.
        }
      }

      // Snapshot the current database before overwriting it so the restore
      // itself can be undone from the backup list.
      let preRestoreBackupId: string | null = null
      try {
        const snapshotPath = backupProjectDatabase(folderPath, 'pre_restore', {
          library: this.library,
          projectId,
          now: this.now
        })
        const snapshotRow = this.library
          .prepare<[string, string], { id: string }>(
            'SELECT id FROM backups WHERE project_id = ? AND path = ? ORDER BY rowid DESC LIMIT 1'
          )
          .get(projectId, snapshotPath)
        preRestoreBackupId = snapshotRow?.id ?? null
      } catch (error) {
        throw new AppError('INTERNAL', PRE_RESTORE_FAILED_MESSAGE, error)
      }
      this.pruneBackups(projectId)

      const wasActive = this.active?.projectId === projectId
      if (wasActive) {
        this.closeActive(false)
      }
      let swapLockAcquired = false
      if (!wasActive) {
        acquireProjectLock(folderPath, process.pid, hostname())
        swapLockAcquired = true
      }
      try {
        const databasePath = join(folderPath, PROJECT_DB_FILE)
        const oldPath = join(folderPath, `.restore-old-${newId()}.db`)
        const suffixes = ['', '-wal', '-shm', '-journal'] as const
        const moved: string[] = []
        try {
          for (const suffix of suffixes) {
            const source = `${databasePath}${suffix}`
            if (existsSync(source)) {
              renameSync(source, `${oldPath}${suffix}`)
              moved.push(suffix)
            }
          }
          try {
            renameSync(tempPath, databasePath)
            tempExists = false
          } catch (error) {
            // Put the previous database back so a failed swap is harmless.
            for (const suffix of moved) {
              try {
                renameSync(`${oldPath}${suffix}`, `${databasePath}${suffix}`)
              } catch {
                // Preserve the original failure.
              }
            }
            throw new AppError('INTERNAL', RESTORE_FAILURE_MESSAGE, error)
          }
          for (const suffix of moved) {
            try {
              rmSync(`${oldPath}${suffix}`, { force: true, maxRetries: 5, retryDelay: 50 })
            } catch {
              // Best-effort old copy cleanup.
            }
          }
        } catch (error) {
          if (error instanceof AppError) {
            throw error
          }
          throw new AppError('INTERNAL', RESTORE_FAILURE_MESSAGE, error)
        }

        this.library
          .prepare<[number, string]>('UPDATE projects SET schema_version = ? WHERE id = ?')
          .run(LATEST_PROJECT_SCHEMA_VERSION, projectId)
        let summary = toSummary(projectRow)
        try {
          summary = this.syncProjectSummary(projectId)
        } catch {
          // The database swap succeeded. Opening the restored copy retries the cache.
        }
        this.recordRestoreAudit({
          projectId,
          backupId: backupRow.id,
          backupReason: backupRow.reason,
          backupFileName: basename(backupRow.path),
          backupCreatedAt: backupRow.created_at,
          preRestoreBackupId
        })
        if (wasActive) {
          return this.openProject(projectId, false)
        }
        return summary
      } finally {
        if (swapLockAcquired) {
          releaseProjectLock(folderPath)
        }
      }
    } finally {
      if (tempExists) {
        cleanupTemp()
      }
    }
  }

  /** Lists the 20 most recent successful restores for one project, newest first. */
  listRestoreAudit(projectId: string): RestoreAuditView[] {
    this.requireProject(projectId)
    return this.library
      .prepare<[string], RestoreAuditDbRow>(
        `SELECT * FROM restore_audit WHERE project_id = ?
         ORDER BY restored_at DESC, rowid DESC LIMIT 20`
      )
      .all(projectId)
      .map((row) => ({
        id: row.id,
        projectId: row.project_id,
        backupId: row.backup_id,
        backupReason: row.backup_reason,
        backupFileName: row.backup_file_name,
        backupCreatedAt: row.backup_created_at,
        preRestoreBackupId: row.pre_restore_backup_id,
        restoredAt: row.restored_at
      }))
  }

  private recordRestoreAudit(input: {
    projectId: string
    backupId: string
    backupReason: BackupReason
    backupFileName: string
    backupCreatedAt: string
    preRestoreBackupId: string | null
  }): void {
    this.library
      .prepare<
        [string, string, string, string, string, string, string | null, string]
      >(
        `INSERT INTO restore_audit (
           id, project_id, backup_id, backup_reason, backup_file_name,
           backup_created_at, pre_restore_backup_id, restored_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        newId(),
        input.projectId,
        input.backupId,
        input.backupReason,
        input.backupFileName,
        input.backupCreatedAt,
        input.preRestoreBackupId,
        this.now()
      )
  }

  private toBackupView(row: BackupDbRow): BackupView {
    let exists = false
    try {
      exists = statSync(row.path).isFile()
    } catch {
      exists = false
    }
    return {
      id: row.id,
      projectId: row.project_id,
      path: row.path,
      fileName: basename(row.path),
      reason: row.reason,
      schemaVersion: row.schema_version,
      sizeBytes: row.size_bytes,
      createdAt: row.created_at,
      exists,
      pinned: row.pinned === 1
    }
  }

  private removeBackupFileIfOwned(projectFolder: string, filePath: string): void {
    const backupsDir = join(projectFolder, 'backups')
    try {
      const resolvedFile = resolve(filePath)
      if (isSameOrInsideDirectory(resolvedFile, backupsDir)) {
        rmSync(resolvedFile, { force: true, maxRetries: 5, retryDelay: 50 })
      }
    } catch {
      // Best-effort file cleanup; the row is still removed by the caller.
    }
  }

  private markTrashed(projectId: string, destination: string, updatedAt: string): void {
    this.library
      .prepare<[string, string, string]>(
        "UPDATE projects SET status = 'trash', folder_path = ?, updated_at = ? WHERE id = ?"
      )
      .run(destination, updatedAt, projectId)
  }

  private findProject(projectId: string): LibraryProjectRow | null {
    const row = this.library
      .prepare<[string], LibraryProjectRow>('SELECT * FROM projects WHERE id = ?')
      .get(projectId)
    return row ?? null
  }

  private requireProject(projectId: string): LibraryProjectRow {
    const row = this.findProject(projectId)
    if (row === null || row.status === 'trash') {
      throw new AppError('NOT_FOUND', '项目不存在')
    }
    return row
  }

  private setLastError(projectId: string, message: string): void {
    this.library
      .prepare<[string, string, string]>(
        'UPDATE projects SET last_error = ?, updated_at = ? WHERE id = ?'
      )
      .run(message, this.now(), projectId)
  }
}
