import {
  FACT_PREDICATES,
  L1_CATEGORIES,
  L1_SEVERITIES,
  NARRATIVE_MODES,
  TRUTH_STATUSES,
  type AnchorRow,
  type ChapterContextPreview,
  type ChapterPlan,
  type EntityRow,
  type StyleProfileView
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import type { RecentChapterSummary } from '../repositories/chapterRepository'
import { estimateTokens } from './tokens'
import type { LongReviewContext } from '../services/longReviewContext'
import type { StateSlice } from '../services/stateSlice'
import type { StoryDoctorContext } from '../services/storyDoctorContext'
import {
  L1_REVIEW_PROMPT_VERSION_ID,
  L1_REVIEW_RUBRIC,
  L1_REVIEW_SYSTEM,
  L2_REVIEW_PROMPT_VERSION_ID,
  L2_REVIEW_SYSTEM,
  L3_REVIEW_PROMPT_VERSION_ID,
  L3_REVIEW_SYSTEM,
  REPAIR_PROMPT_VERSION_ID,
  REPAIR_SYSTEM,
  STORY_DOCTOR_PROMPT_VERSION_ID,
  STORY_DOCTOR_SYSTEM,
  buildBudgetedL1ReviewPrompt,
  buildChapterPrompt,
  buildL1ReviewPrompt,
  L1_REVIEW_CONTEXT_BUDGET_TOKENS,
  buildL2ReviewPrompt,
  buildL3ReviewPrompt,
  buildStoryDoctorPrompt,
  type L1ReviewPromptInput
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

describe('L2/L3 review prompts', () => {
  function makeLongReviewContext(): LongReviewContext {
    return {
      sections: [
        {
          id: 'volume-plan',
          label: '本卷规划',
          content: '第 2 卷《无光之城》\n卷摘要：进入被抹去的城市。',
          estimatedTokens: 20,
          included: true
        },
        {
          id: 'summary:c1',
          label: '章节摘要：第 4 章《钟楼》',
          content: '林昼在钟楼发现青铜钥匙。',
          estimatedTokens: 10,
          included: true
        },
        {
          id: 'state-facts',
          label: '卷末状态切片',
          content: '- 林昼 拥有能力：听见影子低语（真实·现实；有效期不限）',
          estimatedTokens: 15,
          included: true
        },
        {
          id: 'characters',
          label: '主要角色',
          content: '林昼：守夜少年。',
          estimatedTokens: 8,
          included: false
        }
      ],
      totalEstimatedTokens: 45,
      budgetTokens: 12000,
      droppedFor: ['主要角色']
    }
  }

  it('defines L2/L3 prompt version IDs', () => {
    expect(L2_REVIEW_PROMPT_VERSION_ID).toBe('volume.reviewL2.v1')
    expect(L3_REVIEW_PROMPT_VERSION_ID).toBe('book.reviewL3.v1')
  })

  it('builds the L2 prompt with included sections and strict output rules', () => {
    const prompt = buildL2ReviewPrompt({
      volumeTitle: '无光之城',
      volumeOrder: 2,
      context: makeLongReviewContext()
    })

    expect(prompt).toContain('第 2 卷《无光之城》')
    expect(prompt).toContain(
      '## 本卷规划\n第 2 卷《无光之城》\n卷摘要：进入被抹去的城市。'
    )
    expect(prompt).toContain('## 章节摘要：第 4 章《钟楼》\n林昼在钟楼发现青铜钥匙。')
    expect(prompt).toContain(
      '## 卷末状态切片\n- 林昼 拥有能力：听见影子低语（真实·现实；有效期不限）'
    )
    // Dropped sections are omitted from the rendered prompt.
    expect(prompt).not.toContain('## 主要角色')
    expect(prompt).not.toContain('林昼：守夜少年。')

    expect(prompt).toContain('## 输出要求')
    expect(prompt).toContain('只输出 JSON')
    expect(prompt).toContain('{"issues": []}')
    expect(prompt).toContain('severity')
    expect(prompt).toContain('category')
    expect(prompt).toContain('title')
    expect(prompt).toContain('description')
    expect(prompt).toContain('suggestion')
    expect(prompt).toContain('chapterOrder')
    expect(prompt).toContain('null')
    expect(prompt).toContain('整数')
    expect(prompt).toContain('本卷')
    expect(prompt).toContain('已定稿')
    expect(prompt).toContain('confidence')
    expect(prompt).toContain('0 到 1')
    expect(prompt).toContain('只报告问题')
    expect(prompt).toContain('不写赞美')
    expect(prompt).toContain('不阻断')
    expect(prompt).not.toContain('blocker')
    for (const severity of L1_SEVERITIES) {
      expect(prompt).toContain(severity)
    }
    for (const category of L1_CATEGORIES) {
      expect(prompt).toContain(category)
    }
  })

  it('builds the L3 prompt with included sections and strict output rules', () => {
    const prompt = buildL3ReviewPrompt({
      bookTitle: '光影纪事',
      context: makeLongReviewContext()
    })

    expect(prompt).toContain('《光影纪事》')
    expect(prompt).toContain(
      '## 本卷规划\n第 2 卷《无光之城》\n卷摘要：进入被抹去的城市。'
    )
    expect(prompt).toContain('## 章节摘要：第 4 章《钟楼》\n林昼在钟楼发现青铜钥匙。')
    expect(prompt).not.toContain('## 主要角色')
    expect(prompt).not.toContain('林昼：守夜少年。')

    expect(prompt).toContain('## 输出要求')
    expect(prompt).toContain('只输出 JSON')
    expect(prompt).toContain('{"issues": []}')
    expect(prompt).toContain('chapterOrder')
    expect(prompt).toContain('null')
    expect(prompt).toContain('整数')
    expect(prompt).toContain('全书')
    expect(prompt).toContain('已定稿')
    expect(prompt).toContain('confidence')
    expect(prompt).toContain('0 到 1')
    expect(prompt).toContain('只报告问题')
    expect(prompt).toContain('不写赞美')
    expect(prompt).toContain('不阻断')
    expect(prompt).not.toContain('blocker')
    for (const severity of L1_SEVERITIES) {
      expect(prompt).toContain(severity)
    }
    for (const category of L1_CATEGORIES) {
      expect(prompt).toContain(category)
    }
  })

  it('L2_REVIEW_SYSTEM mirrors LongReviewIssuePayloadSchema and stays advisory', () => {
    for (const severity of L1_SEVERITIES) {
      expect(L2_REVIEW_SYSTEM).toContain(severity)
    }
    // L2 never uses the L0-only blocker severity.
    expect(L2_REVIEW_SYSTEM).not.toContain('blocker')
    for (const category of L1_CATEGORIES) {
      expect(L2_REVIEW_SYSTEM).toContain(category)
    }

    expect(L2_REVIEW_SYSTEM).toContain('"issues"')
    expect(L2_REVIEW_SYSTEM).toContain('title')
    expect(L2_REVIEW_SYSTEM).toContain('description')
    expect(L2_REVIEW_SYSTEM).toContain('suggestion')
    expect(L2_REVIEW_SYSTEM).toContain('chapterOrder')
    expect(L2_REVIEW_SYSTEM).not.toContain('anchorQuote')
    expect(L2_REVIEW_SYSTEM).toContain('null')
    expect(L2_REVIEW_SYSTEM).toContain('整数')
    expect(L2_REVIEW_SYSTEM).toContain('已定稿')
    expect(L2_REVIEW_SYSTEM).toContain('confidence')
    expect(L2_REVIEW_SYSTEM).toContain('0 到 1')
    expect(L2_REVIEW_SYSTEM).toContain('只报告问题')
    expect(L2_REVIEW_SYSTEM).toContain('不写赞美')
    expect(L2_REVIEW_SYSTEM).toContain('不阻断')
    expect(L2_REVIEW_SYSTEM).toContain('只输出 JSON')
    expect(L2_REVIEW_SYSTEM).toContain('中文')
    expect(L2_REVIEW_SYSTEM).toContain('章节正文')
  })

  it('L2_REVIEW_SYSTEM documents the volume-level review focus', () => {
    for (const term of [
      '节奏',
      '人物弧',
      '支线',
      '伏笔',
      '卷规划',
      '锚点',
      '连续性'
    ]) {
      expect(L2_REVIEW_SYSTEM).toContain(term)
    }
  })

  it('L3_REVIEW_SYSTEM mirrors LongReviewIssuePayloadSchema and stays advisory', () => {
    for (const severity of L1_SEVERITIES) {
      expect(L3_REVIEW_SYSTEM).toContain(severity)
    }
    expect(L3_REVIEW_SYSTEM).not.toContain('blocker')
    for (const category of L1_CATEGORIES) {
      expect(L3_REVIEW_SYSTEM).toContain(category)
    }

    expect(L3_REVIEW_SYSTEM).toContain('"issues"')
    expect(L3_REVIEW_SYSTEM).toContain('title')
    expect(L3_REVIEW_SYSTEM).toContain('description')
    expect(L3_REVIEW_SYSTEM).toContain('suggestion')
    expect(L3_REVIEW_SYSTEM).toContain('chapterOrder')
    expect(L3_REVIEW_SYSTEM).not.toContain('anchorQuote')
    expect(L3_REVIEW_SYSTEM).toContain('null')
    expect(L3_REVIEW_SYSTEM).toContain('整数')
    expect(L3_REVIEW_SYSTEM).toContain('已定稿')
    expect(L3_REVIEW_SYSTEM).toContain('confidence')
    expect(L3_REVIEW_SYSTEM).toContain('0 到 1')
    expect(L3_REVIEW_SYSTEM).toContain('只报告问题')
    expect(L3_REVIEW_SYSTEM).toContain('不写赞美')
    expect(L3_REVIEW_SYSTEM).toContain('不阻断')
    expect(L3_REVIEW_SYSTEM).toContain('只输出 JSON')
    expect(L3_REVIEW_SYSTEM).toContain('中文')
    expect(L3_REVIEW_SYSTEM).toContain('章节正文')
  })

  it('L3_REVIEW_SYSTEM documents the book-level review focus', () => {
    for (const term of [
      '全局逻辑',
      '主题',
      '长线弧',
      '跨卷矛盾',
      '线索',
      '遗漏',
      '重复',
      '结局',
      '原创性'
    ]) {
      expect(L3_REVIEW_SYSTEM).toContain(term)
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

describe('Story Doctor prompts', () => {
  function makeStoryDoctorContext(): StoryDoctorContext {
    const sections: StoryDoctorContext['sections'] = [
      {
        id: 'author-message',
        label: '作者的话',
        content: '把林昼的能力改为听见影低语。'
      },
      {
        id: 'entities',
        label: '实体列表',
        content: '- hero-id｜林昼（character）'
      },
      {
        id: 'chapters',
        label: '已定稿章节',
        content: '- 第 1 章《雨夜》（id：chapter-1）'
      },
      {
        id: 'facts',
        label: '当前有效事实',
        content:
          '- [fact-1] 林昼 拥有能力：听见影子说话（真实·现实；第 1 章《雨夜》；有效期不限）'
      }
    ]
    return {
      sections,
      text: sections
        .map((section) => `## ${section.label}\n${section.content}`)
        .join('\n\n'),
      includedFactIds: ['fact-1'],
      omittedFacts: 0
    }
  }

  it('defines the Story Doctor prompt version', () => {
    expect(STORY_DOCTOR_PROMPT_VERSION_ID).toBe('story.doctor.v1')
  })

  it('STORY_DOCTOR_SYSTEM covers ledger-only scope, actions, IDs, and strict JSON', () => {
    expect(STORY_DOCTOR_SYSTEM).toContain('故事医生')
    expect(STORY_DOCTOR_SYSTEM).toContain('事实账本')
    expect(STORY_DOCTOR_SYSTEM).toContain('不改写')
    expect(STORY_DOCTOR_SYSTEM).toContain('章节正文')
    expect(STORY_DOCTOR_SYSTEM).toContain('摘要')
    expect(STORY_DOCTOR_SYSTEM).toContain('不能修改')

    for (const action of ['suppress', 'replace', 'assert']) {
      expect(STORY_DOCTOR_SYSTEM).toContain(action)
    }
    expect(STORY_DOCTOR_SYSTEM).toContain('移除')
    expect(STORY_DOCTOR_SYSTEM).toContain('纠正')
    expect(STORY_DOCTOR_SYSTEM).toContain('补充')

    for (const key of [
      '"interpretation"',
      '"corrections"',
      '"action"',
      '"chapterId"',
      '"factId"',
      '"patch"',
      '"assertion"',
      '"reason"',
      '"explanation"',
      '"confidence"',
      '"subjectId"',
      '"predicate"',
      '"objectId"',
      '"value"',
      '"truthStatus"',
      '"narrativeMode"'
    ]) {
      expect(STORY_DOCTOR_SYSTEM).toContain(key)
    }

    expect(STORY_DOCTOR_SYSTEM).toContain('不能为空')
    expect(STORY_DOCTOR_SYSTEM).toContain('已定稿章节')
    expect(STORY_DOCTOR_SYSTEM).toContain('当前有效事实')
    expect(STORY_DOCTOR_SYSTEM).toContain('实体列表')
    expect(STORY_DOCTOR_SYSTEM).toContain('只能引用')
    expect(STORY_DOCTOR_SYSTEM).toContain('不得发明')
    expect(STORY_DOCTOR_SYSTEM).toContain('最多 8 条')
    expect(STORY_DOCTOR_SYSTEM).toContain('"corrections": []')
    expect(STORY_DOCTOR_SYSTEM).toContain('只输出 JSON')
    expect(STORY_DOCTOR_SYSTEM).toContain('Markdown')
    expect(STORY_DOCTOR_SYSTEM).toContain('不写赞美')
    expect(STORY_DOCTOR_SYSTEM).toContain('0 到 1')
    expect(STORY_DOCTOR_SYSTEM).toContain('中文')
    expect(STORY_DOCTOR_SYSTEM).toContain('objectId')
    expect(STORY_DOCTOR_SYSTEM).toContain('truthStatus')
    expect(STORY_DOCTOR_SYSTEM).toContain('narrativeMode')

    for (const predicate of FACT_PREDICATES) {
      expect(STORY_DOCTOR_SYSTEM).toContain(predicate)
    }
    for (const truth of TRUTH_STATUSES) {
      expect(STORY_DOCTOR_SYSTEM).toContain(truth)
    }
    for (const mode of NARRATIVE_MODES) {
      expect(STORY_DOCTOR_SYSTEM).toContain(mode)
    }
  })

  it('STORY_DOCTOR_SYSTEM states schema caps, patch/assertion split, and canon chapter mapping', () => {
    expect(STORY_DOCTOR_SYSTEM).toContain('最多 2000 字')
    expect(STORY_DOCTOR_SYSTEM).toContain('最多 1000 字')
    expect(STORY_DOCTOR_SYSTEM).toContain('最多 8 条')
    expect(STORY_DOCTOR_SYSTEM).toContain('patch 只能包含 objectId、value、truthStatus、narrativeMode')
    expect(STORY_DOCTOR_SYSTEM).toContain('assertion 必须包含 subjectId 与 predicate')
    expect(STORY_DOCTOR_SYSTEM).toContain(
      '“当前有效事实”中的每条事实都断言于某个已列出的已定稿章节'
    )
    expect(STORY_DOCTOR_SYSTEM).toContain('不能出现在 patch 中')
    expect(STORY_DOCTOR_SYSTEM).not.toContain('未关联章节')
    expect(STORY_DOCTOR_SYSTEM).not.toContain('选择上下文中合适且列出的已定稿章节')
    expect(STORY_DOCTOR_SYSTEM).not.toContain('若目标事实未关联章节')
  })

  it('buildStoryDoctorPrompt includes context text and strict output requirements', () => {
    const context = makeStoryDoctorContext()
    const prompt = buildStoryDoctorPrompt({ context })

    expect(prompt.startsWith(context.text)).toBe(true)
    expect(prompt).toContain(
      '## 当前有效事实\n- [fact-1] 林昼 拥有能力：听见影子说话（真实·现实；第 1 章《雨夜》；有效期不限）'
    )
    expect(prompt).toContain('## 输出要求')
    expect(prompt).toContain('只输出 JSON')
    expect(prompt).toContain('"interpretation"')
    expect(prompt).toContain('"corrections"')
    expect(prompt).toContain('"corrections": []')
    expect(prompt).toContain('1–8')
    expect(prompt).toContain('chapterId')
    expect(prompt).toContain('factId')
    expect(prompt).toContain('patch')
    expect(prompt).toContain('assertion')
    expect(prompt).toContain('suppress')
    expect(prompt).toContain('replace')
    expect(prompt).toContain('assert')
    expect(prompt).toContain('只能使用上下文中列出的 id')
    expect(prompt).toContain('不改写章节正文或摘要')
    expect(prompt).toContain('Markdown')
    expect(prompt).toContain('confidence')
    expect(prompt).toContain('0 到 1')
    expect(prompt).toContain('最多 2000 字')
    expect(prompt).toContain('最多 1000 字')
    expect(prompt).toContain('最多 8 条')
    expect(prompt).toContain(
      'patch 只能包含 objectId、value、truthStatus、narrativeMode；assertion 必须包含 subjectId 与 predicate'
    )
    expect(prompt).toContain('每条事实都断言于“已定稿章节”中列出的某章')
    expect(prompt).not.toContain('未关联章节')
  })

  it('buildStoryDoctorPrompt is deterministic', () => {
    const context = makeStoryDoctorContext()
    expect(buildStoryDoctorPrompt({ context })).toBe(
      buildStoryDoctorPrompt({ context })
    )
  })
})

describe('buildBudgetedL1ReviewPrompt', () => {
  function budgetInput(overrides: Partial<L1ReviewPromptInput> = {}): L1ReviewPromptInput {
    return {
      chapter: { order: 3, title: '第三章 钟楼', content },
      plan,
      anchors: [makeAnchor()],
      entities,
      stateSlice,
      recentSummaries,
      rubric: L1_REVIEW_RUBRIC,
      styleProfile: makeStyleProfile(),
      ...overrides
    }
  }

  const noDrops = {
    recentSummaries: 0,
    foreshadows: 0,
    claims: 0,
    knowledge: 0,
    worldFacts: 0,
    anchors: 0,
    styleProfile: false
  }

  const emptyDroppedItems = {
    recentSummaries: [],
    foreshadows: [],
    claims: [],
    knowledge: [],
    worldFacts: [],
    anchors: []
  }

  const longSummaries: RecentChapterSummary[] = [1, 2, 3].map((n) => ({
    chapterId: `chapter-${n}`,
    chapterOrder: n,
    chapterTitle: `第${n}章`,
    content: `摘要${n}：${'远'.repeat(200)}`
  }))

  it('returns the untouched full prompt when within budget and falls back on invalid budgets', () => {
    const input = budgetInput()
    const full = buildL1ReviewPrompt(input)
    expect(L1_REVIEW_CONTEXT_BUDGET_TOKENS).toBe(16_000)

    const result = buildBudgetedL1ReviewPrompt(input)
    expect(result).toEqual({
      prompt: full,
      estimatedTokens: estimateTokens(full),
      budgetTokens: L1_REVIEW_CONTEXT_BUDGET_TOKENS,
      dropped: noDrops,
      droppedItems: emptyDroppedItems
    })
    // Exact boundary: equal to the estimate still fits without trimming.
    expect(buildBudgetedL1ReviewPrompt(input, estimateTokens(full))).toEqual({
      ...result,
      budgetTokens: estimateTokens(full)
    })
    expect(buildBudgetedL1ReviewPrompt(input, estimateTokens(full) - 1).prompt).not.toBe(full)

    for (const invalid of [Number.NaN, -5, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const fallback = buildBudgetedL1ReviewPrompt(input, invalid)
      expect(fallback.budgetTokens).toBe(L1_REVIEW_CONTEXT_BUDGET_TOKENS)
      expect(fallback.prompt).toBe(full)
    }
    expect(buildBudgetedL1ReviewPrompt(input, 9.9).budgetTokens).toBe(9)
    expect(buildBudgetedL1ReviewPrompt(input).prompt).toBe(buildBudgetedL1ReviewPrompt(input).prompt)
  })

  it('drops the oldest recent summaries first and keeps the nearest ones', () => {
    const input = budgetInput({ recentSummaries: longSummaries })
    const full = buildL1ReviewPrompt(input)
    const afterOne = buildL1ReviewPrompt({ ...input, recentSummaries: longSummaries.slice(1) })
    const budget = estimateTokens(afterOne)
    expect(budget).toBeLessThan(estimateTokens(full))

    const result = buildBudgetedL1ReviewPrompt(input, budget)
    expect(result.prompt).toBe(afterOne)
    expect(result.estimatedTokens).toBe(budget)
    expect(result.dropped).toEqual({ ...noDrops, recentSummaries: 1 })
    expect(result.droppedItems).toEqual({
      ...emptyDroppedItems,
      recentSummaries: ['第 1 章《第1章》']
    })
    expect(result.prompt).not.toContain('摘要1：')
    expect(result.prompt).toContain('摘要2：')
    expect(result.prompt).toContain('摘要3：')
    expect(result.prompt).not.toContain('已省略')
  })

  it('drops all summaries before touching foreshadows, then stops once it fits', () => {
    const longForeshadows = [1, 2].map((n) => ({
      ...stateSlice.foreshadows[0]!,
      id: `foreshadow-${n}`,
      title: `伏笔${n}`,
      description: `${'伏'.repeat(150)}`
    }))
    const input = budgetInput({
      recentSummaries: longSummaries,
      stateSlice: { ...stateSlice, foreshadows: longForeshadows }
    })
    const afterDrop = buildL1ReviewPrompt({
      ...input,
      recentSummaries: [],
      stateSlice: { ...input.stateSlice, foreshadows: [] }
    })
    const budget = estimateTokens(afterDrop)

    const result = buildBudgetedL1ReviewPrompt(input, budget)
    expect(result.estimatedTokens).toBeLessThanOrEqual(budget)
    expect(result.dropped).toEqual({ ...noDrops, recentSummaries: 3, foreshadows: 2 })
    expect(result.droppedItems).toEqual({
      ...emptyDroppedItems,
      recentSummaries: ['第 1 章《第1章》', '第 2 章《第2章》', '第 3 章《第3章》'],
      foreshadows: ['伏笔1', '伏笔2']
    })
    expect(result.prompt).not.toContain('摘要1：')
    expect(result.prompt).not.toContain('伏笔1')
    expect(result.prompt).not.toContain('伏笔2')
    expect(result.prompt).not.toContain('无近章摘要')
    expect(result.prompt).not.toContain('无伏笔记录')
    expect(result.prompt).toContain('被抹去的王国真相')
    expect(result.prompt).toContain('影拥有王国记忆')
    expect(result.prompt).toContain('听见影子说话')
    expect(result.prompt).toContain('雨夜初遇')
    expect(result.prompt.match(/已省略/g)).toHaveLength(2)
  })

  it('records only the dropped tail entries of a partially trimmed category in original order', () => {
    const facts = [1, 2, 3].map((n) => ({
      ...stateSlice.worldFacts[0]!,
      id: `fact-${n}`,
      value: `事实${n}`
    }))
    const input = budgetInput({
      recentSummaries: [],
      anchors: [],
      styleProfile: null,
      stateSlice: { ...stateSlice, claims: [], knowledge: [], foreshadows: [], worldFacts: facts }
    })

    const keepLeadingTwo = buildL1ReviewPrompt({
      ...input,
      stateSlice: { ...input.stateSlice, worldFacts: facts.slice(0, 2) }
    })
    const dropOne = buildBudgetedL1ReviewPrompt(input, estimateTokens(keepLeadingTwo))
    expect(dropOne.prompt).toBe(keepLeadingTwo)
    expect(dropOne.dropped).toEqual({ ...noDrops, worldFacts: 1 })
    expect(dropOne.droppedItems).toEqual({
      ...emptyDroppedItems,
      worldFacts: ['主体：林昼（hero-id）；谓词：has_ability；对象：无；值：事实3']
    })
    expect(dropOne.prompt).toContain('事实1')
    expect(dropOne.prompt).toContain('事实2')
    expect(dropOne.prompt).not.toContain('事实3')

    const keepLeadingOne = buildL1ReviewPrompt({
      ...input,
      stateSlice: { ...input.stateSlice, worldFacts: facts.slice(0, 1) }
    })
    const dropTwo = buildBudgetedL1ReviewPrompt(input, estimateTokens(keepLeadingOne))
    expect(dropTwo.prompt).toBe(keepLeadingOne)
    expect(dropTwo.dropped).toEqual({ ...noDrops, worldFacts: 2 })
    expect(dropTwo.droppedItems).toEqual({
      ...emptyDroppedItems,
      worldFacts: [
        '主体：林昼（hero-id）；谓词：has_ability；对象：无；值：事实2',
        '主体：林昼（hero-id）；谓词：has_ability；对象：无；值：事实3'
      ]
    })
    expect(dropTwo.prompt).toContain('事实1')
    expect(dropTwo.prompt).not.toContain('事实2')
    expect(dropTwo.prompt).not.toContain('事实3')
  })

  it('drops the style profile section before world facts and anchors', () => {
    const input = budgetInput({
      recentSummaries: [],
      anchors: [makeAnchor(), makeAnchor({ id: 'anchor-2', title: '中段转折' })],
      stateSlice: { ...stateSlice, claims: [], knowledge: [], foreshadows: [] },
      styleProfile: makeStyleProfile({ sampleText: '风'.repeat(300) })
    })
    const withoutStyle = { ...input, styleProfile: null }
    const budget = estimateTokens(buildL1ReviewPrompt(withoutStyle))
    expect(budget).toBeLessThan(estimateTokens(buildL1ReviewPrompt(input)))

    const result = buildBudgetedL1ReviewPrompt(input, budget)
    expect(result.prompt).toBe(buildL1ReviewPrompt(withoutStyle))
    expect(result.dropped).toEqual({ ...noDrops, styleProfile: true })
    expect(result.droppedItems).toEqual(emptyDroppedItems)
    expect(result.prompt).not.toContain('## 文风档案与禁用表达')
    expect(result.prompt).toContain('雨夜初遇')
    expect(result.prompt).toContain('中段转折')
    expect(result.prompt).toContain('听见影子说话')
  })

  it('drops all trimmable context for a tiny budget but keeps the chapter body, plan, rubric, and output rules', () => {
    const input = budgetInput()
    const result = buildBudgetedL1ReviewPrompt(input, 1)
    expect(result.budgetTokens).toBe(1)
    expect(result.estimatedTokens).toBeGreaterThan(1)
    expect(result.dropped).toEqual({
      recentSummaries: 2,
      foreshadows: 1,
      claims: 1,
      knowledge: 1,
      worldFacts: 1,
      anchors: 1,
      styleProfile: true
    })
    expect(result.droppedItems).toEqual({
      recentSummaries: ['第 1 章《第一章 雨夜》', '第 2 章《第二章 无光之城》'],
      foreshadows: ['青铜钥匙的秘密'],
      claims: ['主体：影（shadow-id）；谓词：knows；对象：无；值：被抹去的王国真相'],
      knowledge: ['角色：林昼（hero-id）；目标：影（shadow-id）；内容：影拥有王国记忆'],
      worldFacts: ['主体：林昼（hero-id）；谓词：has_ability；对象：无；值：听见影子说话'],
      anchors: ['雨夜初遇']
    })
    expect(result.prompt).toContain(content)
    expect(result.prompt).toContain(plan.title)
    expect(result.prompt).toContain(plan.summary)
    for (const beat of plan.beats) {
      expect(result.prompt).toContain(beat)
    }
    expect(result.prompt).toContain(L1_REVIEW_RUBRIC)
    expect(result.prompt).toContain('只输出 JSON')
    expect(result.prompt).not.toContain('## 文风档案与禁用表达')
    expect(result.prompt).not.toContain('雨夜初遇')
    expect(result.prompt).not.toContain('第一章 雨夜')
    expect(result.prompt).not.toContain('钥匙将在后续开启无光之城')
    expect(result.prompt.match(/已省略/g)).toHaveLength(6)
    for (const marker of [
      '无已批准锚点',
      '无近章摘要',
      '无已确认的世界事实',
      '无传闻或不确定信息',
      '无角色认知记录',
      '无伏笔记录'
    ]) {
      expect(result.prompt).not.toContain(marker)
    }
  })

  it('leaves already-empty sections with their normal empty markers', () => {
    const emptyInput: L1ReviewPromptInput = {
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

    const result = buildBudgetedL1ReviewPrompt(emptyInput, 1)
    expect(result.prompt).toBe(buildL1ReviewPrompt(emptyInput))
    expect(result.dropped).toEqual(noDrops)
    expect(result.droppedItems).toEqual(emptyDroppedItems)
    expect(result.prompt).not.toContain('已省略')
    expect(result.prompt).toContain('无已批准锚点')
    expect(result.prompt).toContain('无近章摘要')
    expect(result.prompt).toContain('无已确认的世界事实')
    expect(result.prompt).toContain('无伏笔记录')
  })
})
