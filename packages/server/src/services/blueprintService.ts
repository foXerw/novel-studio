import {
  AppError,
  BlueprintDraftSchema,
  BlueprintIntakeSchema,
  type BlueprintDirection,
  type BlueprintDraft,
  type BlueprintIntake
} from '@novel-studio/core'
import { generateStructured } from '../ai/structured'
import {
  BLUEPRINT_SYSTEM,
  INTAKE_SYSTEM,
  buildBlueprintPrompt,
  buildIntakePrompt
} from '../ai/prompts'
import type { AiGenerationUsage, AiProvider } from '../ai/types'

export interface BlueprintIntakeInput {
  seed: string
  provider: AiProvider
  model: string
  signal?: AbortSignal
  /**
   * Called with token usage for every provider call that reports usage:
   * successful calls and provider-raised validation failures. Calls that fail
   * without usage (transport/auth/cancel) are not reported. Callback errors are
   * ignored.
   */
  onUsage?: (usage: AiGenerationUsage) => void
}

export interface BlueprintGenerateInput {
  seed?: string
  intake: BlueprintIntake
  direction: BlueprintDirection
  provider: AiProvider
  model: string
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
 * AI-backed blueprint generation: seed -> `BlueprintIntake`, then
 * intake + direction -> `BlueprintDraft`.
 *
 * Results are re-validated and invalid output is retried once with a repair
 * prompt by the shared structured-generation runner; cancellation, auth, and
 * timeout failures propagate unchanged. `onUsage` receives usage for each
 * provider call that reports it (successful calls and provider-raised
 * validation failures), so callers can account for every consumed call.
 * Nothing is persisted (Task 8 owns persistence).
 */
export class BlueprintService {
  async intake(input: BlueprintIntakeInput): Promise<BlueprintIntake> {
    if (input.seed.trim().length === 0) {
      throw new AppError('INVALID_INPUT', '请输入故事种子')
    }

    return generateStructured({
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
    return generateStructured({
      provider: input.provider,
      model: input.model,
      schema: BlueprintDraftSchema,
      system: BLUEPRINT_SYSTEM,
      prompt: buildBlueprintPrompt(input.intake, input.direction, input.seed),
      label: '故事蓝图',
      signal: input.signal,
      onUsage: input.onUsage
    })
  }
}
