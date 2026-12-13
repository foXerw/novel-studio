import { BlueprintIntakeSchema, type BlueprintIntake } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { FakeAiProvider } from './providers/fake'
import { generateStructured } from './structured'
import type { AiGenerationUsage } from './types'

const validIntake: BlueprintIntake = {
  premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
  anchors: [],
  gaps: [],
  directions: [
    {
      id: 'd1',
      title: '光与影的平衡',
      tone: '温暖而神秘',
      summary: '少年学会与影子共存，重建两个世界的联系。'
    }
  ]
}

describe('generateStructured', () => {
  it('retries invalid output once, returns the valid value, and reports both usages', async () => {
    const invalid = { premise: '', anchors: [], gaps: [], directions: [] }
    const provider = new FakeAiProvider()
    provider.enqueue(invalid, { inputTokens: 5, outputTokens: 3 })
    provider.enqueue(validIntake, { inputTokens: 11, outputTokens: 7 })
    const usages: AiGenerationUsage[] = []

    const result = await generateStructured({
      provider,
      model: 'test-model',
      schema: BlueprintIntakeSchema,
      system: '只输出 JSON，不要 Markdown 围栏。',
      prompt: '生成故事种子大纲。',
      label: '故事种子大纲',
      temperature: 0.4,
      maxTokens: 8000,
      onUsage: (usage) => usages.push(usage)
    })

    expect(result).toEqual(validIntake)
    expect(provider.calls).toHaveLength(2)
    expect(provider.calls[1]?.prompt).toContain('directions')
    expect(provider.calls[1]?.prompt).toContain('重新输出')
    expect(provider.calls[0]).toMatchObject({ temperature: 0.4, maxTokens: 8000 })
    expect(provider.calls[1]).toMatchObject({ temperature: 0.4, maxTokens: 8000 })
    expect(usages).toEqual([
      { inputTokens: 5, outputTokens: 3 },
      { inputTokens: 11, outputTokens: 7 }
    ])
  })
})
