import { createAnthropic } from '@ai-sdk/anthropic'
import { AppError } from '@novel-studio/core'
import { generateObject, generateText } from 'ai'
import type {
  AiGenerationRequest,
  AiGenerationResult,
  AiProvider,
  AiProviderConfig
} from '../types'
import {
  checkModelsEndpoint,
  mapGenerationError,
  mapUsage,
  modelsUrl,
  versionedBaseUrl
} from './http'

const ANTHROPIC_VERSION = '2023-06-01'

/** Anthropic Messages API provider using AI SDK structured output. */
export class AnthropicProvider implements AiProvider {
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

    const client = createAnthropic({
      baseURL: versionedBaseUrl(this.config.baseUrl),
      apiKey: this.secret,
      name: this.config.id
    })

    try {
      if (req.probe === 'generation') {
        const result = await generateText({
          model: client(req.model),
          system: req.system, prompt: req.prompt, maxOutputTokens: req.maxTokens,
          abortSignal: req.signal, maxRetries: 0
        })
        return { object: { ok: result.text.trim().length > 0 } as T, usage: mapUsage(result.usage) }
      }
      const result = await generateObject({
        model: client(req.model),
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
      throw mapGenerationError(error, req.signal)
    }
  }

  async testConnection(): Promise<void> {
    await checkModelsEndpoint(modelsUrl(this.config.baseUrl), {
      'x-api-key': this.secret,
      'anthropic-version': ANTHROPIC_VERSION
    })
  }
}
