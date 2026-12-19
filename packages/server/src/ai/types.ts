import type { AiProtocol } from '@novel-studio/core'

/** A single structured-output generation request. */
export interface AiGenerationRequest<T> {
  repair?: boolean
  retry?: number
  probe?: 'generation' | 'structured'
  onFallback?: (usage?: AiGenerationUsage) => void
  schema: import('zod').ZodType<T>
  system: string
  prompt: string
  model: string
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
}

export interface AiGenerationUsage {
  missing?: boolean
  inputTokens: number
  outputTokens: number
  cachedTokens?: number
}

export interface AiGenerationResult<T> {
  object: T
  usage: AiGenerationUsage
}

/**
 * Provider-neutral structured generation boundary. Implementations must throw
 * `AppError` with a typed code (`AI_CANCELLED`, `AI_HTTP_401`, ...).
 */
export interface AiProvider {
  readonly recordsUsage?: boolean
  generateObject<T>(req: AiGenerationRequest<T>): Promise<AiGenerationResult<T>>
  testConnection(): Promise<void>
}

/** Persisted provider configuration (never contains the plaintext key). */
export interface AiProviderConfig {
  id: string
  name: string
  protocol: AiProtocol
  baseUrl: string
  defaultModel: string
}

/** Resolved provider plus the model selected for a call. */
export interface AiResolvedProvider {
  provider: AiProvider
  model: string
  providerId: string
}
