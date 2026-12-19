import { AppError, BlueprintDraftSchema } from '@novel-studio/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AnthropicProvider } from './anthropic'
import { createAiProvider } from './factory'
import { extractJson } from './http'
import { OpenAiCompatibleProvider } from './openaiCompatible'
import type { AiProviderConfig } from '../types'

const schema = z.object({ title: z.string(), count: z.number() })

const OPENAI_CONFIG: AiProviderConfig = {
  id: 'p-openai',
  name: '测试 OpenAI',
  protocol: 'openai_compatible',
  baseUrl: 'https://api.example.com/v1',
  defaultModel: 'gpt-test'
}

const ANTHROPIC_CONFIG: AiProviderConfig = {
  id: 'p-anthropic',
  name: '测试 Anthropic',
  protocol: 'anthropic',
  baseUrl: 'https://api.anthropic.com',
  defaultModel: 'claude-sonnet-4-5'
}

type JsonRecord = Record<string, unknown>

interface CapturedRequest {
  url: string
  method: string
  headers: Headers
  body: JsonRecord | null
  signal: AbortSignal | null
}

function installFetch(
  handler: (request: CapturedRequest) => Response | Promise<Response>
): CapturedRequest[] {
  const captured: CapturedRequest[] = []
  const fetchMock = async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const request: CapturedRequest = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as JsonRecord) : null,
      signal: init?.signal ?? null
    }
    captured.push(request)
    return handler(request)
  }
  vi.stubGlobal('fetch', fetchMock)
  return captured
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

function openAiCompletion(
  content: string,
  usage: JsonRecord = { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 }
): Response {
  return jsonResponse({
    id: 'chatcmpl-test',
    object: 'chat.completion',
    created: 1700000000,
    model: 'gpt-test',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: 'stop'
      }
    ],
    usage
  })
}

function anthropicMessage(
  text: string,
  usage: JsonRecord = { input_tokens: 13, output_tokens: 9 }
): Response {
  return jsonResponse({
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-4-5',
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage
  })
}

function requestBody(request: CapturedRequest | undefined): JsonRecord {
  if (request?.body == null) {
    throw new Error('expected a JSON request body')
  }
  return request.body
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('OpenAiCompatibleProvider', () => {
  it('posts structured JSON to /chat/completions with bearer auth and maps usage', async () => {
    const captured = installFetch(() => openAiCompletion('{"title":"你好","count":3}'))
    const provider = createAiProvider(OPENAI_CONFIG, 'sk-test-key')

    const result = await provider.generateObject({
      schema,
      system: '请只输出 JSON',
      prompt: '写一个标题',
      model: 'gpt-test',
      temperature: 0.2,
      maxTokens: 128
    })

    expect(captured).toHaveLength(1)
    const request = captured[0]
    expect(request?.url).toBe('https://api.example.com/v1/chat/completions')
    expect(request?.method).toBe('POST')
    expect(request?.headers.get('authorization')).toBe('Bearer sk-test-key')

    const body = requestBody(request)
    expect(body.model).toBe('gpt-test')
    expect(body.temperature).toBe(0.2)
    expect(body.max_tokens).toBe(128)
    expect(body.messages).toEqual([
      { role: 'system', content: '请只输出 JSON' },
      { role: 'user', content: '写一个标题' }
    ])

    expect(result.object).toEqual({ title: '你好', count: 3 })
    expect(result.usage).toEqual({ inputTokens: 11, outputTokens: 7 })
  })

  it('normalizes a base URL without /v1', async () => {
    const captured = installFetch(() => openAiCompletion('{"title":"x","count":1}'))
    const provider = new OpenAiCompatibleProvider(
      { ...OPENAI_CONFIG, baseUrl: 'https://api.example.com' },
      'sk-test-key'
    )

    await provider.generateObject({ schema, system: 's', prompt: 'p', model: 'gpt-test' })

    expect(captured[0]?.url).toBe('https://api.example.com/v1/chat/completions')
  })

  it('accepts chapter leaves without a children array on the first structured response', async () => {
    const chapter = { key: 'c1', level: 'chapter', title: '窗口', summary: '交接', beats: [] }
    const draft = {
      premise: '旧电影院',
      storyContract: { genre: '现实', tone: '沉静', themes: [], audience: '', endingDirection: '' },
      entities: [], bibleEntries: [], anchors: [],
      plan: [{ ...chapter, key: 'v1', level: 'volume', children: [chapter] }]
    }
    const captured = installFetch(() => openAiCompletion(JSON.stringify(draft)))
    const result = await createAiProvider(OPENAI_CONFIG, 'test').generateObject({
      schema: BlueprintDraftSchema, system: 's', prompt: 'p', model: 'gpt-test'
    })
    expect(captured).toHaveLength(1)
    expect(result.object.plan[0]?.children[0]).toEqual({ ...chapter, children: [] })
  })

  it('marks SDK responses without token counts as unknown', async () => {
    installFetch(async () => {
      const response = await openAiCompletion('{"title":"a","count":1}').json() as JsonRecord
      delete response.usage
      return jsonResponse(response)
    })
    const result = await createAiProvider(OPENAI_CONFIG, 'test').generateObject({
      schema, system: 's', prompt: 'p', model: 'gpt-test'
    })
    expect(result.usage.missing).toBe(true)
  })

  it('uses ordinary text for a generation probe and never hides structured probe failure via fallback', async () => {
    const captured = installFetch(() => openAiCompletion('OK'))
    const provider = createAiProvider(OPENAI_CONFIG, 'sk-test-key')
    const request = { schema: z.object({ ok: z.literal(true) }), system: '连接测试', prompt: '请只回复 OK', model: 'gpt-test' }
    await expect(provider.generateObject({ ...request, probe: 'generation' })).resolves.toMatchObject({ object: { ok: true } })
    await expect(provider.generateObject({ ...request, probe: 'structured' })).rejects.toMatchObject({ code: 'AI_INVALID_OUTPUT' })
    expect(captured).toHaveLength(2)
    expect(requestBody(captured[0]).response_format).toBeUndefined()
    expect(requestBody(captured[1]).response_format).toBeDefined()
  })

  it('falls back to text generation when the SDK cannot parse structured output', async () => {
    let calls = 0
    const captured = installFetch(() => {
      calls += 1
      return calls === 1
        ? openAiCompletion('这不是 JSON')
        : openAiCompletion('```json\n{"title":"回退","count":5}\n```')
    })
    const provider = createAiProvider(OPENAI_CONFIG, 'sk-test-key')

    const result = await provider.generateObject({
      schema,
      system: 's',
      prompt: 'p',
      model: 'gpt-test'
    })

    expect(captured).toHaveLength(2)
    expect(requestBody(captured[1]).response_format).toBeUndefined()
    expect(result.object).toEqual({ title: '回退', count: 5 })
    // The failed structured attempt and the text fallback both consumed the
    // same 11/7 usage reported by the mock.
    expect(result.usage).toEqual({ inputTokens: 22, outputTokens: 14 })
  })

  it('settles each HTTP call separately when a budget guard handles fallback', async () => {
    const captured = installFetch(request => request.body?.response_format
      ? openAiCompletion('bad') : openAiCompletion('{"title":"a","count":1}'))
    const onFallback = vi.fn()
    const result = await createAiProvider(OPENAI_CONFIG, 'test').generateObject({
      schema, system: 's', prompt: 'p', model: 'gpt-test', onFallback
    })
    expect(captured).toHaveLength(2)
    expect(onFallback).toHaveBeenCalledExactlyOnceWith({ inputTokens: 11, outputTokens: 7 })
    expect(result.usage).toEqual({ inputTokens: 11, outputTokens: 7 })
  })

  it('identifies missing blueprint children without echoing manuscript text or losing usage', async () => {
    const draft = {
      premise: '不在报错中展示的手稿',
      storyContract: { genre: '现实', tone: '沉静', themes: [], audience: '', endingDirection: '' },
      entities: [], bibleEntries: [], anchors: [],
      plan: [{ key: 'v1', level: 'volume', title: '末场', summary: '内容', beats: [] }]
    }
    installFetch(() => openAiCompletion(JSON.stringify(draft)))
    const provider = createAiProvider(OPENAI_CONFIG, 'test')
    await expect(provider.generateObject({
      schema: BlueprintDraftSchema, system: 's', prompt: 'p', model: 'gpt-test'
    })).rejects.toMatchObject({
      code: 'AI_INVALID_OUTPUT',
      message: '蓝图第 1 项的章节列表缺失或无效（plan.0.children）',
      details: { usage: { inputTokens: 22, outputTokens: 14 } }
    })
  })

  it('keeps the summed usage when the text fallback output is also invalid', async () => {
    installFetch(() => openAiCompletion('这不是 JSON'))
    const provider = createAiProvider(OPENAI_CONFIG, 'sk-test-key')

    await expect(
      provider.generateObject({ schema, system: 's', prompt: 'p', model: 'gpt-test' })
    ).rejects.toMatchObject({
      code: 'AI_INVALID_OUTPUT',
      details: { usage: { inputTokens: 22, outputTokens: 14 } }
    })
  })

  it('falls back to text generation when the provider rejects the JSON schema format', async () => {
    let calls = 0
    const captured = installFetch(() => {
      calls += 1
      return calls === 1
        ? jsonResponse({ error: { message: 'response_format is not supported' } }, 400)
        : openAiCompletion('{"title":"兼容","count":1}')
    })
    const provider = createAiProvider(OPENAI_CONFIG, 'sk-test-key')

    const result = await provider.generateObject({
      schema,
      system: 's',
      prompt: 'p',
      model: 'gpt-test'
    })

    expect(captured).toHaveLength(2)
    expect(result.object).toEqual({ title: '兼容', count: 1 })
  })

  it('maps HTTP 401 to AI_HTTP_401', async () => {
    installFetch(() => jsonResponse({ error: { message: 'bad key' } }, 401))
    const provider = createAiProvider(OPENAI_CONFIG, 'sk-test-key')

    await expect(
      provider.generateObject({ schema, system: 's', prompt: 'p', model: 'gpt-test' })
    ).rejects.toMatchObject({ code: 'AI_HTTP_401' })
  })

  it('recognizes a nested undici response header timeout without a fallback call', async () => {
    const calls = installFetch(() => {
      const cause = Object.assign(new Error('Headers Timeout Error'), { code: 'UND_ERR_HEADERS_TIMEOUT' })
      throw new TypeError('fetch failed', { cause })
    })
    const provider = createAiProvider(OPENAI_CONFIG, 'test')
    await expect(
      provider.generateObject({ schema, system: 's', prompt: 'p', model: 'gpt-test' })
    ).rejects.toMatchObject({ code: 'AI_HTTP_TIMEOUT' })
    expect(calls).toHaveLength(1)
  })

  it('maps generation timeouts to AI_HTTP_TIMEOUT', async () => {
    installFetch(() => {
      throw new DOMException('The operation timed out', 'TimeoutError')
    })
    const provider = createAiProvider(OPENAI_CONFIG, 'sk-test-key')

    await expect(
      provider.generateObject({ schema, system: 's', prompt: 'p', model: 'gpt-test' })
    ).rejects.toMatchObject({ code: 'AI_HTTP_TIMEOUT' })
  })

  it('maps other HTTP failures to INTERNAL with a readable message', async () => {
    installFetch(() => jsonResponse({ error: { message: 'server exploded' } }, 500))
    const provider = createAiProvider(OPENAI_CONFIG, 'sk-test-key')

    await expect(
      provider.generateObject({ schema, system: 's', prompt: 'p', model: 'gpt-test' })
    ).rejects.toMatchObject({ code: 'INTERNAL' })
  })

  it('cancels generation when the caller aborts', async () => {
    let markStarted: (() => void) | null = null
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    installFetch(
      (request) =>
        new Promise<Response>((_resolve, reject) => {
          markStarted?.()
          request.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted', 'AbortError'))
          })
        })
    )
    const provider = createAiProvider(OPENAI_CONFIG, 'sk-test-key')
    const controller = new AbortController()

    const pending = provider.generateObject({
      schema,
      system: 's',
      prompt: 'p',
      model: 'gpt-test',
      signal: controller.signal
    })
    await started
    controller.abort()

    await expect(pending).rejects.toMatchObject({ code: 'AI_CANCELLED' })
  })

  it('checks the models endpoint with bearer auth', async () => {
    const captured = installFetch(() => new Response(null, { status: 200 }))
    const provider = createAiProvider(OPENAI_CONFIG, 'sk-test-key')

    await provider.testConnection()

    expect(captured).toHaveLength(1)
    expect(captured[0]?.url).toBe('https://api.example.com/v1/models')
    expect(captured[0]?.method).toBe('GET')
    expect(captured[0]?.headers.get('authorization')).toBe('Bearer sk-test-key')
  })

  it('joins /v1/models for a base URL without /v1 in testConnection', async () => {
    const captured = installFetch(() => new Response(null, { status: 200 }))
    const provider = new OpenAiCompatibleProvider(
      { ...OPENAI_CONFIG, baseUrl: 'https://api.example.com/' },
      'sk-test-key'
    )

    await provider.testConnection()

    expect(captured[0]?.url).toBe('https://api.example.com/v1/models')
  })

  it('maps testConnection 401 and timeout errors', async () => {
    installFetch(() => jsonResponse({ error: { message: 'unauthorized' } }, 401))
    const provider = createAiProvider(OPENAI_CONFIG, 'sk-test-key')
    await expect(provider.testConnection()).rejects.toMatchObject({ code: 'AI_HTTP_401' })

    installFetch(() => {
      throw new DOMException('The operation timed out', 'TimeoutError')
    })
    await expect(provider.testConnection()).rejects.toMatchObject({ code: 'AI_HTTP_TIMEOUT' })
  })
})

describe('AnthropicProvider', () => {
  it('posts to /v1/messages with anthropic headers and parses content text', async () => {
    const captured = installFetch(() => anthropicMessage('{"title":"世界","count":2}'))
    const provider = createAiProvider(ANTHROPIC_CONFIG, 'sk-ant-test')

    const result = await provider.generateObject({
      schema,
      system: '系统提示',
      prompt: '用户提示',
      model: 'claude-sonnet-4-5',
      maxTokens: 256
    })

    expect(captured).toHaveLength(1)
    const request = captured[0]
    expect(request?.url).toBe('https://api.anthropic.com/v1/messages')
    expect(request?.headers.get('x-api-key')).toBe('sk-ant-test')
    expect(request?.headers.get('anthropic-version')).toBe('2023-06-01')

    const body = requestBody(request)
    expect(body.model).toBe('claude-sonnet-4-5')
    expect(body.max_tokens).toBe(256)

    expect(result.object).toEqual({ title: '世界', count: 2 })
    expect(result.usage).toEqual({ inputTokens: 13, outputTokens: 9 })
  })

  it('maps HTTP 401 to AI_HTTP_401', async () => {
    installFetch(() => jsonResponse({ error: { message: 'bad key' } }, 401))
    const provider = createAiProvider(ANTHROPIC_CONFIG, 'sk-ant-test')

    await expect(
      provider.generateObject({
        schema,
        system: 's',
        prompt: 'p',
        model: 'claude-sonnet-4-5'
      })
    ).rejects.toMatchObject({ code: 'AI_HTTP_401' })
  })

  it('reports usage on invalid structured output', async () => {
    installFetch(() =>
      anthropicMessage('{"title":123,"count":"不是数字"}', {
        input_tokens: 13,
        output_tokens: 9
      })
    )
    const provider = createAiProvider(ANTHROPIC_CONFIG, 'sk-ant-test')

    await expect(
      provider.generateObject({
        schema,
        system: 's',
        prompt: 'p',
        model: 'claude-sonnet-4-5'
      })
    ).rejects.toMatchObject({
      code: 'AI_INVALID_OUTPUT',
      details: { usage: { inputTokens: 13, outputTokens: 9 } }
    })
  })

  it('maps generation timeouts to AI_HTTP_TIMEOUT', async () => {
    installFetch(() => {
      throw new DOMException('The operation timed out', 'TimeoutError')
    })
    const provider = createAiProvider(ANTHROPIC_CONFIG, 'sk-ant-test')

    await expect(
      provider.generateObject({
        schema,
        system: 's',
        prompt: 'p',
        model: 'claude-sonnet-4-5'
      })
    ).rejects.toMatchObject({ code: 'AI_HTTP_TIMEOUT' })
  })

  it('checks /v1/models with anthropic headers', async () => {
    const captured = installFetch(() => new Response(null, { status: 200 }))
    const provider = new AnthropicProvider(ANTHROPIC_CONFIG, 'sk-ant-test')

    await provider.testConnection()

    expect(captured[0]?.url).toBe('https://api.anthropic.com/v1/models')
    expect(captured[0]?.headers.get('x-api-key')).toBe('sk-ant-test')
    expect(captured[0]?.headers.get('anthropic-version')).toBe('2023-06-01')
  })

  it('maps testConnection timeout errors', async () => {
    installFetch(() => {
      throw new DOMException('The operation timed out', 'TimeoutError')
    })
    const provider = createAiProvider(ANTHROPIC_CONFIG, 'sk-ant-test')

    await expect(provider.testConnection()).rejects.toMatchObject({ code: 'AI_HTTP_TIMEOUT' })
  })
})

describe('extractJson', () => {
  it('strips markdown fences and prose around the JSON object', () => {
    const text = '以下是结果：\n```json\n{"a":1,"b":{"c":"中文"}}\n```\n完成'
    expect(extractJson(text)).toEqual({ a: 1, b: { c: '中文' } })
  })

  it('takes the first opening brace through the last closing brace', () => {
    expect(extractJson('前缀 {"a": {"b": 2}} 后缀')).toEqual({ a: { b: 2 } })
  })

  it('throws AI_INVALID_OUTPUT for missing or malformed JSON', () => {
    for (const text of ['没有 JSON', '{不是合法 JSON}', '{"a": }']) {
      let error: unknown
      try {
        extractJson(text)
      } catch (caught) {
        error = caught
      }
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('AI_INVALID_OUTPUT')
    }
  })
})
