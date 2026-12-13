import {
  AppError,
  BlueprintDraftSchema,
  BlueprintIntakeSchema,
  type BlueprintDirection,
  type BlueprintDraft,
  type BlueprintIntake
} from '@novel-studio/core'
import { ZodError, type ZodType } from 'zod'
import {
  BLUEPRINT_SYSTEM,
  INTAKE_SYSTEM,
  buildBlueprintPrompt,
  buildIntakePrompt,
  buildRepairPrompt
} from '../ai/prompts'
import type { AiGenerationResult, AiGenerationUsage, AiProvider } from '../ai/types'

export interface BlueprintIntakeInput {
  seed: string
  provider: AiProvider
  model: string
  signal?: AbortSignal
  /** Called once with token usage after a successful generation, including a successful repair retry. */
  onUsage?: (usage: AiGenerationUsage) => void
}

export interface BlueprintGenerateInput {
  intake: BlueprintIntake
  direction: BlueprintDirection
  provider: AiProvider
  model: string
  signal?: AbortSignal
  /** Called once with token usage after a successful generation, including a successful repair retry. */
  onUsage?: (usage: AiGenerationUsage) => void
}

interface GenerationConfig<T> {
  provider: AiProvider
  model: string
  schema: ZodType<T>
  system: string
  prompt: string
  /** Chinese noun used in validation failure messages. */
  label: string
  signal?: AbortSignal
  onUsage?: (usage: AiGenerationUsage) => void
}

type AttemptResult<T> =
  { ok: true; value: T; usage: AiGenerationUsage } | { ok: false; validationMessage: string }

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

function isAbortLike(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted === true) {
    return true
  }
  return error instanceof Error && error.name === 'AbortError'
}

/**
 * AI-backed blueprint generation: seed -> `BlueprintIntake`, then
 * intake + direction -> `BlueprintDraft`.
 *
 * Providers return raw structured objects (or claim they do), so every result
 * is re-validated here before being returned. Invalid output is retried once
 * with a repair prompt; cancellation, auth, and timeout failures propagate
 * unchanged. Nothing is persisted (Task 8 owns persistence).
 */
export class BlueprintService {
  async intake(input: BlueprintIntakeInput): Promise<BlueprintIntake> {
    if (input.seed.trim().length === 0) {
      throw new AppError('INVALID_INPUT', '请输入故事种子')
    }

    return this.run({
      provider: input.provider,
      model: input.model,
      schema: BlueprintIntakeSchema,
      system: INTAKE_SYSTEM,
      prompt: buildIntakePrompt(input.seed),
      label: '故事种子大纲',
      signal: input.signal,
      onUsage: input.onUsage
    })
  }

  async generate(input: BlueprintGenerateInput): Promise<BlueprintDraft> {
    return this.run({
      provider: input.provider,
      model: input.model,
      schema: BlueprintDraftSchema,
      system: BLUEPRINT_SYSTEM,
      prompt: buildBlueprintPrompt(input.intake, input.direction),
      label: '故事蓝图',
      signal: input.signal,
      onUsage: input.onUsage
    })
  }

  private async run<T>(config: GenerationConfig<T>): Promise<T> {
    const first = await this.attempt(config, config.prompt)
    if (first.ok) {
      config.onUsage?.(first.usage)
      return first.value
    }

    const second = await this.attempt(
      config,
      buildRepairPrompt(config.prompt, first.validationMessage)
    )
    if (second.ok) {
      config.onUsage?.(second.usage)
      return second.value
    }

    throw new AppError(
      'AI_INVALID_OUTPUT',
      `AI 生成的${config.label}不符合结构要求：${second.validationMessage}`
    )
  }

  private async attempt<T>(config: GenerationConfig<T>, prompt: string): Promise<AttemptResult<T>> {
    if (config.signal?.aborted) {
      throw new AppError('AI_CANCELLED', 'AI 请求已取消')
    }

    let result: AiGenerationResult<T>
    try {
      result = await config.provider.generateObject({
        schema: config.schema,
        system: config.system,
        prompt,
        model: config.model,
        signal: config.signal
      })
    } catch (error) {
      if (isAbortLike(error, config.signal)) {
        throw new AppError('AI_CANCELLED', 'AI 请求已取消')
      }
      const validationMessage = validationMessageOf(error)
      if (validationMessage !== null) {
        return { ok: false, validationMessage }
      }
      if (error instanceof AppError) {
        throw error
      }
      throw new AppError('INTERNAL', `AI 调用失败：${errorMessage(error)}`)
    }

    const parsed = config.schema.safeParse(result.object)
    if (!parsed.success) {
      return { ok: false, validationMessage: formatValidationIssues(parsed.error) }
    }

    return { ok: true, value: parsed.data, usage: result.usage }
  }
}
