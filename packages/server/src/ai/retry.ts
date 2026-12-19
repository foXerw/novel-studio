import { AppError } from '@novel-studio/core'
import type { AiProvider } from './types'

/** `library.db.app_settings` key holding the retry policy JSON. */
export const RETRY_POLICY_SETTING_KEY = 'ai.retryPolicy'
/** Upper bound for the configurable automatic retry count. */
export const MAX_AI_RETRIES = 5
export const RETRY_MAX_RETRIES_INVALID_MESSAGE = '重试次数必须是 0 到 5 之间的整数'
/** First backoff delay; subsequent waits double each attempt. */
export const DEFAULT_RETRY_BASE_DELAY_MS = 500

export interface RetryOptions {
  /** Injectable wait used by tests to avoid real timers. */
  sleep?: (ms: number) => Promise<void>
  baseDelayMs?: number
}

/** HTTP statuses surfaced by `mapGenerationError` as `AI 服务返回错误（HTTP N）`. */
const RETRYABLE_HTTP_STATUS = /（HTTP (429|5\d\d)）/

/**
 * Transient provider failures worth retrying: request timeouts, rate limiting
 * (HTTP 429), and server-side errors (HTTP 5xx). Auth failures, cancellation,
 * invalid output, budget blocks, and other errors are never retried.
 */
export function isRetryableAiError(error: unknown): boolean {
  if (!(error instanceof AppError)) {
    return false
  }
  if (error.code === 'AI_HTTP_TIMEOUT') {
    return true
  }
  return error.code === 'INTERNAL' && RETRYABLE_HTTP_STATUS.test(error.message)
}

function cancelledError(): AppError {
  return new AppError('AI_CANCELLED', 'AI 请求已取消')
}

function clampMaxRetries(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  const integer = Math.trunc(value)
  if (integer <= 0) {
    return 0
  }
  return Math.min(MAX_AI_RETRIES, integer)
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/** Waits `ms` unless `signal` aborts first, in which case it rejects with AI_CANCELLED. */
async function waitBeforeRetry(
  sleep: (ms: number) => Promise<void>,
  ms: number,
  signal: AbortSignal | undefined
): Promise<void> {
  if (signal === undefined) {
    await sleep(ms)
    return
  }
  if (signal.aborted) {
    throw cancelledError()
  }
  let onAbort: (() => void) | undefined
  const aborted = new Promise<'aborted'>((resolve) => {
    onAbort = () => {
      resolve('aborted')
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    const outcome = await Promise.race([sleep(ms).then(() => 'slept' as const), aborted])
    if (outcome === 'aborted' || signal.aborted) {
      throw cancelledError()
    }
  } finally {
    if (onAbort !== undefined) {
      signal.removeEventListener('abort', onAbort)
    }
  }
}

/**
 * Wraps a provider so transient failures are retried up to `getMaxRetries()`
 * times (read on every call, clamped to 0..5) with exponential backoff
 * (`baseDelayMs × 2^attempt`). Cancellation via `req.signal` is honored before
 * every attempt and during backoff; `testConnection` is never retried.
 */
export function retryAiProvider(
  provider: AiProvider,
  getMaxRetries: () => number,
  options: RetryOptions = {}
): AiProvider {
  const sleep = options.sleep ?? defaultSleep
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS
  return {
    recordsUsage: provider.recordsUsage,
    async generateObject(req) {
      const maxRetries = clampMaxRetries(getMaxRetries())
      let attempt = 0
      for (;;) {
        if (req.signal?.aborted) {
          throw cancelledError()
        }
        try {
          return await provider.generateObject(attempt ? { ...req, retry: attempt } : req)
        } catch (error) {
          if (attempt >= maxRetries || !isRetryableAiError(error)) {
            throw error
          }
          if (req.signal?.aborted) {
            throw cancelledError()
          }
          await waitBeforeRetry(sleep, baseDelayMs * 2 ** attempt, req.signal)
          attempt += 1
        }
      }
    },
    testConnection: () => provider.testConnection()
  }
}
