import {
  AppError,
  BlueprintDraftSchema,
  BlueprintIntakeSchema,
  type BlueprintDirection,
  type BlueprintDraft,
  type BlueprintIntake
} from '@novel-studio/core'
import { describe, expect, it, vi } from 'vitest'
import {
  BLUEPRINT_SYSTEM,
  INTAKE_SYSTEM,
  PROMPT_VERSIONS,
  buildBlueprintPrompt,
  buildIntakePrompt
} from '../ai/prompts'
import { FakeAiProvider } from '../ai/providers/fake'
import type { AiGenerationResult, AiGenerationUsage, AiProvider } from '../ai/types'
import { BlueprintService } from './blueprintService'

const chineseSeed = '雨夜，失忆少年发现自己能听见影子的低语。'

const validIntake: BlueprintIntake = {
  premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
  anchors: [
    {
      title: '雨夜初遇',
      description: '少年第一次听见影子说话',
      type: 'event',
      hardness: 'must'
    },
    {
      title: '王国的真相',
      description: '影子的记忆揭示王国覆灭的经过',
      type: 'state',
      hardness: 'should'
    },
    {
      title: '光影抉择',
      description: '少年必须在两个世界之间做出选择',
      type: 'ending',
      hardness: 'must'
    }
  ],
  gaps: ['影子的真实身份', '王国覆灭的元凶'],
  directions: [
    {
      id: 'd1',
      title: '光与影的平衡',
      tone: '温暖而神秘',
      summary: '少年学会与影子共存，重建两个世界的联系。'
    },
    {
      id: 'd2',
      title: '影中之王',
      tone: '冷峻而激烈',
      summary: '少年踏入影子的王国，直面篡位者。'
    }
  ]
}

const direction: BlueprintDirection = validIntake.directions[0]!

const validDraft: BlueprintDraft = {
  premise: validIntake.premise,
  storyContract: {
    genre: '奇幻',
    tone: '温暖而神秘',
    themes: ['成长', '身份认同', '光与影'],
    audience: '青少年与成年奇幻读者',
    endingDirection: '少年接受光影共存，选择守护两个世界'
  },
  entities: [
    {
      key: 'e1',
      type: 'character',
      name: '林昼',
      aliases: ['影子少年'],
      summary: '能听见影子说话的失忆少年'
    },
    { key: 'e2', type: 'character', name: '影', aliases: [], summary: '林昼的影子，拥有王国记忆' },
    {
      key: 'e3',
      type: 'location',
      name: '无光之城',
      aliases: ['影都'],
      summary: '被抹去的王国残影'
    },
    { key: 'e4', type: 'faction', name: '守光会', aliases: [], summary: '维护两个世界边界的组织' }
  ],
  bibleEntries: [
    { entityKey: 'e1', kind: 'trait', title: '影语者', content: '能听见影子低语的人。' },
    { entityKey: 'e2', kind: 'rule', title: '影子记忆', content: '影子保存着被遗忘之人的记忆。' },
    {
      entityKey: null,
      kind: 'axiom',
      title: '光影守恒',
      content: '一个世界的影，必是另一个世界的光。'
    },
    {
      entityKey: 'e3',
      kind: 'background',
      title: '无光之城',
      content: '王国覆灭后留下的城市残影。'
    },
    {
      entityKey: 'e4',
      kind: 'constraint',
      title: '守光会戒律',
      content: '不得让两个世界的人相见。'
    }
  ],
  anchors: [
    {
      title: '雨夜初遇',
      description: '少年第一次听见影子说话',
      type: 'event',
      hardness: 'must',
      targetChapterStart: 1,
      targetChapterEnd: 1
    },
    {
      title: '王国真相',
      description: '影子记忆揭示王国覆灭的经过',
      type: 'state',
      hardness: 'should',
      targetChapterStart: 2,
      targetChapterEnd: 4
    },
    {
      title: '光影抉择',
      description: '少年在两个世界之间做出选择',
      type: 'ending',
      hardness: 'must',
      targetChapterStart: 5
    }
  ],
  plan: [
    {
      key: 'v1',
      level: 'volume',
      title: '第一卷 雨夜启程',
      summary: '少年发现自己能与影子对话，进入无光之城。',
      beats: [],
      children: [
        {
          key: 'v1c1',
          level: 'chapter',
          title: '第一章 雨夜低语',
          summary: '少年第一次听见影子说话。',
          beats: ['雨夜相遇', '影子开口'],
          children: []
        },
        {
          key: 'v1c2',
          level: 'chapter',
          title: '第二章 无光之城',
          summary: '少年跟随影子进入被抹去的城市。',
          beats: ['踏入城门', '看见王国残影'],
          children: []
        },
        {
          key: 'v1c3',
          level: 'chapter',
          title: '第三章 守光会',
          summary: '守光会发现少年的能力。',
          beats: ['遭遇追捕', '影子出手'],
          children: []
        }
      ]
    }
  ]
}

/** A provider that always throws the supplied error, counting calls. */
class FailingProvider implements AiProvider {
  calls = 0
  private readonly failure: Error

  constructor(failure: Error) {
    this.failure = failure
  }

  async generateObject<T>(): Promise<AiGenerationResult<T>> {
    this.calls += 1
    throw this.failure
  }

  async testConnection(): Promise<void> {
    // Unused in these tests.
  }
}

/**
 * A provider that raises a typed invalid-output error carrying usage on the
 * first call, then returns a valid result. This mirrors real HTTP providers,
 * which never return a parsed-but-invalid object.
 */
class InvalidOutputWithUsageProvider implements AiProvider {
  calls = 0
  private readonly failureUsage: AiGenerationUsage
  private readonly result: unknown

  constructor(failureUsage: AiGenerationUsage, result: unknown) {
    this.failureUsage = failureUsage
    this.result = result
  }

  async generateObject<T>(): Promise<AiGenerationResult<T>> {
    this.calls += 1
    if (this.calls === 1) {
      throw new AppError('AI_INVALID_OUTPUT', 'AI 返回内容不是有效的 JSON 或不符合结构要求', {
        usage: this.failureUsage
      })
    }
    return { object: this.result as T, usage: { inputTokens: 11, outputTokens: 7 } }
  }

  async testConnection(): Promise<void> {
    // Unused in these tests.
  }
}

async function captureAppError(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)
    return error as AppError
  }
  throw new Error('预期 Promise 因 AppError 拒绝，但它成功了')
}

describe('blueprint prompts', () => {
  it('exposes versioned prompt constants', () => {
    expect(PROMPT_VERSIONS).toEqual({ intake: 1, blueprint: 1 })
  })

  it('states the JSON-only rule and the intake schema in Chinese', () => {
    expect(INTAKE_SYSTEM).toContain('只输出 JSON，不要 Markdown 围栏')
    expect(INTAKE_SYSTEM).toContain('premise')
    expect(INTAKE_SYSTEM).toContain('anchors')
    expect(INTAKE_SYSTEM).toContain('gaps')
    expect(INTAKE_SYSTEM).toContain('directions')
    expect(INTAKE_SYSTEM).toContain('d1')
    expect(INTAKE_SYSTEM).toContain('3–8')
    expect(INTAKE_SYSTEM).toContain('3–6')
    expect(INTAKE_SYSTEM).toContain('2–3')
  })

  it('states the JSON-only rule and the blueprint schema in Chinese', () => {
    expect(BLUEPRINT_SYSTEM).toContain('只输出 JSON，不要 Markdown 围栏')
    expect(BLUEPRINT_SYSTEM).toContain('storyContract')
    expect(BLUEPRINT_SYSTEM).toContain('entities')
    expect(BLUEPRINT_SYSTEM).toContain('bibleEntries')
    expect(BLUEPRINT_SYSTEM).toContain('anchors')
    expect(BLUEPRINT_SYSTEM).toContain('plan')
    expect(BLUEPRINT_SYSTEM).toContain('children')
    expect(BLUEPRINT_SYSTEM).toContain('must')
    expect(BLUEPRINT_SYSTEM).toContain('should')
    expect(BLUEPRINT_SYSTEM).toContain('v1')
    expect(BLUEPRINT_SYSTEM).toContain('v1c1')
    expect(BLUEPRINT_SYSTEM).toContain('4–12')
    expect(BLUEPRINT_SYSTEM).toContain('5–15')
    expect(BLUEPRINT_SYSTEM).toContain('1–3')
    expect(BLUEPRINT_SYSTEM).toContain('3–8')
    expect(BLUEPRINT_SYSTEM).toContain('1–4')
  })

  it('requires English enum literals while narrative content stays Chinese', () => {
    for (const system of [INTAKE_SYSTEM, BLUEPRINT_SYSTEM]) {
      expect(system).toContain('叙事内容使用中文')
      expect(system).toContain('英文原值')
      expect(system).toContain('不要翻译')
    }
  })

  it('builds prompts containing the verbatim Chinese inputs', () => {
    const intakePrompt = buildIntakePrompt(chineseSeed)
    expect(intakePrompt).toContain(chineseSeed)
    expect(intakePrompt).toContain('3–8')
    expect(intakePrompt).toContain('3–6')
    expect(intakePrompt).toContain('2–3')

    const blueprintPrompt = buildBlueprintPrompt(validIntake, direction)
    expect(blueprintPrompt).toContain(direction.title)
    expect(blueprintPrompt).toContain(direction.summary)
    expect(blueprintPrompt).toContain(validIntake.anchors[0]!.title)
    expect(blueprintPrompt).toContain(validIntake.anchors[0]!.description)
    expect(blueprintPrompt).toContain('只输出 JSON，不要 Markdown 围栏')
  })
})

describe('BlueprintService.intake', () => {
  it('returns a schema-valid intake and sends the seed verbatim', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(validIntake, { inputTokens: 30, outputTokens: 20 })
    const service = new BlueprintService()

    const result = await service.intake({ seed: chineseSeed, provider, model: 'test-model' })

    expect(result).toEqual(validIntake)
    expect(BlueprintIntakeSchema.safeParse(result).success).toBe(true)
    expect(provider.calls).toHaveLength(1)
    expect(provider.calls[0]?.schema).toBe(BlueprintIntakeSchema)
    expect(provider.calls[0]?.system).toBe(INTAKE_SYSTEM)
    expect(provider.calls[0]?.model).toBe('test-model')
    expect(provider.calls[0]?.prompt).toContain(chineseSeed)
  })

  it('rejects an empty seed without calling the provider', async () => {
    const provider = new FakeAiProvider()
    const error = await captureAppError(
      new BlueprintService().intake({ seed: '   ', provider, model: 'test-model' })
    )

    expect(error.code).toBe('INVALID_INPUT')
    expect(provider.calls).toHaveLength(0)
  })

  it('maps invalid intake output to AI_INVALID_OUTPUT after one repair retry', async () => {
    const invalid = { premise: '', anchors: [], gaps: [] }
    const provider = new FakeAiProvider()
    provider.enqueue(invalid, { inputTokens: 3, outputTokens: 1 })
    provider.enqueue(invalid, { inputTokens: 2, outputTokens: 1 })
    const onUsage = vi.fn()

    const error = await captureAppError(
      new BlueprintService().intake({
        seed: chineseSeed,
        provider,
        model: 'test-model',
        onUsage
      })
    )

    expect(error.code).toBe('AI_INVALID_OUTPUT')
    expect(error.message).toContain('不符合结构要求')
    expect(error.message).not.toContain('ZodError')
    expect(provider.calls).toHaveLength(2)
    expect(provider.calls[1]?.prompt).toContain('directions')
    expect(provider.calls[1]?.prompt).toContain('重新输出')
    expect(onUsage).toHaveBeenNthCalledWith(1, { inputTokens: 3, outputTokens: 1 })
    expect(onUsage).toHaveBeenNthCalledWith(2, { inputTokens: 2, outputTokens: 1 })
  })

  it('reports usage from a provider-raised validation failure before retrying', async () => {
    const provider = new InvalidOutputWithUsageProvider({ inputTokens: 9, outputTokens: 4 }, validIntake)
    const usages: AiGenerationUsage[] = []

    const result = await new BlueprintService().intake({
      seed: chineseSeed,
      provider,
      model: 'test-model',
      onUsage: (usage) => usages.push(usage)
    })

    expect(result).toEqual(validIntake)
    expect(provider.calls).toBe(2)
    expect(usages).toEqual([
      { inputTokens: 9, outputTokens: 4 },
      { inputTokens: 11, outputTokens: 7 }
    ])
  })

  it('reports usage for both calls when the repair retry succeeds', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue({ premise: '' }, { inputTokens: 5, outputTokens: 3 })
    provider.enqueue(validIntake, { inputTokens: 11, outputTokens: 7 })
    const usages: AiGenerationUsage[] = []

    const result = await new BlueprintService().intake({
      seed: chineseSeed,
      provider,
      model: 'test-model',
      onUsage: (usage) => usages.push(usage)
    })

    expect(result).toEqual(validIntake)
    expect(provider.calls).toHaveLength(2)
    expect(usages).toEqual([
      { inputTokens: 5, outputTokens: 3 },
      { inputTokens: 11, outputTokens: 7 }
    ])
    expect(usages.reduce((total, usage) => total + usage.inputTokens, 0)).toBe(16)
  })

  it('reports the provider usage after a successful call', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(validIntake, { inputTokens: 120, outputTokens: 80, cachedTokens: 10 })
    const usages: AiGenerationUsage[] = []

    await new BlueprintService().intake({
      seed: chineseSeed,
      provider,
      model: 'test-model',
      onUsage: (usage) => usages.push(usage)
    })

    expect(usages).toEqual([{ inputTokens: 120, outputTokens: 80, cachedTokens: 10 }])
  })

  it('does not fail generation when onUsage throws', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(validIntake)

    const result = await new BlueprintService().intake({
      seed: chineseSeed,
      provider,
      model: 'test-model',
      onUsage: () => {
        throw new Error('telemetry unavailable')
      }
    })

    expect(result).toEqual(validIntake)
    expect(provider.calls).toHaveLength(1)
  })

  it('round-trips Chinese text without mojibake', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(validIntake)

    const result = await new BlueprintService().intake({
      seed: chineseSeed,
      provider,
      model: 'test-model'
    })

    expect(result.premise).toBe(validIntake.premise)
    expect(result.anchors[0]!.title).toBe('雨夜初遇')
    const prompt = provider.calls[0]?.prompt ?? ''
    expect(prompt).toContain('雨夜，失忆少年发现自己能听见影子的低语。')
    expect(JSON.stringify(provider.calls)).not.toContain('�')
  })

  it('throws AI_CANCELLED without calling the provider when already aborted', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(validIntake)
    const controller = new AbortController()
    controller.abort()
    const onUsage = vi.fn()

    const error = await captureAppError(
      new BlueprintService().intake({
        seed: chineseSeed,
        provider,
        model: 'test-model',
        signal: controller.signal,
        onUsage
      })
    )

    expect(error.code).toBe('AI_CANCELLED')
    expect(provider.calls).toHaveLength(0)
    expect(onUsage).not.toHaveBeenCalled()
  })
})

describe('BlueprintService.generate', () => {
  it('returns a schema-valid draft and sends the direction and anchors', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(validDraft)
    const service = new BlueprintService()

    const result = await service.generate({
      intake: validIntake,
      direction,
      provider,
      model: 'blueprint-model'
    })

    expect(result).toEqual(validDraft)
    expect(BlueprintDraftSchema.safeParse(result).success).toBe(true)
    expect(provider.calls).toHaveLength(1)
    expect(provider.calls[0]?.schema).toBe(BlueprintDraftSchema)
    expect(provider.calls[0]?.system).toBe(BLUEPRINT_SYSTEM)
    expect(provider.calls[0]?.model).toBe('blueprint-model')

    const prompt = provider.calls[0]?.prompt ?? ''
    expect(prompt).toContain(direction.title)
    expect(prompt).toContain(direction.summary)
    for (const anchor of validIntake.anchors) {
      expect(prompt).toContain(anchor.title)
      expect(prompt).toContain(anchor.description)
    }
  })

  it('retries invalid blueprint JSON once and then throws AI_INVALID_OUTPUT', async () => {
    const invalid = { ...validDraft, plan: 'not-an-array' }
    const provider = new FakeAiProvider()
    provider.enqueue(invalid, { inputTokens: 9, outputTokens: 4 })
    provider.enqueue(invalid, { inputTokens: 8, outputTokens: 5 })
    const usages: AiGenerationUsage[] = []

    const error = await captureAppError(
      new BlueprintService().generate({
        intake: validIntake,
        direction,
        provider,
        model: 'blueprint-model',
        onUsage: (usage) => usages.push(usage)
      })
    )

    expect(error.code).toBe('AI_INVALID_OUTPUT')
    expect(error.message).toContain('不符合结构要求')
    expect(provider.calls).toHaveLength(2)
    expect(provider.calls[1]?.prompt).toContain('plan')
    expect(provider.calls[1]?.prompt).toContain('重新输出')
    expect(usages).toEqual([
      { inputTokens: 9, outputTokens: 4 },
      { inputTokens: 8, outputTokens: 5 }
    ])
  })

  it('reports usage for both calls when a repair retry succeeds', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue({ premise: '' }, { inputTokens: 20, outputTokens: 10 })
    provider.enqueue(validDraft, { inputTokens: 70, outputTokens: 45 })
    const usages: AiGenerationUsage[] = []

    const result = await new BlueprintService().generate({
      intake: validIntake,
      direction,
      provider,
      model: 'blueprint-model',
      onUsage: (usage) => usages.push(usage)
    })

    expect(result).toEqual(validDraft)
    expect(provider.calls).toHaveLength(2)
    expect(usages).toEqual([
      { inputTokens: 20, outputTokens: 10 },
      { inputTokens: 70, outputTokens: 45 }
    ])
    expect(usages.reduce((total, usage) => total + usage.outputTokens, 0)).toBe(55)
  })

  it('round-trips Chinese anchors in the request without mojibake', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(validDraft)

    const result = await new BlueprintService().generate({
      intake: validIntake,
      direction,
      provider,
      model: 'blueprint-model'
    })

    expect(result.storyContract.tone).toBe('温暖而神秘')
    const prompt = provider.calls[0]?.prompt ?? ''
    for (const anchor of validIntake.anchors) {
      expect(prompt).toContain(anchor.title)
      expect(prompt).toContain(anchor.description)
    }
    expect(JSON.stringify(provider.calls)).not.toContain('�')
  })

  it('throws AI_CANCELLED without retrying when the signal is aborted', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(validDraft)
    const controller = new AbortController()
    controller.abort()
    const onUsage = vi.fn()

    const error = await captureAppError(
      new BlueprintService().generate({
        intake: validIntake,
        direction,
        provider,
        model: 'blueprint-model',
        signal: controller.signal,
        onUsage
      })
    )

    expect(error.code).toBe('AI_CANCELLED')
    expect(provider.calls).toHaveLength(0)
    expect(onUsage).not.toHaveBeenCalled()
  })
})

describe('BlueprintService retry policy', () => {
  it('does not retry AI_CANCELLED, AI_HTTP_401, or AI_HTTP_TIMEOUT', async () => {
    const service = new BlueprintService()
    for (const code of ['AI_CANCELLED', 'AI_HTTP_401', 'AI_HTTP_TIMEOUT'] as const) {
      const provider = new FailingProvider(new AppError(code, `失败：${code}`))
      const onUsage = vi.fn()

      const error = await captureAppError(
        service.intake({ seed: chineseSeed, provider, model: 'test-model', onUsage })
      )

      expect(error.code).toBe(code)
      expect(provider.calls).toBe(1)
      expect(onUsage).not.toHaveBeenCalled()
    }
  })
})
