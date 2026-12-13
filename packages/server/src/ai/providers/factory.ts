import { AppError } from '@novel-studio/core'
import type { AiProvider, AiProviderConfig } from '../types'
import { AnthropicProvider } from './anthropic'
import { OpenAiCompatibleProvider } from './openaiCompatible'

/** Builds the provider implementation for a persisted configuration. */
export function createAiProvider(config: AiProviderConfig, secret: string): AiProvider {
  switch (config.protocol) {
    case 'openai_compatible':
      return new OpenAiCompatibleProvider(config, secret)
    case 'anthropic':
      return new AnthropicProvider(config, secret)
    default:
      throw new AppError('INVALID_INPUT', `不支持的 AI 协议：${String(config.protocol)}`)
  }
}
