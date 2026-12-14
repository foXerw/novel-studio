import {
  L1_CATEGORIES,
  L1_SEVERITIES,
  type AnchorRow,
  type ChapterContextPreview,
  type ChapterPlan,
  type EntityRow,
  type StyleProfileView
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import type { RecentChapterSummary } from '../repositories/chapterRepository'
import type { StateSlice } from '../services/stateSlice'
import {
  L1_REVIEW_PROMPT_VERSION_ID,
  L1_REVIEW_RUBRIC,
  L1_REVIEW_SYSTEM,
  REPAIR_PROMPT_VERSION_ID,
  REPAIR_SYSTEM,
  buildChapterPrompt,
  buildL1ReviewPrompt
} from './prompts'

const TIMESTAMP = '2026-01-01T00:00:00.000Z'

function makeEntity(id: string, name: string): EntityRow {
  return {
    id,
    type: 'character',
    name,
    aliases: [],
    summary: '',
    status: 'active',
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP
  }
}

function makeAnchor(overrides: Partial<AnchorRow> = {}): AnchorRow {
  return {
    id: 'anchor-1',
    title: '雨夜初遇',
    description: '林昼第一次听见影说话。',
    type: 'event',
    hardness: 'must',
    status: 'planned',
    approvedAt: TIMESTAMP,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides
  }
}

function makeStyleProfile(overrides: Partial<StyleProfileView> = {}): StyleProfileView {
  return {
    id: 'style-1',
    scope: 'project',
    entityId: null,
    name: '冷峻克制',
    pov: '第一人称',
    tense: '过去时',
    narrativeDistance: '贴身限制视角',
    tone: '克制',
    sentenceRhythm: '长短句交替',
    vocabulary: '多用动词',
    dialogueStyle: '简短有力',
    bannedPhrases: ['仿佛', '似乎'],
    sampleText: '雨落在铁皮屋顶上，像谁在数着心跳。',
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides
  }
}

const plan: ChapterPlan = {
  id: 'chapter-plan-1',
  title: '第三章 钟楼',
  summary: '林昼在钟楼发现青铜钥匙的秘密。',
  beats: ['林昼抵达钟楼', '影第一次完整说话', '钥匙发出微光']
}

const recentSummaries: RecentChapterSummary[] = [
  {
    chapterId: 'chapter-1',
    chapterOrder: 1,
    chapterTitle: '第一章 雨夜',
    content: '林昼第一次听见影说话。'
  },
  {
    chapterId: 'chapter-2',
    chapterOrder: 2,
    chapterTitle: '第二章 无光之城',
    content: '林昼跟随影进入无光之城。'
  }
]

const stateSlice: StateSlice = {
  chapterOrder: 3,
  storyTick: null,
  worldFacts: [
    {
      id: 'fact-1',
      subjectId: 'hero-id',
      predicate: 'has_ability',
      objectId: null,
      value: '听见影子说话',
      validFromTick: null,
      validToTick: null,
      timePrecision: 'unknown',
      revealedInChapterId: 'chapter-1',
      revealedInOrder: 1,
      assertedInChapterId: 'chapter-1',
      sourceRevisionId: null,
      sourceQuote: null,
      truthStatus: 'true',
      narrativeMode: 'reality',
      confidence: 0.9
    }
  ],
  claims: [
    {
      id: 'fact-2',
      subjectId: 'shadow-id',
      predicate: 'knows',
      objectId: null,
      value: '被抹去的王国真相',
      validFromTick: null,
      validToTick: null,
      timePrecision: 'unknown',
      revealedInChapterId: 'chapter-1',
      revealedInOrder: 1,
      assertedInChapterId: 'chapter-1',
      sourceRevisionId: null,
      sourceQuote: null,
      truthStatus: 'claim',
      narrativeMode: 'reality',
      confidence: 0.6
    }
  ],
  knowledge: [
    {
      id: 'knowledge-1',
      characterId: 'hero-id',
      targetType: 'entity',
      targetId: 'shadow-id',
      propositionText: '影拥有王国记忆',
      learnedAtTick: 10,
      learnedInChapterId: 'chapter-1',
      learnedInOrder: 1,
      status: 'knows',
      confidence: 0.85,
      sourceRevisionId: null,
      sourceQuote: null
    }
  ],
  foreshadows: [
    {
      id: 'foreshadow-1',
      title: '青铜钥匙的秘密',
      description: '钥匙将在后续开启无光之城。',
      plantedChapterId: 'chapter-1',
      plantedInOrder: 1,
      plannedPayoffChapterId: null,
      dueByChapterId: null,
      dueByOrder: 5,
      status: 'open',
      importance: 'medium',
      relatedEntityIds: [],
      setupQuote: null
    }
  ]
}

const entities: EntityRow[] = [makeEntity('hero-id', '林昼'), makeEntity('shadow-id', '影')]

const content = '雨夜，林昼在钟楼下听见影说话。他握紧青铜钥匙。'

describe('buildL1ReviewPrompt', () => {
  it('renders the chapter, plan, anchors, state slice names, summaries, rubric, and JSON rules', () => {
    const rubric = '测试专用审阅标准：重点检查因果与节奏。'
    const prompt = buildL1ReviewPrompt({
      chapter: { order: 3, title: '第三章 钟楼', content },
      plan,
      anchors: [makeAnchor()],
      entities,
      stateSlice,
      recentSummaries,
      rubric
    })

    expect(prompt).toContain('第 3 章：第三章 钟楼')
    expect(prompt).toContain(content)
    expect(prompt).toContain(plan.title)
    expect(prompt).toContain(plan.summary)
    for (const beat of plan.beats) {
      expect(prompt).toContain(beat)
    }

    expect(prompt).toContain('雨夜初遇')
    expect(prompt).toContain('林昼第一次听见影说话。')

    // State-slice rows carry ids only; the prompt must resolve id → name.
    expect(prompt).toContain('林昼')
    expect(prompt).toContain('影')
    expect(prompt).toContain('听见影子说话')
    expect(prompt).toContain('影拥有王国记忆')
    expect(prompt).toContain('青铜钥匙的秘密')

    expect(prompt).toContain('第一章 雨夜')
    expect(prompt).toContain('林昼跟随影进入无光之城。')
    expect(prompt).toContain(rubric)

    expect(prompt).toContain('只输出 JSON')
    expect(prompt).toContain('{"issues": []}')
    expect(prompt).toContain('anchorQuote')
    expect(prompt).toContain('confidence')
  })

  it('renders empty-state markers when there are no anchors, summaries, or state rows', () => {
    const prompt = buildL1ReviewPrompt({
      chapter: { order: 1, title: '第一章', content: '空章节。' },
      plan: { id: 'plan-1', title: '第一章', summary: '', beats: [] },
      anchors: [],
      entities: [],
      stateSlice: {
        chapterOrder: 1,
        storyTick: null,
        worldFacts: [],
        claims: [],
        knowledge: [],
        foreshadows: []
      },
      recentSummaries: [],
      rubric: L1_REVIEW_RUBRIC
    })

    expect(prompt).toContain('无已批准锚点')
    expect(prompt).toContain('无近章摘要')
  })

  it('renders the style profile section before the rubric when provided', () => {
    const prompt = buildL1ReviewPrompt({
      chapter: { order: 3, title: '第三章 钟楼', content },
      plan,
      anchors: [makeAnchor()],
      entities,
      stateSlice,
      recentSummaries,
      rubric: L1_REVIEW_RUBRIC,
      styleProfile: makeStyleProfile()
    })

    expect(prompt).toContain(
      [
        '## 文风档案与禁用表达',
        '视角：第一人称',
        '时态：过去时',
        '叙述距离：贴身限制视角',
        '语气：克制',
        '句长节奏：长短句交替',
        '用词偏好：多用动词',
        '对话风格：简短有力',
        '禁用表达：仿佛、似乎',
        '风格样章：雨落在铁皮屋顶上，像谁在数着心跳。'
      ].join('\n')
    )
    expect(prompt.indexOf('## 近章摘要')).toBeLessThan(
      prompt.indexOf('## 文风档案与禁用表达')
    )
    expect(prompt.indexOf('## 文风档案与禁用表达')).toBeLessThan(
      prompt.indexOf('## 审阅标准')
    )
    expect(prompt).toContain(L1_REVIEW_RUBRIC)
  })

  it('omits the style profile section when absent or null and omits empty fields', () => {
    const baseInput = {
      chapter: { order: 1, title: '第一章', content: '空章节。' },
      plan: { id: 'plan-1', title: '第一章', summary: '', beats: [] },
      anchors: [],
      entities: [],
      stateSlice: {
        chapterOrder: 1,
        storyTick: null,
        worldFacts: [],
        claims: [],
        knowledge: [],
        foreshadows: []
      },
      recentSummaries: [],
      rubric: L1_REVIEW_RUBRIC
    }

    expect(buildL1ReviewPrompt(baseInput)).not.toContain('## 文风档案与禁用表达')
    expect(buildL1ReviewPrompt({ ...baseInput, styleProfile: null })).not.toContain(
      '## 文风档案与禁用表达'
    )

    const partial = buildL1ReviewPrompt({
      ...baseInput,
      styleProfile: makeStyleProfile({
        pov: '第三人称',
        tense: '',
        narrativeDistance: '',
        tone: '',
        sentenceRhythm: '',
        vocabulary: '',
        dialogueStyle: '',
        bannedPhrases: [],
        sampleText: ''
      })
    })
    expect(partial).toContain('## 文风档案与禁用表达\n视角：第三人称')
    expect(partial).not.toContain('时态：')
    expect(partial).not.toContain('禁用表达：')
    expect(partial).not.toContain('风格样章：')
  })
})

describe('L1_REVIEW_SYSTEM', () => {
  it('mirrors L1ReviewSchema severities and categories while staying advisory', () => {
    expect(L1_REVIEW_PROMPT_VERSION_ID).toBe('chapter.reviewL1.v1')

    for (const severity of L1_SEVERITIES) {
      expect(L1_REVIEW_SYSTEM).toContain(severity)
    }
    // L1 never uses the L0-only blocker severity.
    expect(L1_REVIEW_SYSTEM).not.toContain('blocker')
    for (const category of L1_CATEGORIES) {
      expect(L1_REVIEW_SYSTEM).toContain(category)
    }

    expect(L1_REVIEW_SYSTEM).toContain('issues')
    expect(L1_REVIEW_SYSTEM).toContain('title')
    expect(L1_REVIEW_SYSTEM).toContain('description')
    expect(L1_REVIEW_SYSTEM).toContain('suggestion')
    expect(L1_REVIEW_SYSTEM).toContain('anchorQuote')
    expect(L1_REVIEW_SYSTEM).toContain('300')
    expect(L1_REVIEW_SYSTEM).toContain('null')
    expect(L1_REVIEW_SYSTEM).toContain('confidence')
    expect(L1_REVIEW_SYSTEM).toContain('0 到 1')

    // Advisory-only, issues-only prompt copy (no praise, never blocks Canon).
    expect(L1_REVIEW_SYSTEM).toContain('只报告问题')
    expect(L1_REVIEW_SYSTEM).toContain('不写赞美')
    expect(L1_REVIEW_SYSTEM).toContain('不阻断定稿')
    expect(L1_REVIEW_SYSTEM).toContain('只输出 JSON')
    expect(L1_REVIEW_SYSTEM).toContain('中文')
  })

  it('instructs the model to check the style profile and banned expressions when present', () => {
    expect(L1_REVIEW_SYSTEM).toContain('文风档案')
    expect(L1_REVIEW_SYSTEM).toContain('禁用表达')
    expect(L1_REVIEW_SYSTEM).toContain('一致')
  })

  it('documents every hard and soft rubric dimension', () => {
    for (const dimension of [
      '一致性',
      '因果',
      '时间线',
      '认知',
      '伏笔',
      '锚点',
      '节奏',
      '钩子',
      '人物弧',
      '对话',
      '文风',
      '情感',
      '原创性',
      'AI 味'
    ]) {
      expect(L1_REVIEW_RUBRIC).toContain(dimension)
    }
  })
})

describe('REPAIR_SYSTEM', () => {
  it('defines the repair prompt version and strict minimal-revision JSON contract', () => {
    expect(REPAIR_PROMPT_VERSION_ID).toBe('chapter.repair.v1')

    expect(REPAIR_SYSTEM).toContain('content')
    expect(REPAIR_SYSTEM).toContain('summary')
    expect(REPAIR_SYSTEM).toContain('2500–3500')
    expect(REPAIR_SYSTEM).toContain('150–250')
    expect(REPAIR_SYSTEM).toContain('只输出 JSON')
    expect(REPAIR_SYSTEM).toContain('中文')
    expect(REPAIR_SYSTEM).toContain('最小')
    expect(REPAIR_SYSTEM).toContain('影响')
    expect(REPAIR_SYSTEM).toContain('锚点')
    expect(REPAIR_SYSTEM).toContain('Bible')
    expect(REPAIR_SYSTEM).toContain('作者指令')
  })

  it('reuses buildChapterPrompt with the impact instruction as a preview section', () => {
    const preview: ChapterContextPreview = {
      sections: [
        {
          id: 'chapter-plan',
          label: '本章计划',
          content: '第一章 雨夜',
          estimatedTokens: 10,
          included: true
        },
        {
          id: 'instruction',
          label: '作者指令',
          content: '修复目标：上游事实已变更。',
          estimatedTokens: 10,
          included: true
        },
        {
          id: 'dropped',
          label: '被裁剪段落',
          content: '不应出现',
          estimatedTokens: 10,
          included: false
        }
      ],
      totalEstimatedTokens: 30,
      budgetTokens: 100,
      droppedFor: ['被裁剪段落']
    }

    const prompt = buildChapterPrompt(preview)
    expect(prompt).toContain('## 本章计划\n第一章 雨夜')
    expect(prompt).toContain('## 作者指令\n修复目标：上游事实已变更。')
    expect(prompt).not.toContain('不应出现')
  })
})
