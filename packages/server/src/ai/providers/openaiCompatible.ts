import { createOpenAI } from '@ai-sdk/openai'
import { AppError } from '@novel-studio/core'
import { generateObject, generateText, type LanguageModel } from 'ai'
import type {
  AiGenerationRequest,
  AiGenerationResult,
  AiGenerationUsage,
  AiProvider,
  AiProviderConfig
} from '../types'
import {
  blueprintStructureError,
  checkModelsEndpoint,
  extractJson,
  mapGenerationError,
  mapUsage,
  mergeUsage,
  modelsUrl,
  shouldFallbackToTextGeneration,
  usageFromError,
  versionedBaseUrl,
  withUsage
} from './http'

const STRICT_JSON_INSTRUCTION = '只输出一个 JSON 对象，不要 Markdown 围栏、注释或任何解释文字。'

/**
 * OpenAI-compatible chat-completions provider.
 *
 * Primary path: AI SDK `generateObject` with a JSON schema response format.
 * Fallback: when a compatible provider rejects the schema format or returns
 * unparseable output, retry once with a strict JSON instruction and parse the
 * text with `extractJson()` + Zod.
 */
export class OpenAiCompatibleProvider implements AiProvider {
  private readonly config: AiProviderConfig
  private readonly secret: string

  constructor(config: AiProviderConfig, secret: string) {
    this.config = config
    this.secret = secret
  }

  async generateObject<T>(req: AiGenerationRequest<T>): Promise<AiGenerationResult<T>> {
    if (req.signal?.aborted) {
      throw new AppError('AI_CANCELLED', 'AI 请求已取消')
    }

    const client = createOpenAI({
      baseURL: versionedBaseUrl(this.config.baseUrl),
      apiKey: this.secret,
      name: this.config.id
    })
    const model = client.chat(req.model)

    let primaryFailureUsage: AiGenerationUsage | undefined
    try {
      if (req.probe === 'generation') {
        const result = await generateText({
          model: model,
          system: req.system, prompt: req.prompt, maxOutputTokens: req.maxTokens,
          abortSignal: req.signal, maxRetries: 0
        })
        return { object: { ok: result.text.trim().length > 0 } as T, usage: mapUsage(result.usage) }
      }
      const result = await generateObject({
        model,
        schema: req.schema,
        system: req.system,
        prompt: req.prompt,
        temperature: req.temperature,
        maxOutputTokens: req.maxTokens,
        abortSignal: req.signal,
        maxRetries: 0
      })
      return { object: result.object as T, usage: mapUsage(result.usage) }
    } catch (error) {
      if (req.probe || !shouldFallbackToTextGeneration(error, req.signal)) {
        throw mapGenerationError(error, req.signal)
      }
      // The failed structured attempt may still have consumed tokens; account
      // separately at the guard or together for standalone callers.
      primaryFailureUsage = usageFromError(error)
    }

    req.onFallback?.(primaryFailureUsage)
    return this.generateAsText(req, model, req.onFallback ? undefined : primaryFailureUsage)
  }

  async testConnection(): Promise<void> {
    await checkModelsEndpoint(modelsUrl(this.config.baseUrl), {
      Authorization: `Bearer ${this.secret}`
    })
  }

  private async generateAsText<T>(
    req: AiGenerationRequest<T>,
    model: LanguageModel,
    primaryFailureUsage?: AiGenerationUsage
  ): Promise<AiGenerationResult<T>> {
    let text: string
    let fallbackUsage: AiGenerationUsage
    try {
      const result = await generateText({
        model,
        system: `${req.system}\n\n${STRICT_JSON_INSTRUCTION}`,
        prompt: req.prompt,
        temperature: req.temperature,
        maxOutputTokens: req.maxTokens,
        abortSignal: req.signal,
        maxRetries: 0
      })
      text = result.text
      fallbackUsage = mapUsage(result.usage)
    } catch (error) {
      if (req.signal?.aborted) {
        throw new AppError('AI_CANCELLED', 'AI 请求已取消')
      }
      throw withUsage(mapGenerationError(error, req.signal), primaryFailureUsage)
    }

    const mergedUsage = mergeUsage(primaryFailureUsage, fallbackUsage)
    try {
      const parsed = req.schema.safeParse(extractJson(text))
      if (!parsed.success) {
        throw new AppError('AI_INVALID_OUTPUT', blueprintStructureError(parsed.error) ?? 'AI 返回内容不符合预期结构')
      }
      return { object: parsed.data, usage: mergedUsage ?? fallbackUsage }
    } catch (error) {
      if (req.signal?.aborted) {
        throw new AppError('AI_CANCELLED', 'AI 请求已取消')
      }
      if (error instanceof AppError) {
        throw withUsage(error, mergedUsage)
      }
      throw withUsage(mapGenerationError(error, req.signal), mergedUsage)
    }
  }
}
