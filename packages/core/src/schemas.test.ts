import { describe, expect, it } from 'vitest'
import type { AiSettingsInput, BlueprintDraft, BlueprintIntake, ProjectCreateInput } from './types'
import {
  AiSettingsInputSchema,
  BlueprintDraftSchema,
  BlueprintIntakeSchema,
  DraftPlanItemSchema,
  ProjectCreateInputSchema
} from './schemas'

const validProject: ProjectCreateInput = {
  title: '星海拾荒者',
  genre: '科幻',
  targetLength: 200000,
  permissionMode: 'director',
  reviewPreset: 'standard'
}

const validIntake: BlueprintIntake = {
  premise: '在废弃星港长大的少年，捡到一艘会说话的旧船。',
  anchors: [
    {
      title: '第一次跃迁',
      description: '林澈第一次亲手启动跃迁引擎。',
      type: 'event',
      hardness: 'must'
    }
  ],
  gaps: ['回声为何拥有意识', '星港之外的世界'],
  directions: [
    {
      id: 'warm',
      title: '温暖公路片',
      tone: '温暖、克制',
      summary: '一人一船在星海中相遇与告别。'
    }
  ]
}

const validDraft = {
  premise: '在废弃星港长大的少年，捡到一艘会说话的旧船。',
  storyContract: {
    genre: '科幻',
    tone: '温暖而克制',
    themes: ['成长', '告别'],
    audience: '青年读者',
    endingDirection: '主角驶向深空，与旧船告别'
  },
  entities: [
    {
      key: 'hero',
      type: 'character',
      name: '林澈',
      aliases: ['阿澈'],
      summary: '在星港长大的拾荒少年'
    },
    {
      key: 'ship',
      type: 'item',
      name: '旧船「回声」',
      aliases: [],
      summary: '拥有自我意识的旧式货船'
    }
  ],
  bibleEntries: [
    {
      entityKey: 'ship',
      kind: 'rule',
      title: '回声的燃料',
      content: '回声以恒星风为食，每次跃迁后需要静默三日。'
    },
    {
      entityKey: null,
      kind: 'axiom',
      title: '星港法则',
      content: '任何船只不得在星港内启动跃迁引擎。'
    }
  ],
  anchors: [
    {
      title: '第一次跃迁',
      description: '林澈第一次亲手启动跃迁引擎。',
      type: 'event',
      hardness: 'must',
      targetChapterStart: 1,
      targetChapterEnd: 3
    },
    {
      title: '与回声告别',
      description: '主角选择让回声独自驶向深空。',
      type: 'ending',
      hardness: 'must'
    }
  ],
  plan: [
    {
      key: 'volume-1',
      level: 'volume',
      title: '第一卷 星港',
      summary: '林澈在星港发现回声。',
      beats: [],
      children: [
        {
          key: 'chapter-1',
          level: 'chapter',
          title: '第一章 拾荒日',
          summary: '林澈在废船坞捡到回声的核心。',
          beats: ['发现核心', '第一次对话', '星港巡逻队出现'],
          children: []
        }
      ]
    }
  ]
} satisfies BlueprintDraft

const validAiSettings: AiSettingsInput = {
  provider: {
    id: 'provider-1',
    name: '本地模型',
    protocol: 'openai_compatible',
    baseUrl: 'http://localhost:11434/v1',
    apiKey: 'sk-test-1234',
    defaultModel: 'qwen2.5:14b'
  },
  defaultProviderId: 'provider-1'
}

describe('ProjectCreateInputSchema', () => {
  it('accepts a valid input', () => {
    expect(ProjectCreateInputSchema.parse(validProject)).toEqual(validProject)
  })

  it('rejects an empty title', () => {
    expect(ProjectCreateInputSchema.safeParse({ ...validProject, title: '' }).success).toBe(false)
  })

  it('rejects an invalid permission mode', () => {
    expect(
      ProjectCreateInputSchema.safeParse({ ...validProject, permissionMode: 'admin' }).success
    ).toBe(false)
  })
})

describe('BlueprintIntakeSchema', () => {
  it('accepts a valid intake', () => {
    expect(BlueprintIntakeSchema.parse(validIntake)).toEqual(validIntake)
  })

  it('rejects an empty premise', () => {
    expect(BlueprintIntakeSchema.safeParse({ ...validIntake, premise: '' }).success).toBe(false)
  })
})

describe('BlueprintDraftSchema', () => {
  it('accepts a valid draft', () => {
    expect(BlueprintDraftSchema.parse(validDraft)).toEqual(validDraft)
  })

  it('rejects a plan item with an unknown level', () => {
    const chapter = validDraft.plan[0].children[0]
    expect(DraftPlanItemSchema.safeParse({ ...chapter, level: 'scene' }).success).toBe(false)
  })
})

describe('AiSettingsInputSchema', () => {
  it('accepts a valid input', () => {
    expect(AiSettingsInputSchema.parse(validAiSettings)).toEqual(validAiSettings)
  })

  it('rejects an empty baseUrl', () => {
    expect(
      AiSettingsInputSchema.safeParse({
        ...validAiSettings,
        provider: { ...validAiSettings.provider, baseUrl: '' }
      }).success
    ).toBe(false)
  })

  it('rejects an invalid baseUrl', () => {
    expect(
      AiSettingsInputSchema.safeParse({
        ...validAiSettings,
        provider: { ...validAiSettings.provider, baseUrl: 'not-a-url' }
      }).success
    ).toBe(false)
  })

  it('rejects an empty apiKey', () => {
    expect(
      AiSettingsInputSchema.safeParse({
        ...validAiSettings,
        provider: { ...validAiSettings.provider, apiKey: '' }
      }).success
    ).toBe(false)
  })
})
