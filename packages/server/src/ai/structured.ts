import { AppError } from '@novel-studio/core'
import { ZodError, type ZodType } from 'zod'
import { buildRepairPrompt } from './prompts'
import type { AiGenerationResult, AiGenerationUsage, AiProvider } from './types'

/**
 * One structured-generation request. Providers return raw objects (or claim
 * they do), so the runner re-validates every result against `schema` before
 * returning it.
 */
export interface StructuredGenerationInput<T> {
  provider: AiProvider
  model: string
  schema: ZodType<T>
  system: string
  prompt: string
  /** Chinese noun used in validation failure messages. */
  label: string
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
  /**
   * Called with token usage for every provider call that reports usage:
   * successful calls and provider-raised validation failures. Calls that fail
   * without usage (transport/auth/cancel) are not reported. Callback errors are
   * ignored.
   */
  onUsage?: (usage: AiGenerationUsage) => void
}

/**
 * A provider call's outcome. `usage` is present whenever the provider reported
 * usage (a valid result or a typed invalid-output failure); calls that fail
 * without usage (transport/auth/cancel) carry none.
 */
type AttemptResult<T> =
  | { ok: true; value: T; usage: AiGenerationUsage }
  | { ok: false; validationMessage: string; usage?: AiGenerationUsage }

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Renders Zod issues as a compact, readable one-line summary (no stack). */
function formatValidationIssues(error: ZodError): string {
  const issues = error.issues.slice(0, 5).map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : '根对象'
    return `${path}: ${issue.message}`
  })
  if (error.issues.length > issues.length) {
    issues.push(`另有 ${error.issues.length - issues.length} 处问题`)
  }
  return issues.join('；')
}

/**
 * Recognizes failures caused by invalid model output (our own Zod check, a
 * provider-raised `AI_INVALID_OUTPUT`, or a leaked raw `ZodError`), all of
 * which are retried once with a repair prompt.
 */
function validationMessageOf(error: unknown): string | null {
  if (error instanceof ZodError) {
    return formatValidationIssues(error)
  }
  if (error instanceof AppError && error.code === 'AI_INVALID_OUTPUT') {
    return error.message.length > 0 ? error.message : '返回内容不符合结构要求'
  }
  return null
}

/**
 * Usage carried by a provider-raised validation failure (attached to
 * `AppError.details.usage`), when present.
 */
function validationUsageOf(error: unknown): AiGenerationUsage | undefined {
  if (!(error instanceof AppError) || error.code !== 'AI_INVALID_OUTPUT') {
    return undefined
  }
  const details = error.details
  if (typeof details !== 'object' || details === null) {
    return undefined
  }
  const usage = (details as { usage?: unknown }).usage
  if (typeof usage !== 'object' || usage === null) {
    return undefined
  }
  const record = usage as Record<string, unknown>
  if (typeof record.inputTokens !== 'number' || typeof record.outputTokens !== 'number') {
    return undefined
  }
  return {
    inputTokens: record.inputTokens,
    outputTokens: record.outputTokens,
    ...(typeof record.cachedTokens === 'number' ? { cachedTokens: record.cachedTokens } : {})
  }
}

function isAbortLike(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted === true) {
    return true
  }
  return error instanceof Error && error.name === 'AbortError'
}

/**
 * Reports one completed provider call's usage. Telemetry must never fail a
 * generation, so callback errors are swallowed.
 */
function reportUsage(
  usage: AiGenerationUsage | undefined,
  onUsage: ((usage: AiGenerationUsage) => void) | undefined
): void {
  if (usage === undefined || onUsage === undefined) {
    return
  }
  try {
    onUsage(usage)
  } catch {
    // Ignore telemetry/accounting failures; the AI result is still valid.
  }
}

async function attempt<T>(
  input: StructuredGenerationInput<T>,
  prompt: string
): Promise<AttemptResult<T>> {
  if (input.signal?.aborted) {
    throw new AppError('AI_CANCELLED', 'AI 请求已取消')
  }

  let result: AiGenerationResult<T>
  try {
    result = await input.provider.generateObject({
      ...(prompt !== input.prompt ? { repair: true } : {}),
      schema: input.schema,
      system: input.system,
      prompt,
      model: input.model,
      ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
      ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
      signal: input.signal
    })
  } catch (error) {
    if (isAbortLike(error, input.signal)) {
      throw new AppError('AI_CANCELLED', 'AI 请求已取消')
    }
    const validationMessage = validationMessageOf(error)
    if (validationMessage !== null) {
      return { ok: false, validationMessage, usage: validationUsageOf(error) }
    }
    if (error instanceof AppError) {
      throw error
    }
    throw new AppError('INTERNAL', `AI 调用失败：${errorMessage(error)}`)
  }

  const parsed = input.schema.safeParse(result.object)
  if (!parsed.success) {
    return {
      ok: false,
      validationMessage: formatValidationIssues(parsed.error),
      usage: result.usage
    }
  }

  return { ok: true, value: parsed.data, usage: result.usage }
}

/**
 * Runs one structured generation: a provider call, Zod re-validation of its
 * object, and a single repair retry when validation fails.
 *
 * Cancellation, auth, and timeout failures propagate unchanged. `onUsage`
 * receives usage for each provider call that reports it (successful calls and
 * provider-raised validation failures), so callers can account for every
 * consumed call. Telemetry failures never fail the generation.
 */
export async function generateStructured<T>(input: StructuredGenerationInput<T>): Promise<T> {
  const first = await attempt(input, input.prompt)
  reportUsage(first.usage, input.onUsage)
  if (first.ok) {
    return first.value
  }

  const second = await attempt(input, buildRepairPrompt(input.prompt, first.validationMessage))
  reportUsage(second.usage, input.onUsage)
  if (second.ok) {
    return second.value
  }

  throw new AppError(
    'AI_INVALID_OUTPUT',
    `AI 生成的${input.label}不符合结构要求：${second.validationMessage}`
  )
}
