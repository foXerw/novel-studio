export const APP_ERROR_CODES = [
  'INVALID_INPUT',
  'NOT_FOUND',
  'PROJECT_LOCKED',
  'JOB_RUNNING',
  'NO_ACTIVE_PROJECT',
  'AI_NOT_CONFIGURED',
  'AI_INVALID_OUTPUT',
  'AI_HTTP_401',
  'AI_HTTP_TIMEOUT',
  'AI_CANCELLED',
  'BUDGET_EXCEEDED',
  'BLUEPRINT_NOT_READY',
  'SECURE_STORAGE_UNAVAILABLE',
  'SCHEMA_TOO_NEW',
  'INTERNAL'
] as const

export type AppErrorCode = (typeof APP_ERROR_CODES)[number]

/**
 * Typed application error. Services throw `AppError`; the IPC layer maps it to
 * `{ code, message }` inside `IpcResult`.
 */
export class AppError extends Error {
  readonly code: AppErrorCode
  readonly details?: unknown

  constructor(code: AppErrorCode, message: string = code, details?: unknown) {
    super(message)
    this.name = 'AppError'
    this.code = code
    this.details = details
  }
}
