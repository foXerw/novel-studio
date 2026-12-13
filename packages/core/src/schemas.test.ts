import { describe, expect, it } from 'vitest'
import type {
  AiSettingsInput,
  BibleEntryRow,
  BlueprintDraft,
  BlueprintIntake,
  ChapterAnalysisView,
  ChapterContextPreview,
  ChapterDraft,
  ChapterExtraction,
  ChapterRevisionView,
  ChapterView,
  ExtractionCandidate,
  L0Issue,
  ProjectCreateInput
} from './types'
import {
  AiSettingsInputSchema,
  BibleEntryRowSchema,
  BlueprintDraftSchema,
  BlueprintIntakeSchema,
  ChapterAnalysisViewSchema,
  ChapterContextPreviewSchema,
  ChapterDraftSchema,
  ChapterExtractionSchema,
  ChapterViewSchema,
  DraftPlanItemSchema,
  ExtractionCandidateSchema,
  L0IssueSchema,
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

const validChapterDraft: ChapterDraft = {
  content: '雨落在城墙上。',
  summary: '守夜人发现钟声停了。'
}

const validChapterView: ChapterView = {
  chapter: {
    id: 'chapter-1',
    volumeId: 'volume-1',
    volumeTitle: '第一卷 星港',
    arcId: null,
    order: 1,
    title: '第一章 雨夜',
    status: 'drafting',
    canonRevisionId: null,
    consistencyStatus: 'ok',
    staleSince: null,
    verifiedLedgerVersion: 0,
    povEntityId: null,
    narratorType: 'limited',
    storyTimeStartTick: null,
    storyTimeEndTick: null,
    storyTimeLabel: '雨夜',
    targetWordCount: 3000,
    wordCount: 8,
    summaryId: 'summary-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  },
  plan: {
    id: 'plan-1',
    title: '第一章 雨夜',
    summary: '少年第一次听见影子说话。',
    beats: ['雨夜相遇', '影子开口']
  },
  revision: {
    id: 'revision-1',
    chapterId: 'chapter-1',
    revisionNo: 1,
    parentRevisionId: null,
    rootRevisionId: 'revision-1',
    content: '雨落在城墙上。',
    format: 'markdown',
    source: 'ai',
    model: 'test-model',
    promptVersionId: 'chapter.generate.v1',
    status: 'draft',
    wordCount: 8,
    diffSummary: null,
    analysisStatus: 'none',
    analysisError: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    approvedAt: null
  },
  summary: '守夜人发现钟声停了。'
}

const validExtraction: ChapterExtraction = {
  facts: [
    {
      subjectId: 'entity-1',
      predicate: 'has_ability',
      objectId: 'entity-2',
      value: null,
      validFromTick: 10,
      validToTick: null,
      timePrecision: 'exact',
      narrativeMode: 'reality',
      truthStatus: 'true',
      quote: '林澈觉醒了灵视。',
      confidence: 0.95
    },
    {
      subjectId: 'entity-1',
      predicate: 'located_at',
      objectId: 'entity-3',
      value: null,
      validFromTick: null,
      validToTick: null,
      timePrecision: 'unknown',
      narrativeMode: 'reality',
      truthStatus: 'true',
      quote: '他站在雨里。',
      confidence: 0.8
    }
  ],
  events: [
    {
      title: '雨夜相遇',
      description: '林澈在城墙上听见影子开口。',
      participantIds: ['entity-1', 'entity-2'],
      locationId: 'entity-3',
      storyTick: 12,
      narrativeMode: 'reality',
      truthStatus: 'true',
      quote: '影子第一次开口。',
      confidence: 0.9
    }
  ],
  knowledge: [
    {
      characterId: 'entity-1',
      targetType: 'entity',
      targetId: 'entity-2',
      propositionText: null,
      learnedAtTick: 12,
      status: 'knows',
      quote: '他知道了影子的名字。',
      confidence: 0.85
    }
  ],
  foreshadows: [
    {
      action: 'plant',
      title: '停摆的钟声',
      description: '钟楼在雨夜停摆。',
      relatedEntityIds: ['entity-1'],
      dueByChapterOrder: 5,
      quote: '钟声在第十一下之后停了。',
      confidence: 0.7
    }
  ],
  chapterTime: { label: '第一年·秋', startTick: 10, endTick: 14 }
}

const validL0Issue: L0Issue = {
  severity: 'blocker',
  category: 'consistency',
  title: '使用未习得的能力',
  description: '林澈尚未习得灵视，却在正文中使用。',
  suggestion: '补充习得事件，或将描写改为梦境。',
  anchorQuote: '林澈睁开灵视。',
  dedupKey: 'l0:ability:entity-1',
  targetType: 'fact',
  targetId: 'entity-1'
}

const validAnalysisView: ChapterAnalysisView = {
  chapterId: 'chapter-1',
  revisionId: 'revision-1',
  status: 'ready',
  extractionRunId: 'run-1',
  candidates: { total: 4, pending: 1, accepted: 3, rejected: 0 },
  issues: [validL0Issue],
  chapterTime: { label: '第一年·秋', startTick: 10, endTick: 14 }
}

const validContextPreview: ChapterContextPreview = {
  sections: [
    {
      id: 'story',
      label: '故事核心',
      content: '在雨夜守城的少年听见了影子开口。',
      estimatedTokens: 18,
      included: true
    },
    {
      id: 'chapter-plan',
      label: '本章计划',
      content: '雨夜相遇；影子开口',
      estimatedTokens: 10,
      included: true
    },
    {
      id: 'entities',
      label: '实体',
      content: '',
      estimatedTokens: 0,
      included: false
    }
  ],
  totalEstimatedTokens: 28,
  budgetTokens: 12000,
  droppedFor: ['实体']
}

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
  function cloneDraft(): BlueprintDraft {
    return JSON.parse(JSON.stringify(validDraft)) as BlueprintDraft
  }

  function issuesOf(draft: BlueprintDraft): string {
    const result = BlueprintDraftSchema.safeParse(draft)
    expect(result.success).toBe(false)
    return result.success ? '' : result.error.issues.map((issue) => issue.message).join('；')
  }

  it('accepts a valid draft', () => {
    expect(BlueprintDraftSchema.parse(validDraft)).toEqual(validDraft)
  })

  it('rejects a plan item with an unknown level', () => {
    const chapter = validDraft.plan[0].children[0]
    expect(DraftPlanItemSchema.safeParse({ ...chapter, level: 'scene' }).success).toBe(false)
  })

  it('rejects duplicate entity keys', () => {
    const draft = cloneDraft()
    draft.entities[1]!.key = draft.entities[0]!.key
    expect(issuesOf(draft)).toContain('实体 key 重复')
  })

  it('rejects duplicate aliases within one entity', () => {
    const draft = cloneDraft()
    draft.entities[0]!.aliases.push(draft.entities[0]!.aliases[0]!)
    expect(issuesOf(draft)).toContain('别名重复')
  })

  it('rejects duplicate aliases across entities', () => {
    const draft = cloneDraft()
    draft.entities[1]!.aliases.push(draft.entities[0]!.aliases[0]!)
    expect(issuesOf(draft)).toContain('之间重复')
  })

  it('rejects duplicate plan keys anywhere in the tree', () => {
    const draft = cloneDraft()
    draft.plan[0]!.children[0]!.key = draft.plan[0]!.key
    expect(issuesOf(draft)).toContain('规划 key 重复')
  })

  it('rejects a Bible entry referencing an unknown entity key', () => {
    const draft = cloneDraft()
    draft.bibleEntries[0]!.entityKey = 'missing'
    expect(issuesOf(draft)).toContain('未知实体')
  })
})

describe('BibleEntryRowSchema', () => {
  it('accepts an empty persisted title', () => {
    const row: BibleEntryRow = {
      id: 'b1',
      entityId: null,
      kind: 'rule',
      title: '',
      content: '',
      status: 'active',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }

    expect(BibleEntryRowSchema.parse(row)).toEqual(row)
  })
})

describe('ChapterDraftSchema', () => {
  it('accepts generated chapter content and summary', () => {
    expect(ChapterDraftSchema.parse(validChapterDraft)).toEqual(validChapterDraft)
  })

  it('rejects empty content', () => {
    expect(ChapterDraftSchema.safeParse({ content: '', summary: 'x' }).success).toBe(false)
  })

  it('rejects an empty summary', () => {
    expect(ChapterDraftSchema.safeParse({ content: '正文', summary: '' }).success).toBe(false)
  })
})

describe('ChapterViewSchema', () => {
  it('accepts a hydrated chapter view', () => {
    expect(ChapterViewSchema.parse(validChapterView)).toEqual(validChapterView)
  })

  it('requires revision analysis status fields', () => {
    const revision = validChapterView.revision!
    const withoutStatus: Partial<ChapterRevisionView> = { ...revision }
    delete withoutStatus.analysisStatus
    const withoutError: Partial<ChapterRevisionView> = { ...revision }
    delete withoutError.analysisError
    expect(
      ChapterViewSchema.safeParse({ ...validChapterView, revision: withoutStatus }).success
    ).toBe(false)
    expect(
      ChapterViewSchema.safeParse({ ...validChapterView, revision: withoutError }).success
    ).toBe(false)
  })
})

describe('ChapterExtractionSchema', () => {
  function cloneExtraction(): ChapterExtraction {
    return JSON.parse(JSON.stringify(validExtraction)) as ChapterExtraction
  }

  it('accepts a valid extraction', () => {
    expect(ChapterExtractionSchema.parse(validExtraction)).toEqual(validExtraction)
  })

  it('rejects a 301-character quote', () => {
    const extraction = cloneExtraction()
    extraction.facts[0]!.quote = '长'.repeat(301)
    expect(ChapterExtractionSchema.safeParse(extraction).success).toBe(false)
  })

  it('rejects an empty quote', () => {
    const extraction = cloneExtraction()
    extraction.knowledge[0]!.quote = ''
    expect(ChapterExtractionSchema.safeParse(extraction).success).toBe(false)
  })

  it('rejects an unknown predicate and out-of-range confidence', () => {
    const badPredicate = cloneExtraction()
    badPredicate.facts[0]!.predicate = 'teleports' as never
    expect(ChapterExtractionSchema.safeParse(badPredicate).success).toBe(false)

    const badConfidence = cloneExtraction()
    badConfidence.events[0]!.confidence = 1.5
    expect(ChapterExtractionSchema.safeParse(badConfidence).success).toBe(false)
  })

  it('rejects unknown item fields', () => {
    const extraction = cloneExtraction() as ChapterExtraction & {
      facts: Array<ChapterExtraction['facts'][number] & { extra: string }>
    }
    extraction.facts[0]!.extra = 'not allowed'
    expect(ChapterExtractionSchema.safeParse(extraction).success).toBe(false)
  })

  it('rejects a chapter time whose start tick is after its end tick', () => {
    const extraction = cloneExtraction()
    extraction.chapterTime = { label: '倒流', startTick: 20, endTick: 10 }
    expect(ChapterExtractionSchema.safeParse(extraction).success).toBe(false)
  })
})

describe('ExtractionCandidateSchema', () => {
  it('accepts the four candidate kinds', () => {
    const candidates: ExtractionCandidate[] = [
      { kind: 'fact', data: validExtraction.facts[0]! },
      { kind: 'event', data: validExtraction.events[0]! },
      { kind: 'knowledge', data: validExtraction.knowledge[0]! },
      { kind: 'foreshadow', data: validExtraction.foreshadows[0]! }
    ]
    for (const candidate of candidates) {
      expect(ExtractionCandidateSchema.parse(candidate)).toEqual(candidate)
    }
  })

  it('rejects an unknown kind', () => {
    expect(
      ExtractionCandidateSchema.safeParse({ kind: 'chapter', data: validExtraction.events[0] })
        .success
    ).toBe(false)
  })
})

describe('L0IssueSchema', () => {
  it('accepts a valid issue', () => {
    expect(L0IssueSchema.parse(validL0Issue)).toEqual(validL0Issue)
  })

  it('rejects an unknown severity or category', () => {
    expect(
      L0IssueSchema.safeParse({ ...validL0Issue, severity: 'fatal' }).success
    ).toBe(false)
    expect(
      L0IssueSchema.safeParse({ ...validL0Issue, category: 'nonsense' }).success
    ).toBe(false)
  })

  it('rejects a missing dedup key', () => {
    const withoutKey: Partial<L0Issue> = { ...validL0Issue }
    delete withoutKey.dedupKey
    expect(L0IssueSchema.safeParse(withoutKey).success).toBe(false)
  })
})

describe('ChapterAnalysisViewSchema', () => {
  it('accepts a ready analysis view', () => {
    expect(ChapterAnalysisViewSchema.parse(validAnalysisView)).toEqual(validAnalysisView)
  })

  it('accepts a null chapter time before analysis', () => {
    expect(
      ChapterAnalysisViewSchema.safeParse({
        ...validAnalysisView,
        status: 'none',
        extractionRunId: null,
        chapterTime: null
      }).success
    ).toBe(true)
  })

  it('rejects negative candidate counts', () => {
    expect(
      ChapterAnalysisViewSchema.safeParse({
        ...validAnalysisView,
        candidates: { total: -1, pending: 0, accepted: 0, rejected: 0 }
      }).success
    ).toBe(false)
  })
})

describe('ChapterContextPreviewSchema', () => {
  it('accepts a budgeted context preview', () => {
    expect(ChapterContextPreviewSchema.parse(validContextPreview)).toEqual(validContextPreview)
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

  it('accepts http and https base URLs and rejects other protocols', () => {
    const withBaseUrl = (baseUrl: string) => ({
      ...validAiSettings,
      provider: { ...validAiSettings.provider, baseUrl }
    })

    for (const baseUrl of ['http://localhost:11434/v1', 'https://api.example.com/v1']) {
      expect(AiSettingsInputSchema.safeParse(withBaseUrl(baseUrl)).success).toBe(true)
    }
    expect(AiSettingsInputSchema.safeParse(withBaseUrl('ftp://example.com/v1')).success).toBe(
      false
    )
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
