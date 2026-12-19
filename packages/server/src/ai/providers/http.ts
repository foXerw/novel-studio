import { AppError } from '@novel-studio/core'
import { APICallError, JSONParseError, NoObjectGeneratedError, TypeValidationError } from 'ai'
import type { AiGenerationUsage } from '../types'

const MODELS_TIMEOUT_MS = 10_000

/** Usage fields exposed by different AI SDK/provider versions. */
export interface ProviderUsageLike {
  inputTokens?: number | null
  outputTokens?: number | null
  promptTokens?: number | null
  completionTokens?: number | null
  cachedInputTokens?: number | null
  cachedTokens?: number | null
}

export function stripTrailingSlashes(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

/**
 * Base URL handed to the AI SDK. The SDK appends endpoint paths directly, so a
 * base without a version segment (e.g. `https://api.anthropic.com`) gets `/v1`.
 * Bases already ending in `/v1`, `/v4`, `/v1beta`, ... are left untouched.
 */
export function versionedBaseUrl(baseUrl: string): string {
  const base = stripTrailingSlashes(baseUrl)
  return /\/v\d+[a-z0-9]*$/i.test(base) ? base : `${base}/v1`
}

/**
 * Models endpoint used by `testConnection`:
 * `<base>/models` when the configured base already ends with `/v1`,
 * otherwise `<base>/v1/models`.
 */
export function modelsUrl(baseUrl: string): string {
  const base = stripTrailingSlashes(baseUrl)
  return base.endsWith('/v1') ? `${base}/models` : `${base}/v1/models`
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorName(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('name' in error)) {
    return null
  }
  const name: unknown = (error as { name?: unknown }).name
  return typeof name === 'string' ? name : null
}

export function isAbortError(error: unknown): boolean {
  return errorName(error) === 'AbortError'
}

// Limit diagnostics to schema paths. SDK errors can contain full manuscript data.
export function blueprintStructureError(error: unknown): string | null {
  let current = error
  for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth++) {
    if ('issues' in current && Array.isArray(current.issues)) {
      for (const issue of current.issues) {
        const path: unknown = issue?.path
        if (!Array.isArray(path) || path[0] !== 'plan' ||
          typeof path[1] !== 'number' || path.at(-1) !== 'children') continue
        if (path.slice(1).every((part) => part === 'children' || typeof part === 'number')) {
          return '蓝图第 ' + (path[1] + 1) + ' 项的章节列表缺失或无效（' + path.join('.') + '）'
        }
      }
    }
    current = 'cause' in current ? current.cause : undefined
  }
  return null
}

export function isTimeoutError(error: unknown): boolean {
  // Node fetch and the AI SDK wrap undici timeouts in TypeError/APICallError.
  let current: unknown = error
  for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth++) {
    if (errorName(current) === 'TimeoutError') return true
    if ('code' in current && (
      current.code === 'UND_ERR_HEADERS_TIMEOUT' ||
      current.code === 'UND_ERR_BODY_TIMEOUT' ||
      current.code === 'UND_ERR_CONNECT_TIMEOUT'
    )) return true
    current = 'cause' in current ? current.cause : null
  }
  return false
}

/** Maps SDK token usage from either v5 (`inputTokens`) or v4 (`promptTokens`) names. */
export function mapUsage(usage: ProviderUsageLike | undefined): AiGenerationUsage {
  const inputTokens = usage?.inputTokens ?? usage?.promptTokens ?? 0
  const outputTokens = usage?.outputTokens ?? usage?.completionTokens ?? 0
  const cachedTokens = usage?.cachedInputTokens ?? usage?.cachedTokens
  return {
    ...((usage?.inputTokens ?? usage?.promptTokens) == null ||
      (usage?.outputTokens ?? usage?.completionTokens) == null ? { missing: true } : {}),
    inputTokens,
    outputTokens,
    ...(typeof cachedTokens === 'number' && cachedTokens > 0 ? { cachedTokens } : {})
  }
}

function isGenerationUsage(value: unknown): value is AiGenerationUsage {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const record = value as Record<string, unknown>
  return (
    typeof record.inputTokens === 'number' &&
    typeof record.outputTokens === 'number' &&
    (record.cachedTokens === undefined || typeof record.cachedTokens === 'number')
  )
}

/**
 * Reads token usage attached to a failed provider call. The AI SDK's
 * `NoObjectGeneratedError` carries the usage of the invalid response, and our
 * own `AI_INVALID_OUTPUT` errors may carry `details.usage` from a fallback.
 */
export function usageFromError(error: unknown): AiGenerationUsage | undefined {
  if (NoObjectGeneratedError.isInstance(error)) {
    return error.usage === undefined ? undefined : mapUsage(error.usage)
  }
  if (error instanceof AppError && error.code === 'AI_INVALID_OUTPUT') {
    const details = error.details
    if (typeof details !== 'object' || details === null) {
      return undefined
    }
    const usage = (details as { usage?: unknown }).usage
    return isGenerationUsage(usage) ? usage : undefined
  }
  return undefined
}

/** Sums two optional usage records; `undefined` means "no usage reported". */
export function mergeUsage(
  first: AiGenerationUsage | undefined,
  second: AiGenerationUsage | undefined
): AiGenerationUsage | undefined {
  if (first === undefined) {
    return second
  }
  if (second === undefined) {
    return first
  }

  const cachedTokens =
    first.cachedTokens === undefined && second.cachedTokens === undefined
      ? undefined
      : (first.cachedTokens ?? 0) + (second.cachedTokens ?? 0)
  return {
    inputTokens: first.inputTokens + second.inputTokens,
    outputTokens: first.outputTokens + second.outputTokens,
    ...(cachedTokens === undefined ? {} : { cachedTokens })
  }
}

/** Returns `error` with `usage` attached to its `details`, preserving code/message. */
export function withUsage(
  error: AppError,
  usage: AiGenerationUsage | undefined
): AppError {
  if (usage === undefined) {
    return error
  }
  const details =
    typeof error.details === 'object' && error.details !== null ? error.details : {}
  return new AppError(error.code, error.message, { ...details, usage })
}

/**
 * Error thrown while generating through the AI SDK. Auth failures and
 * cancellation/timeouts become typed codes; everything else is readable INTERNAL.
 */
export function mapGenerationError(error: unknown, signal?: AbortSignal): AppError {
  if (signal?.aborted || isAbortError(error)) {
    return new AppError('AI_CANCELLED', 'AI 请求已取消')
  }
  if (isTimeoutError(error)) {
    return new AppError('AI_HTTP_TIMEOUT', 'AI 请求超时，请稍后重试')
  }
  if (APICallError.isInstance(error)) {
    if (error.statusCode === 401) {
      return new AppError('AI_HTTP_401', '认证失败（HTTP 401），请检查 API Key')
    }
    const detail = error.responseBody?.trim() || error.message
    return new AppError(
      'INTERNAL',
      `AI 服务返回错误（HTTP ${error.statusCode ?? '未知'}）：${detail.slice(0, 300)}`
    )
  }
  if (NoObjectGeneratedError.isInstance(error)) {
    const usage = error.usage === undefined ? undefined : mapUsage(error.usage)
    return new AppError(
      'AI_INVALID_OUTPUT',
      blueprintStructureError(error) ?? 'AI 返回内容不是有效的 JSON 或不符合结构要求',
      usage === undefined ? undefined : { usage }
    )
  }
  if (TypeValidationError.isInstance(error) || JSONParseError.isInstance(error)) {
    return new AppError('AI_INVALID_OUTPUT', blueprintStructureError(error) ?? 'AI 返回内容不是有效的 JSON 或不符合结构要求')
  }
  return new AppError('INTERNAL', `AI 调用失败：${errorMessage(error)}`)
}

/**
 * Whether structured generation failed for a reason a plain-text JSON prompt
 * might recover from (unsupported response format or unparseable output).
 * Auth, cancellation, timeout, rate-limit, and server failures are not retried.
 */
export function shouldFallbackToTextGeneration(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted || isAbortError(error) || isTimeoutError(error)) {
    return false
  }
  if (APICallError.isInstance(error)) {
    return error.statusCode === 400 || error.statusCode === 404 || error.statusCode === 422
  }
  return !(error instanceof AppError)
}

/**
 * Extracts a JSON object from model text: strips Markdown fences and takes the
 * first `{` through the last `}`. Parse failures throw `AI_INVALID_OUTPUT`.
 */
export function extractJson(text: string): unknown {
  const withoutFences = text.replace(/```(?:json)?/gi, '').trim()
  const start = withoutFences.indexOf('{')
  const end = withoutFences.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) {
    throw new AppError('AI_INVALID_OUTPUT', 'AI 返回内容中未找到 JSON 对象')
  }
  try {
    return JSON.parse(withoutFences.slice(start, end + 1))
  } catch {
    throw new AppError('AI_INVALID_OUTPUT', 'AI 返回内容不是有效的 JSON')
  }
}

/**
 * `GET <models endpoint>` with a 10s timeout. Used by `testConnection` for every
 * provider; callers pass the protocol-specific auth headers.
 */
export async function checkModelsEndpoint(
  url: string,
  headers: Record<string, string>
): Promise<void> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(MODELS_TIMEOUT_MS)
    })
  } catch (error) {
    if (isTimeoutError(error) || isAbortError(error)) {
      throw new AppError('AI_HTTP_TIMEOUT', '连接超时（10 秒），请检查网络或 Base URL')
    }
    throw new AppError('INTERNAL', `连接失败：${errorMessage(error)}`)
  }

  if (response.status === 401) {
    throw new AppError('AI_HTTP_401', '认证失败（HTTP 401），请检查 API Key')
  }
  if (!response.ok) {
    throw new AppError('INTERNAL', `连接失败（HTTP ${response.status}）`)
  }
}
