import { AppError } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { FakeAiProvider } from './fake'

const schema = z.object({ text: z.string() })

describe('FakeAiProvider', () => {
  it('returns queued objects in order and records the request fields', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue({ text: 'first' }, { inputTokens: 10, outputTokens: 4 })
    provider.enqueue({ text: 'second' }, { inputTokens: 3 })

    const first = await provider.generateObject({
      schema,
      system: '系统提示',
      prompt: '提示一',
      model: 'fake-model'
    })
    const second = await provider.generateObject({
      schema,
      system: '系统提示',
      prompt: '提示二',
      model: 'fake-model'
    })

    expect(first.object).toEqual({ text: 'first' })
    expect(first.usage).toEqual({ inputTokens: 10, outputTokens: 4 })
    expect(second.object).toEqual({ text: 'second' })
    expect(second.usage).toEqual({ inputTokens: 3, outputTokens: 0 })

    expect(provider.calls).toHaveLength(2)
    expect(provider.calls[0]).toMatchObject({
      system: '系统提示',
      prompt: '提示一',
      model: 'fake-model'
    })
    expect(provider.calls[1]?.prompt).toBe('提示二')
    expect(provider.calls[0]?.schema).toBe(schema)
  })

  it('respects a queued cached-token value', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue({ text: 'cached' }, { inputTokens: 5, outputTokens: 2, cachedTokens: 4 })

    const result = await provider.generateObject({ schema, system: '', prompt: '', model: 'm' })

    expect(result.usage).toEqual({ inputTokens: 5, outputTokens: 2, cachedTokens: 4 })
  })

  it('throws AI_CANCELLED when the caller signal is already aborted', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue({ text: 'never' })
    const controller = new AbortController()
    controller.abort()

    await expect(
      provider.generateObject({
        schema,
        system: '',
        prompt: '',
        model: 'm',
        signal: controller.signal
      })
    ).rejects.toMatchObject({ code: 'AI_CANCELLED' })
    expect(provider.calls).toHaveLength(0)
  })

  it('throws INTERNAL when the queue is empty', async () => {
    const provider = new FakeAiProvider()

    await expect(
      provider.generateObject({ schema, system: '', prompt: '', model: 'm' })
    ).rejects.toBeInstanceOf(AppError)
    await expect(
      provider.generateObject({ schema, system: '', prompt: '', model: 'm' })
    ).rejects.toMatchObject({ code: 'INTERNAL' })
  })

  it('testConnection resolves', async () => {
    await expect(new FakeAiProvider().testConnection()).resolves.toBeUndefined()
  })
})
