import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type ProjectCreateInput,
  type ProjectStatus,
  type ProjectSummary
} from '@novel-studio/core'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { acquireProjectLock, releaseProjectLock } from './lock'
import {
  PROJECT_DB_FILE,
  PROJECT_SUBDIRECTORIES,
  TRASH_DIR_NAME,
  makeProjectFolderName,
  readProjectManifest,
  writeProjectManifest
} from './workspace'

/** M1 project schema version recorded in both `project.json` and `library.db`. */
const PROJECT_SCHEMA_VERSION = 1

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
  chapter_count: number
  last_opened_at: string | null
  created_at: string
  updated_at: string
  schema_version: number
  pinned: number
  sort_order: number
  last_error: string | null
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
    lastOpenedAt: row.last_opened_at,
    createdAt: row.created_at,
    pinned: row.pinned === 1
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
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
    return this.library
      .prepare<[], LibraryProjectRow>(
        "SELECT * FROM projects WHERE status <> 'trash' ORDER BY created_at DESC, rowid DESC"
      )
      .all()
      .map(toSummary)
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
             word_count, chapter_count, last_opened_at, created_at, updated_at,
             schema_version, pinned, sort_order, last_error
           ) VALUES (?, ?, ?, ?, ?, 'active', NULL, NULL, 0, 0, NULL, ?, ?, 1, 0, 0, NULL)`
        )
        .run(id, input.title, folderPath, manifestHash, genre, createdAt, createdAt)

      return {
        id,
        name: input.title,
        genre,
        status: 'active',
        folderPath,
        wordCount: 0,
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
   * Opens a project: closes any active project, applies project migrations,
   * takes the single-writer lock, and stamps `last_opened_at`.
   */
  open(projectId: string): ProjectSummary {
    if (this.active?.projectId === projectId) {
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

    const database = openSqlite(databasePath)
    try {
      applyProjectMigrations(database)
    } catch (error) {
      database.close()
      this.setLastError(projectId, errorMessage(error))
      throw error
    }

    try {
      acquireProjectLock(row.folder_path, process.pid, hostname())
    } catch (error) {
      database.close()
      throw error
    }

    const openedAt = this.now()
    this.library
      .prepare<[string, string]>(
        'UPDATE projects SET last_opened_at = ?, last_error = NULL WHERE id = ?'
      )
      .run(openedAt, projectId)

    const summary: ProjectSummary = { ...toSummary(row), lastOpenedAt: openedAt }
    this.active = { projectId, folderPath: row.folder_path, db: database, summary }
    return summary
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
    const active = this.active
    if (active === null) {
      return
    }
    this.active = null

    try {
      active.db.close()
    } finally {
      releaseProjectLock(active.folderPath)
    }
  }

  /**
   * Closes the project if active, moves its folder to `<workspace>/.trash/<id>`,
   * and marks the library row `trash`. The row is kept for recovery.
   */
  delete(projectId: string): void {
    const row = this.findProject(projectId)
    if (row === null) {
      throw new AppError('NOT_FOUND', '项目不存在')
    }

    if (this.active?.projectId === projectId) {
      this.close()
    }

    if (existsSync(row.folder_path)) {
      const trashDir = join(this.workspaceDir, TRASH_DIR_NAME)
      mkdirSync(trashDir, { recursive: true })
      const destination = join(trashDir, projectId)
      rmSync(destination, { recursive: true, force: true })
      renameSync(row.folder_path, destination)
    }

    this.library
      .prepare<[string, string]>(
        "UPDATE projects SET status = 'trash', updated_at = ? WHERE id = ?"
      )
      .run(this.now(), projectId)
  }

  /** Renames the project in the library and manifest; the folder stays put. */
  rename(projectId: string, name: string): ProjectSummary {
    const title = name.trim()
    if (title.length === 0) {
      throw new AppError('INVALID_INPUT', '项目名称不能为空')
    }

    const row = this.requireProject(projectId)
    const manifest = readProjectManifest(row.folder_path)
    writeProjectManifest(row.folder_path, { ...manifest, title })

    this.library
      .prepare<[string, string, string]>(
        'UPDATE projects SET name = ?, updated_at = ? WHERE id = ?'
      )
      .run(title, this.now(), projectId)

    const summary: ProjectSummary = { ...toSummary(row), name: title }
    if (this.active?.projectId === projectId) {
      this.active.summary = summary
    }
    return summary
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
