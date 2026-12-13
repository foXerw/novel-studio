import { AppError } from '@novel-studio/core'
import type {
  AiGenerationRequest,
  AiGenerationResult,
  AiGenerationUsage,
  AiProvider
} from '../types'

interface QueuedResponse {
  object: unknown
  usage: AiGenerationUsage
}

/**
 * Deterministic `AiProvider` for tests: responses are queued with `enqueue` and
 * returned in FIFO order. Requests are recorded in `calls` for assertions.
 */
export class FakeAiProvider implements AiProvider {
  readonly calls: AiGenerationRequest<unknown>[] = []
  private readonly queue: QueuedResponse[] = []

  enqueue(response: unknown, usage: Partial<AiGenerationUsage> = {}): void {
    this.queue.push({
      object: response,
      usage: {
        inputTokens: usage.inputTokens ?? 0,
        outputTokens: usage.outputTokens ?? 0,
        ...(usage.cachedTokens !== undefined ? { cachedTokens: usage.cachedTokens } : {})
      }
    })
  }

  async generateObject<T>(req: AiGenerationRequest<T>): Promise<AiGenerationResult<T>> {
    if (req.signal?.aborted) {
      throw new AppError('AI_CANCELLED', 'AI 请求已取消')
    }

    const next = this.queue.shift()
    if (next === undefined) {
      throw new AppError('INTERNAL', 'FakeAiProvider 队列为空，请先调用 enqueue')
    }

    this.calls.push(req)
    return { object: next.object as T, usage: next.usage }
  }

  async testConnection(): Promise<void> {
    // The fake is always reachable.
  }
}
