import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { AppError } from '@novel-studio/core'

/** Single-writer lock file stored inside a project folder. */
export const PROJECT_LOCK_FILE = 'project.lock'

/** A lock older than this is considered stale even if its PID looks alive. */
export const PROJECT_LOCK_STALE_MS = 24 * 60 * 60 * 1000

export interface ProjectLockInfo {
  pid: number
  host: string
  startedAt: string
}

function lockPath(projectDir: string): string {
  return join(projectDir, PROJECT_LOCK_FILE)
}

function parseLock(raw: string): ProjectLockInfo | null {
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) {
      return null
    }
    const record = value as Record<string, unknown>
    if (
      typeof record.pid !== 'number' ||
      !Number.isInteger(record.pid) ||
      record.pid <= 0 ||
      typeof record.host !== 'string' ||
      typeof record.startedAt !== 'string'
    ) {
      return null
    }
    return { pid: record.pid, host: record.host, startedAt: record.startedAt }
  } catch {
    return null
  }
}

/** Returns the parsed lock, or `null` when it is absent or unreadable. */
export function readProjectLock(projectDir: string): ProjectLockInfo | null {
  const path = lockPath(projectDir)
  if (!existsSync(path)) {
    return null
  }
  try {
    return parseLock(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // Only "no such process" means the owner is gone; EPERM means it exists.
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

function isStale(lock: ProjectLockInfo, nowMs: number): boolean {
  const startedAt = Date.parse(lock.startedAt)
  if (!Number.isFinite(startedAt) || nowMs - startedAt >= PROJECT_LOCK_STALE_MS) {
    return true
  }

  // A foreign host's PID cannot be probed reliably; rely on the timestamp there.
  if (lock.host === hostname()) {
    return !isProcessAlive(lock.pid)
  }
  return false
}

/**
 * Acquires the single-writer lock for a project folder. A missing/dead PID or a
 * lock older than 24h is taken over; a live lock throws `PROJECT_LOCKED`.
 */
export function acquireProjectLock(projectDir: string, pid: number, host: string): void {
  mkdirSync(projectDir, { recursive: true })
  const path = lockPath(projectDir)

  if (existsSync(path)) {
    const existing = readProjectLock(projectDir)
    // An unreadable lock is treated as stale: it cannot protect a writer.
    if (existing !== null && !isStale(existing, Date.now())) {
      throw new AppError('PROJECT_LOCKED', '该项目正在另一个窗口中打开')
    }
  }

  const lock: ProjectLockInfo = { pid, host, startedAt: new Date().toISOString() }
  writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`, 'utf8')
}

/**
 * Releases the lock only when it belongs to `pid`/`host` (defaults to this
 * process and host). Another process's lock is left untouched.
 */
export function releaseProjectLock(
  projectDir: string,
  pid: number = process.pid,
  host: string = hostname()
): void {
  const path = lockPath(projectDir)
  if (!existsSync(path)) {
    return
  }

  const lock = readProjectLock(projectDir)
  if (lock !== null && (lock.pid !== pid || lock.host !== host)) {
    return
  }
  rmSync(path, { force: true })
}
