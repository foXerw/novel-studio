import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { AppError, newId, nowIso } from '@novel-studio/core'
import { BACKUP_REASONS, type BackupReason } from '../db/librarySchema'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { PROJECT_DB_FILE } from './workspace'

export interface BackupOptions {
  /** Library DB used to record the `backups` row. Omit for a file-only backup. */
  library?: SqliteDatabase
  /** Project id for the `backups` row; required together with `library`. */
  projectId?: string
  /** Injectable clock for the file name and row timestamp. */
  now?: () => string
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Creates a timestamped, consistent copy of `project.db` under `backups/`.
 *
 * Uses SQLite's `VACUUM INTO`, which is WAL-safe and reads a consistent snapshot
 * without ever writing to (or touching) the source database. When `library` and
 * `projectId` are supplied, a matching `backups` row is recorded. Any failure
 * removes the partial copy and leaves the project untouched.
 */
export function backupProjectDatabase(
  projectDir: string,
  reason: BackupReason,
  options: BackupOptions = {}
): string {
  if (!BACKUP_REASONS.includes(reason)) {
    throw new AppError('INVALID_INPUT', '未知的备份原因')
  }

  const sourcePath = join(projectDir, PROJECT_DB_FILE)
  if (!existsSync(sourcePath)) {
    throw new AppError('NOT_FOUND', '项目数据库不存在，无法备份')
  }

  const backupsDir = join(projectDir, 'backups')
  mkdirSync(backupsDir, { recursive: true })

  const createdAt = options.now?.() ?? nowIso()
  const stamp = createdAt.replace(/[:.]/g, '-')
  let destination = join(backupsDir, `${reason}-${stamp}.db`)
  let attempt = 1
  while (existsSync(destination)) {
    destination = join(backupsDir, `${reason}-${stamp}-${attempt}.db`)
    attempt += 1
  }

  let database: SqliteDatabase | null = null
  let schemaVersion = 1
  try {
    database = openSqlite(sourcePath)
    const escapedDestination = destination.replace(/'/g, "''")
    database.exec(`VACUUM INTO '${escapedDestination}'`)

    const row = database
      .prepare<[], { version: number | null }>(
        'SELECT MAX(version) AS version FROM schema_migrations'
      )
      .get()
    schemaVersion = row?.version ?? 1
  } catch (error) {
    rmSync(destination, { force: true })
    throw new AppError('INTERNAL', `备份项目数据库失败：${errorMessage(error)}`, error)
  } finally {
    database?.close()
  }

  const sizeBytes = statSync(destination).size

  if (options.library !== undefined && options.projectId !== undefined) {
    try {
      options.library
        .prepare<[string, string, string, string, number, number, string]>(
          `INSERT INTO backups (id, project_id, path, reason, schema_version, size_bytes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(newId(), options.projectId, destination, reason, schemaVersion, sizeBytes, createdAt)
    } catch (error) {
      rmSync(destination, { force: true })
      throw error
    }
  }

  return destination
}
