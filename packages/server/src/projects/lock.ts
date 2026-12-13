import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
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

const ACQUIRE_ATTEMPTS = 3

/**
 * Grace period for an unreadable lock file. A writer that just created the file
 * with `wx` may not have written its JSON yet; such a file must not be mistaken
 * for stale until enough time has passed for a crashed writer to be ruled out.
 */
const UNREADABLE_LOCK_GRACE_MS = 5_000

function isBeingWritten(path: string): boolean {
  try {
    return Date.now() - statSync(path).mtimeMs < UNREADABLE_LOCK_GRACE_MS
  } catch (error) {
    // ENOENT means another process cleaned it up; retry the exclusive create.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false
    }
    // Unknown stat failure: conservatively treat the lock as active.
    return true
  }
}

/**
 * Acquires the single-writer lock for a project folder. A missing/dead PID or a
 * lock older than 24h is taken over; a live lock throws `PROJECT_LOCKED`.
 *
 * Creation uses the exclusive `wx` flag so two instances racing for a free
 * project cannot both win. If the file already exists, a stale/corrupt lock is
 * removed and the exclusive create is retried; a live lock is never overwritten.
 */
export function acquireProjectLock(projectDir: string, pid: number, host: string): void {
  mkdirSync(projectDir, { recursive: true })
  const path = lockPath(projectDir)
  const lock: ProjectLockInfo = { pid, host, startedAt: new Date().toISOString() }
  const payload = `${JSON.stringify(lock, null, 2)}\n`

  for (let attempt = 0; attempt < ACQUIRE_ATTEMPTS; attempt += 1) {
    try {
      writeFileSync(path, payload, { flag: 'wx' })
      return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error
      }
    }

    const existing = readProjectLock(projectDir)
    if (existing !== null) {
      if (!isStale(existing, Date.now())) {
        throw new AppError('PROJECT_LOCKED', '该项目正在另一个窗口中打开')
      }
    } else if (isBeingWritten(path)) {
      // Another writer created the file with `wx` but has not finished writing
      // its JSON. A fresh partial lock must never be treated as stale.
      throw new AppError('PROJECT_LOCKED', '该项目正在另一个窗口中打开')
    }

    // Stale or old/corrupt: remove it and retry the exclusive create. A
    // competing process will either create first (we then observe its live
    // lock) or lose the race and observe ours.
    rmSync(path, { force: true })
  }

  throw new AppError('PROJECT_LOCKED', '项目锁竞争激烈，请稍后重试')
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
