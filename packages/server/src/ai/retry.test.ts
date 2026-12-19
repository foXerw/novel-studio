import { AppError } from '@novel-studio/core'
import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_RETRY_BASE_DELAY_MS,
  isRetryableAiError,
  retryAiProvider,
  type RetryOptions
} from './retry'
import type { AiGenerationRequest, AiGenerationResult, AiProvider } from './types'

type Outcome = { ok: true; value: unknown } | { ok: false; error: Error }

function scriptedProvider(outcomes: Outcome[]): {
  provider: AiProvider
  calls: AiGenerationRequest<unknown>[]
} {
  const calls: AiGenerationRequest<unknown>[] = []
  const provider: AiProvider = {
    async generateObject<T>(req: AiGenerationRequest<T>): Promise<AiGenerationResult<T>> {
      calls.push(req)
      const next = outcomes[calls.length - 1]
      if (next === undefined) {
        throw new Error('scripted provider exhausted')
      }
      if (!next.ok) throw next.error
      return {
        object: next.value as T,
        usage: { inputTokens: 10, outputTokens: 5 }
      }
    },
    testConnection: vi.fn(async () => undefined)
  }
  return { provider, calls }
}

function request(signal?: AbortSignal): AiGenerationRequest<unknown> {
  return {
    schema: { parse: (value: unknown) => value } as never,
    system: 'sys',
    prompt: 'prompt',
    model: 'model-a',
    ...(signal !== undefined ? { signal } : {})
  }
}

function recordSleeps(): { sleeps: number[]; sleep: (ms: number) => Promise<void> } {
  const sleeps: number[] = []
  return {
    sleeps,
    sleep: async (ms: number) => {
      sleeps.push(ms)
    }
  }
}

const timeout = (): AppError => new AppError('AI_HTTP_TIMEOUT', 'AI 请求超时，请稍后重试')
const serverError = (status: number): AppError =>
  new AppError('INTERNAL', `AI 服务返回错误（HTTP ${status}）：upstream failure`)

describe('isRetryableAiError', () => {
  it('accepts timeouts, HTTP 429, and HTTP 5xx service errors', () => {
    expect(isRetryableAiError(timeout())).toBe(true)
    expect(isRetryableAiError(serverError(429))).toBe(true)
    for (const status of [500, 502, 503, 504]) {
      expect(isRetryableAiError(serverError(status))).toBe(true)
    }
  })

  it('rejects auth, cancellation, validation, budget, other HTTP statuses, and plain errors', () => {
    const errors: unknown[] = [
      new AppError('AI_HTTP_401', '认证失败（HTTP 401），请检查 API Key'),
      new AppError('AI_CANCELLED', 'AI 请求已取消'),
      new AppError('AI_INVALID_OUTPUT', 'AI 返回内容不符合预期结构'),
      new AppError('BUDGET_EXCEEDED', '本月 AI 预算已用尽'),
      new AppError('AI_NOT_CONFIGURED', 'AI 服务商未配置 API Key'),
      serverError(400),
      serverError(404),
      new AppError('INTERNAL', 'AI 服务返回错误（HTTP 未知）：timeout'),
      new AppError('INTERNAL', 'AI 调用失败：fetch failed'),
      new AppError('INTERNAL', 'AI 服务返回错误（HTTP 5030）：odd'),
      new Error('AI 请求超时，请稍后重试'),
      'AI_HTTP_TIMEOUT',
      null,
      undefined
    ]
    for (const error of errors) {
      expect(isRetryableAiError(error)).toBe(false)
    }
  })
})

describe('retryAiProvider', () => {
  it('does not retry when maxRetries is 0 and rethrows the original error', async () => {
    const first = timeout()
    const { provider, calls } = scriptedProvider([{ ok: false, error: first }])
    const { sleeps, sleep } = recordSleeps()
    const wrapped = retryAiProvider(provider, () => 0, { sleep })

    await expect(wrapped.generateObject(request())).rejects.toBe(first)
    expect(calls).toHaveLength(1)
    expect(sleeps).toEqual([])
  })

  it('retries retryable failures with exponential backoff until success', async () => {
    const { provider, calls } = scriptedProvider([
      { ok: false, error: timeout() },
      { ok: false, error: serverError(503) },
      { ok: true, value: { answer: 'ok' } }
    ])
    const { sleeps, sleep } = recordSleeps()
    const wrapped = retryAiProvider(provider, () => 2, { sleep })

    const req = request()
    const result = await wrapped.generateObject(req)
    expect(result.object).toEqual({ answer: 'ok' })
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 5 })
    expect(calls).toHaveLength(3)
    expect(calls).toEqual([req, { ...req, retry: 1 }, { ...req, retry: 2 }])
    expect(sleeps).toEqual([DEFAULT_RETRY_BASE_DELAY_MS, DEFAULT_RETRY_BASE_DELAY_MS * 2])
  })

  it('rethrows the last error after exhausting the configured retries', async () => {
    const last = serverError(502)
    const { provider, calls } = scriptedProvider([
      { ok: false, error: timeout() },
      { ok: false, error: serverError(429) },
      { ok: false, error: last }
    ])
    const { sleeps, sleep } = recordSleeps()
    const wrapped = retryAiProvider(provider, () => 2, { sleep, baseDelayMs: 10 })

    await expect(wrapped.generateObject(request())).rejects.toBe(last)
    expect(calls).toHaveLength(3)
    expect(sleeps).toEqual([10, 20])
  })

  it('does not retry non-retryable failures such as auth errors', async () => {
    const auth = new AppError('AI_HTTP_401', '认证失败（HTTP 401），请检查 API Key')
    const { provider, calls } = scriptedProvider([{ ok: false, error: auth }])
    const { sleeps, sleep } = recordSleeps()
    const wrapped = retryAiProvider(provider, () => 5, { sleep })

    await expect(wrapped.generateObject(request())).rejects.toBe(auth)
    expect(calls).toHaveLength(1)
    expect(sleeps).toEqual([])
  })

  it('clamps the retry count read on every call to 0..5 integers', async () => {
    const { sleeps, sleep } = recordSleeps()
    const outcomes: Outcome[] = Array.from({ length: 6 }, () => ({
      ok: false as const,
      error: timeout()
    }))
    const { provider, calls } = scriptedProvider(outcomes)
    const wrapped = retryAiProvider(provider, () => 99, { sleep, baseDelayMs: 1 })

    await expect(wrapped.generateObject(request())).rejects.toMatchObject({
      code: 'AI_HTTP_TIMEOUT'
    })
    expect(calls).toHaveLength(6)
    expect(sleeps).toEqual([1, 2, 4, 8, 16])

    const negativeCalls = scriptedProvider([{ ok: false, error: timeout() }])
    const wrappedNegative = retryAiProvider(negativeCalls.provider, () => -3, { sleep })
    await expect(wrappedNegative.generateObject(request())).rejects.toMatchObject({
      code: 'AI_HTTP_TIMEOUT'
    })
    expect(negativeCalls.calls).toHaveLength(1)

    const perCall = vi
      .fn<() => number>()
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(1)
    const dynamic = scriptedProvider([
      { ok: false, error: timeout() },
      { ok: false, error: timeout() },
      { ok: true, value: { n: 1 } }
    ])
    const dynamicWrapped = retryAiProvider(dynamic.provider, perCall, { sleep })
    await expect(dynamicWrapped.generateObject(request())).rejects.toMatchObject({
      code: 'AI_HTTP_TIMEOUT'
    })
    expect(dynamic.calls).toHaveLength(1)
    expect(await dynamicWrapped.generateObject(request())).toMatchObject({
      object: { n: 1 }
    })
    expect(dynamic.calls).toHaveLength(3)
  })

  it('fails immediately with AI_CANCELLED when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const { provider, calls } = scriptedProvider([{ ok: true, value: { ok: true } }])
    const wrapped = retryAiProvider(provider, () => 3)

    await expect(wrapped.generateObject(request(controller.signal))).rejects.toMatchObject({
      code: 'AI_CANCELLED',
      message: 'AI 请求已取消'
    })
    expect(calls).toHaveLength(0)
  })

  it('stops waiting and aborts with AI_CANCELLED when cancelled during backoff', async () => {
    const controller = new AbortController()
    const { provider, calls } = scriptedProvider([
      { ok: false, error: timeout() },
      { ok: true, value: { ok: true } }
    ])
    const sleep = vi.fn(async () => {
      controller.abort()
    })
    const wrapped = retryAiProvider(provider, () => 3, { sleep })

    await expect(wrapped.generateObject(request(controller.signal))).rejects.toMatchObject({
      code: 'AI_CANCELLED',
      message: 'AI 请求已取消'
    })
    expect(calls).toHaveLength(1)
    expect(sleep).toHaveBeenCalledTimes(1)
  })

  it('wakes up early from a long backoff when aborted', async () => {
    const controller = new AbortController()
    const { provider, calls } = scriptedProvider([
      { ok: false, error: timeout() },
      { ok: true, value: { ok: true } }
    ])
    const options: RetryOptions = {
      sleep: () => new Promise<void>(() => undefined)
    }
    const wrapped = retryAiProvider(provider, () => 3, options)

    const pending = wrapped.generateObject(request(controller.signal))
    await new Promise((resolve) => setTimeout(resolve, 5))
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'AI_CANCELLED' })
    expect(calls).toHaveLength(1)
  })

  it('delegates testConnection without retrying it', async () => {
    const { provider } = scriptedProvider([])
    const wrapped = retryAiProvider(provider, () => 3)
    await wrapped.testConnection()
    expect(provider.testConnection).toHaveBeenCalledTimes(1)
  })
})
