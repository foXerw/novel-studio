import { describe, expect, it } from 'vitest'
import { estimateTokens } from '../ai/tokens'
import {
  L2_CONTEXT_BUDGET_TOKENS,
  L3_CONTEXT_BUDGET_TOKENS,
  buildBookReviewContext,
  buildVolumeReviewContext,
  type LongReviewChapterInfo,
  type LongReviewEntityInfo,
  type LongReviewFactInfo,
  type LongReviewForeshadowInfo,
  type LongReviewVolumeInfo,
  type VolumeReviewContextInput
} from './longReviewContext'

function makeChapter(overrides: Partial<LongReviewChapterInfo> = {}): LongReviewChapterInfo {
  return {
    id: 'chapter-1',
    order: 1,
    title: '雨夜',
    status: 'canon',
    summary: '林昼在雨夜听见影说话。',
    stale: false,
    planTitle: '雨夜初遇',
    planSummary: '林昼遇见影。',
    planBeats: ['雨夜相遇', '影子开口'],
    ...overrides
  }
}

function makeVolume(overrides: Partial<LongReviewVolumeInfo> = {}): LongReviewVolumeInfo {
  return {
    id: 'volume-1',
    title: '无光之城',
    order: 1,
    summary: '林昼进入被抹去的城市。',
    chapters: [makeChapter()],
    ...overrides
  }
}

function makeFact(overrides: Partial<LongReviewFactInfo> = {}): LongReviewFactInfo {
  return {
    subjectId: 'hero-id',
    predicate: 'has_ability',
    objectId: null,
    value: '听见影子低语',
    truthStatus: 'true',
    narrativeMode: 'reality',
    validFromTick: null,
    validToTick: null,
    quote: '影子低语。',
    revealedInOrder: 1,
    ...overrides
  }
}

function makeForeshadow(
  overrides: Partial<LongReviewForeshadowInfo> = {}
): LongReviewForeshadowInfo {
  return {
    title: '青铜钥匙',
    description: '钥匙能开启无光之城。',
    status: 'open',
    plantedInOrder: 1,
    dueByOrder: 5,
    importance: 'high',
    ...overrides
  }
}

function makeEntity(overrides: Partial<LongReviewEntityInfo> = {}): LongReviewEntityInfo {
  return {
    id: 'hero-id',
    name: '林昼',
    type: 'character',
    summary: '守夜少年，能听见影子说话。',
    ...overrides
  }
}

function volumeInput(overrides: Partial<VolumeReviewContextInput> = {}): VolumeReviewContextInput {
  const chapters = [
    makeChapter({
      id: 'c4',
      order: 7,
      title: '待修复',
      status: 'canon',
      summary: '第七章摘要：待修复。',
      stale: true,
      planTitle: '计划：待修复',
      planSummary: '计划摘要：待修复章节。',
      planBeats: ['修复节拍']
    }),
    makeChapter({
      id: 'c1',
      order: 4,
      title: '钟楼',
      status: 'canon',
      summary: '第四章摘要：钟楼秘密。',
      stale: false,
      planTitle: '计划：钟楼',
      planSummary: '计划摘要：钟楼发现钥匙。',
      planBeats: ['抵达钟楼', '钥匙发光']
    }),
    makeChapter({
      id: 'c3',
      order: 6,
      title: '未定稿',
      status: 'drafting',
      summary: '不应注入的草稿摘要。',
      stale: true,
      planTitle: '计划：草稿',
      planSummary: '计划摘要：草稿章节。',
      planBeats: ['草稿节拍']
    }),
    makeChapter({
      id: 'c2',
      order: 5,
      title: '空摘要',
      status: 'canon',
      summary: '   ',
      stale: false,
      planTitle: null,
      planSummary: null,
      planBeats: []
    })
  ]
  return {
    projectTitle: '光影纪事',
    volume: {
      id: 'volume-2',
      title: '无光之城',
      order: 2,
      summary: '本卷摘要：进入无光之城。',
      chapters
    },
    facts: [
      makeFact({
        subjectId: null,
        predicate: 'located_at',
        objectId: 'city-id',
        value: null,
        truthStatus: 'true',
        narrativeMode: 'reality',
        validFromTick: null,
        validToTick: null
      }),
      makeFact({
        subjectId: 'hero-id',
        predicate: 'has_ability',
        objectId: null,
        value: '听见影子低语',
        truthStatus: 'true',
        narrativeMode: 'reality',
        validFromTick: 10,
        validToTick: 20
      }),
      makeFact({
        subjectId: 'shadow-id',
        predicate: 'owns',
        objectId: 'unknown-id',
        value: null,
        truthStatus: 'belief',
        narrativeMode: 'dream',
        validFromTick: 3,
        validToTick: null
      }),
      makeFact({
        subjectId: 'hero-id',
        predicate: 'status',
        objectId: null,
        value: '警觉',
        truthStatus: 'true',
        narrativeMode: 'reality',
        validFromTick: null,
        validToTick: 8
      })
    ],
    foreshadows: [
      makeForeshadow(),
      makeForeshadow({
        title: '无名低语',
        description: null,
        status: 'open',
        plantedInOrder: null,
        dueByOrder: null,
        importance: 'low'
      }),
      makeForeshadow({
        title: '已经回收的伏笔',
        status: 'resolved'
      })
    ],
    entities: [
      makeEntity(),
      makeEntity({
        id: 'shadow-id',
        name: '影',
        summary: '寄居在影子里的存在。'
      }),
      makeEntity({
        id: 'city-id',
        name: '无光之城',
        type: 'location',
        summary: '被抹去的城市。'
      }),
      makeEntity({
        id: 'ghost-id',
        name: '无面者',
        type: 'character',
        summary: '   '
      })
    ],
    ...overrides
  }
}

function sectionMap(
  context: ReturnType<typeof buildVolumeReviewContext>
): Map<string, (typeof context.sections)[number]> {
  return new Map(context.sections.map((section) => [section.id, section]))
}

describe('long review context constants', () => {
  it('exposes the default L2 and L3 context budgets', () => {
    expect(L2_CONTEXT_BUDGET_TOKENS).toBe(12000)
    expect(L3_CONTEXT_BUDGET_TOKENS).toBe(16000)
  })
})

describe('buildVolumeReviewContext', () => {
  it('assembles sections in documented order with labels and content', () => {
    const context = buildVolumeReviewContext(volumeInput())

    expect(context.budgetTokens).toBe(L2_CONTEXT_BUDGET_TOKENS)
    expect(context.droppedFor).toEqual([])
    expect(context.sections.map((section) => section.id)).toEqual([
      'volume-plan',
      'stale-note',
      'summary:c1',
      'summary:c4',
      'characters',
      'foreshadows',
      'state-facts'
    ])
    expect(context.sections.map((section) => section.label)).toEqual([
      '本卷规划',
      '一致性提示',
      '章节摘要：第 4 章《钟楼》',
      '章节摘要：第 7 章《待修复》',
      '主要角色',
      '未回收伏笔',
      '卷末状态切片'
    ])
    expect(context.totalEstimatedTokens).toBe(
      context.sections.reduce((sum, section) => sum + section.estimatedTokens, 0)
    )
    for (const section of context.sections) {
      expect(section.estimatedTokens).toBe(estimateTokens(section.content))
      expect(section.included).toBe(true)
    }

    const sections = sectionMap(context)
    const plan = sections.get('volume-plan')!.content
    expect(plan).toContain('光影纪事')
    expect(plan).toContain('第 2 卷《无光之城》')
    expect(plan).toContain('本卷摘要：进入无光之城。')
    expect(plan).toContain('第 4 章《钟楼》')
    expect(plan).toContain('计划：钟楼')
    expect(plan).toContain('计划摘要：钟楼发现钥匙。')
    expect(plan).toContain('抵达钟楼')
    expect(plan).toContain('钥匙发光')
    expect(plan).toContain('第 5 章《空摘要》')
    expect(plan).toContain('第 6 章《未定稿》')
    expect(plan).toContain('第 7 章《待修复》')
    expect(plan).toContain('计划摘要：待修复章节。')
    expect(plan.indexOf('第 4 章《钟楼》')).toBeLessThan(plan.indexOf('第 7 章《待修复》'))

    expect(sections.get('stale-note')!.content).toBe(
      '本卷存在 1 个待修复章节，其中摘要与事实可能已过时，请将相关内容视为待核实。'
    )

    // Summaries are canon-only, non-empty, and ordered by chapter order.
    expect(sections.get('summary:c1')!.content).toBe('第四章摘要：钟楼秘密。')
    expect(sections.get('summary:c4')!.content).toBe('第七章摘要：待修复。')
    expect(context.sections.some((section) => section.id === 'summary:c2')).toBe(false)
    expect(context.sections.some((section) => section.id === 'summary:c3')).toBe(false)
    const serialized = JSON.stringify(context)
    expect(serialized).not.toContain('不应注入的草稿摘要。')

    // Characters: only character entities with a non-empty summary, name：summary.
    const characters = sections.get('characters')!.content.split('\n')
    expect(characters).toEqual([
      '林昼：守夜少年，能听见影子说话。',
      '影：寄居在影子里的存在。'
    ])

    const foreshadows = sections.get('foreshadows')!.content
    expect(foreshadows).toContain(
      '- 青铜钥匙（埋设：第1章；应于：第5章；重要度：重要；钥匙能开启无光之城。）'
    )
    expect(foreshadows).toContain(
      '- 无名低语（埋设：未知；应于：未指定；重要度：次要；无）'
    )
    expect(foreshadows).not.toContain('已经回收的伏笔')

    const facts = sections.get('state-facts')!.content.split('\n')
    expect(facts).toEqual([
      '- 世界 位于：无光之城（真实·现实；有效期不限）',
      '- 林昼 拥有能力：听见影子低语（真实·现实；故事时间 10–20（含起点，不含终点））',
      '- 影 持有：unknown-id（信念·梦境；故事时间 3 起）',
      '- 林昼 身份/状态：警觉（真实·现实；故事时间 8 前（不含））'
    ])
  })

  it('orders chapters and summaries ascending regardless of input order and is deterministic', () => {
    const input = volumeInput()
    const first = buildVolumeReviewContext(input)
    const second = buildVolumeReviewContext(input)
    expect(second).toEqual(first)

    const summaryIds = first.sections
      .filter((section) => section.id.startsWith('summary:'))
      .map((section) => section.id)
    expect(summaryIds).toEqual(['summary:c1', 'summary:c4'])
  })

  it('includes the stale note only when a canon chapter is stale, with the canon stale count', () => {
    const draftingOnlyStale = buildVolumeReviewContext(
      volumeInput({
        volume: {
          id: 'volume-1',
          title: '无光之城',
          order: 1,
          summary: null,
          chapters: [
            makeChapter({ id: 'draft', status: 'drafting', stale: true }),
            makeChapter({ id: 'canon-ok', status: 'canon', stale: false })
          ]
        }
      })
    )
    expect(draftingOnlyStale.sections.some((section) => section.id === 'stale-note')).toBe(false)

    const twoCanonStale = buildVolumeReviewContext(
      volumeInput({
        volume: {
          id: 'volume-1',
          title: '无光之城',
          order: 1,
          summary: null,
          chapters: [
            makeChapter({ id: 'stale-1', order: 1, status: 'canon', stale: true }),
            makeChapter({ id: 'stale-2', order: 2, status: 'canon', stale: true }),
            makeChapter({ id: 'draft', order: 3, status: 'drafting', stale: true }),
            makeChapter({ id: 'ok', order: 4, status: 'canon', stale: false })
          ]
        }
      })
    )
    const note = twoCanonStale.sections.find((section) => section.id === 'stale-note')
    expect(note?.label).toBe('一致性提示')
    expect(note?.content).toBe(
      '本卷存在 2 个待修复章节，其中摘要与事实可能已过时，请将相关内容视为待核实。'
    )
  })

  it('omits empty sections for empty inputs', () => {
    const context = buildVolumeReviewContext({
      projectTitle: '空书',
      volume: { id: 'v', title: '空卷', order: 1, summary: null, chapters: [] },
      facts: [],
      foreshadows: [],
      entities: []
    })

    expect(context.sections.map((section) => section.id)).toEqual(['volume-plan'])
    expect(context.sections[0]!.label).toBe('本卷规划')
    expect(context.sections[0]!.content).toContain('空书')
    expect(context.sections[0]!.content).toContain('第 1 卷《空卷》')
    expect(context.droppedFor).toEqual([])
    expect(context.budgetTokens).toBe(L2_CONTEXT_BUDGET_TOKENS)
    expect(context.totalEstimatedTokens).toBe(estimateTokens(context.sections[0]!.content))
  })

  it('drops oldest summaries first, then characters, foreshadows, and state facts', () => {
    const full = buildVolumeReviewContext(volumeInput({ budgetTokens: 1_000_000 }))
    const byId = new Map(full.sections.map((section) => [section.id, section.estimatedTokens]))
    const summaryLabels = full.sections
      .filter((section) => section.id.startsWith('summary:'))
      .map((section) => section.label)
    const mandatoryTokens = byId.get('volume-plan')! + byId.get('stale-note')!

    // Dropping only the oldest summary is enough.
    const dropOneBudget =
      full.totalEstimatedTokens - byId.get('summary:c1')!
    const dropOne = buildVolumeReviewContext(
      volumeInput({ budgetTokens: dropOneBudget })
    )
    expect(dropOne.droppedFor).toEqual([summaryLabels[0]])
    expect(dropOne.sections.find((section) => section.id === 'summary:c1')?.included).toBe(false)
    expect(dropOne.sections.find((section) => section.id === 'summary:c4')?.included).toBe(true)
    expect(dropOne.totalEstimatedTokens).toBe(dropOneBudget)

    // After summaries and characters are dropped, foreshadows and state facts remain.
    const keepFactsBudget =
      mandatoryTokens + byId.get('foreshadows')! + byId.get('state-facts')!
    const keepFacts = buildVolumeReviewContext(
      volumeInput({ budgetTokens: keepFactsBudget })
    )
    expect(keepFacts.droppedFor).toEqual([...summaryLabels, '主要角色'])
    expect(keepFacts.sections.find((section) => section.id === 'foreshadows')?.included).toBe(
      true
    )
    expect(keepFacts.sections.find((section) => section.id === 'state-facts')?.included).toBe(
      true
    )
    expect(keepFacts.totalEstimatedTokens).toBe(keepFactsBudget)

    // Exactly the mandatory budget drops every droppable section.
    const mandatoryOnly = buildVolumeReviewContext(
      volumeInput({ budgetTokens: mandatoryTokens })
    )
    expect(mandatoryOnly.droppedFor).toEqual([
      ...summaryLabels,
      '主要角色',
      '未回收伏笔',
      '卷末状态切片'
    ])
    expect(mandatoryOnly.sections.filter((section) => section.included).map((s) => s.id)).toEqual(
      ['volume-plan', 'stale-note']
    )
    expect(mandatoryOnly.sections.find((section) => section.id === 'volume-plan')?.included).toBe(
      true
    )
    expect(mandatoryOnly.sections.find((section) => section.id === 'stale-note')?.included).toBe(
      true
    )
    expect(mandatoryOnly.totalEstimatedTokens).toBe(mandatoryTokens)

    // Below the mandatory budget the plan/stale note stay and `预算仍超出` is appended.
    const overBudget = buildVolumeReviewContext(
      volumeInput({ budgetTokens: mandatoryTokens - 1 })
    )
    expect(overBudget.droppedFor).toEqual([
      ...summaryLabels,
      '主要角色',
      '未回收伏笔',
      '卷末状态切片',
      '预算仍超出'
    ])
    expect(overBudget.droppedFor).not.toContain('本卷规划')
    expect(overBudget.droppedFor).not.toContain('一致性提示')
    expect(overBudget.sections.filter((section) => section.included).map((s) => s.id)).toEqual([
      'volume-plan',
      'stale-note'
    ])
    expect(overBudget.totalEstimatedTokens).toBe(mandatoryTokens)
    expect(overBudget.budgetTokens).toBe(mandatoryTokens - 1)
  })
})

describe('buildBookReviewContext', () => {
  function bookInput() {
    const volumeOne = makeVolume({
      id: 'volume-1',
      order: 1,
      title: '无光之城',
      summary: null,
      chapters: [
        makeChapter({
          id: 'b7',
          order: 7,
          title: '空摘要章',
          status: 'canon',
          summary: '   ',
          stale: false,
          planTitle: '计划：空摘要',
          planSummary: '计划摘要：无摘要。',
          planBeats: []
        }),
        makeChapter({
          id: 'b6',
          order: 6,
          title: '城门',
          status: 'canon',
          summary: '第六章摘要：踏入城门。',
          stale: true,
          planTitle: '计划：城门',
          planSummary: '计划摘要：踏入无光之城。',
          planBeats: ['入城']
        })
      ]
    })
    const volumeTwo = makeVolume({
      id: 'volume-2',
      order: 2,
      title: '终卷',
      summary: '终卷摘要：光影共存。',
      chapters: [
        makeChapter({
          id: 'b9',
          order: 9,
          title: '草稿章',
          status: 'drafting',
          summary: '不应注入的草稿摘要。',
          stale: true,
          planTitle: '计划：草稿章',
          planSummary: '计划摘要：草稿章。',
          planBeats: []
        }),
        makeChapter({
          id: 'b8',
          order: 8,
          title: '钟楼',
          status: 'canon',
          summary: '第八章摘要：钟楼真相。',
          stale: true,
          planTitle: '计划：钟楼',
          planSummary: '计划摘要：钟楼真相。',
          planBeats: ['真相']
        })
      ]
    })
    return {
      projectTitle: '光影纪事',
      premise: '失忆少年与影子结盟，寻找被抹去的王国真相。',
      storyContract: {
        genre: '奇幻',
        tone: '温暖而神秘',
        themes: ['成长', '身份认同'],
        audience: '青少年',
        endingDirection: '少年接受光影共存。'
      },
      // Deliberately out of order to verify deterministic narrative ordering.
      volumes: [volumeTwo, volumeOne],
      facts: [
        makeFact({
          subjectId: null,
          predicate: 'located_at',
          objectId: 'city-id',
          value: null,
          truthStatus: 'true',
          narrativeMode: 'reality',
          validFromTick: null,
          validToTick: null
        }),
        makeFact({
          subjectId: 'hero-id',
          predicate: 'goal',
          objectId: null,
          value: '找到真相',
          truthStatus: 'claim',
          narrativeMode: 'unreliable',
          validFromTick: 3,
          validToTick: 9
        }),
        makeFact({
          subjectId: 'ghost-id',
          predicate: 'member_of',
          objectId: 'unknown-org',
          value: null,
          truthStatus: 'unknown',
          narrativeMode: 'flashback',
          validFromTick: null,
          validToTick: null
        })
      ],
      foreshadows: [
        makeForeshadow(),
        makeForeshadow({
          title: '已回收线索',
          description: '在钟楼回收。',
          status: 'resolved',
          plantedInOrder: 2,
          dueByOrder: 4,
          importance: 'medium'
        })
      ],
      entities: [
        makeEntity(),
        makeEntity({
          id: 'city-id',
          name: '无光之城',
          type: 'location',
          summary: '被抹去的城市。'
        })
      ]
    }
  }

  it('assembles book sections in documented order with labels and content', () => {
    const context = buildBookReviewContext(bookInput())

    expect(context.budgetTokens).toBe(L3_CONTEXT_BUDGET_TOKENS)
    expect(context.droppedFor).toEqual([])
    expect(context.sections.map((section) => section.id)).toEqual([
      'book-meta',
      'stale-note',
      'volumes',
      'summary:b6',
      'summary:b8',
      'foreshadows',
      'facts'
    ])
    expect(context.sections.map((section) => section.label)).toEqual([
      '全书概要',
      '一致性提示',
      '分卷规划',
      '章节摘要：第 6 章《城门》',
      '章节摘要：第 8 章《钟楼》',
      '伏笔总览',
      '事实账本概览'
    ])
    expect(context.totalEstimatedTokens).toBe(
      context.sections.reduce((sum, section) => sum + section.estimatedTokens, 0)
    )
    for (const section of context.sections) {
      expect(section.estimatedTokens).toBe(estimateTokens(section.content))
      expect(section.included).toBe(true)
    }

    const sections = sectionMap(context)
    const meta = sections.get('book-meta')!.content
    expect(meta).toContain('光影纪事')
    expect(meta).toContain('失忆少年与影子结盟，寻找被抹去的王国真相。')
    expect(meta).toContain('奇幻')
    expect(meta).toContain('温暖而神秘')
    expect(meta).toContain('成长、身份认同')
    expect(meta).toContain('青少年')
    expect(meta).toContain('少年接受光影共存。')

    expect(sections.get('stale-note')!.content).toBe(
      '全书存在 2 个待修复章节，其中摘要与事实可能已过时，请将相关内容视为待核实。'
    )

    const volumes = sections.get('volumes')!.content
    expect(volumes).toContain('第 1 卷《无光之城》')
    expect(volumes).toContain('第 2 卷《终卷》')
    expect(volumes).toContain('终卷摘要：光影共存。')
    expect(volumes.indexOf('第 1 卷《无光之城》')).toBeLessThan(
      volumes.indexOf('第 2 卷《终卷》')
    )
    expect(volumes).toContain('第 6 章《城门》')
    expect(volumes).toContain('计划摘要：踏入无光之城。')
    expect(volumes).toContain('第 7 章《空摘要章》')
    expect(volumes).toContain('第 8 章《钟楼》')
    expect(volumes).toContain('第 9 章《草稿章》')

    // Canon-only summaries in narrative order; draft summaries never enter.
    expect(sections.get('summary:b6')!.content).toBe('第六章摘要：踏入城门。')
    expect(sections.get('summary:b8')!.content).toBe('第八章摘要：钟楼真相。')
    expect(context.sections.some((section) => section.id === 'summary:b7')).toBe(false)
    expect(context.sections.some((section) => section.id === 'summary:b9')).toBe(false)
    expect(JSON.stringify(context)).not.toContain('不应注入的草稿摘要。')

    // All provided foreshadows appear with status, planted, and due info.
    const foreshadows = sections.get('foreshadows')!.content
    expect(foreshadows).toContain('青铜钥匙')
    expect(foreshadows).toContain('未回收')
    expect(foreshadows).toContain('埋设：第1章')
    expect(foreshadows).toContain('应于：第5章')
    expect(foreshadows).toContain('已回收线索')
    expect(foreshadows).toContain('已回收')
    expect(foreshadows).toContain('埋设：第2章')
    expect(foreshadows).toContain('应于：第4章')

    // Facts resolve known entity ids to names, fall back to raw ids, and map null subject to 世界.
    expect(sections.get('facts')!.content).toBe(
      [
        '- 世界 位于：无光之城（真实·现实；有效期不限）',
        '- 林昼 目标：找到真相（声称·不可靠叙述；故事时间 3–9（含起点，不含终点））',
        '- ghost-id 隶属于：unknown-org（未知·回忆；有效期不限）'
      ].join('\n')
    )
    // Book context has no characters section.
    expect(context.sections.some((section) => section.id === 'characters')).toBe(false)
  })

  it('falls back to raw fact ids when book entities are empty', () => {
    const input = bookInput()
    const context = buildBookReviewContext({ ...input, entities: [] })
    const facts = context.sections.find((section) => section.id === 'facts')?.content ?? ''
    expect(facts).toBe(
      [
        '- 世界 位于：city-id（真实·现实；有效期不限）',
        '- hero-id 目标：找到真相（声称·不可靠叙述；故事时间 3–9（含起点，不含终点））',
        '- ghost-id 隶属于：unknown-org（未知·回忆；有效期不限）'
      ].join('\n')
    )
  })

  it('omits the stale note when no canon chapter is stale', () => {
    const input = bookInput()
    const volumes = input.volumes.map((volume) => ({
      ...volume,
      chapters: volume.chapters.map((chapter) => ({ ...chapter, stale: false }))
    }))
    const context = buildBookReviewContext({ ...input, volumes })
    expect(context.sections.some((section) => section.id === 'stale-note')).toBe(false)
  })

  it('omits empty sections for empty inputs', () => {
    const context = buildBookReviewContext({
      projectTitle: '空书',
      premise: '',
      storyContract: null,
      volumes: [],
      facts: [],
      foreshadows: [],
      entities: []
    })
    expect(context.sections.map((section) => section.id)).toEqual(['book-meta'])
    expect(context.sections[0]!.label).toBe('全书概要')
    expect(context.sections[0]!.content).toContain('空书')
    expect(context.droppedFor).toEqual([])
    expect(context.budgetTokens).toBe(L3_CONTEXT_BUDGET_TOKENS)
  })

  it('drops oldest summaries first, then foreshadows, facts, and volumes last', () => {
    const full = buildBookReviewContext({ ...bookInput(), budgetTokens: 1_000_000 })
    const byId = new Map(full.sections.map((section) => [section.id, section.estimatedTokens]))
    const summaryLabels = full.sections
      .filter((section) => section.id.startsWith('summary:'))
      .map((section) => section.label)
    const mandatoryTokens = byId.get('book-meta')! + byId.get('stale-note')!

    // Dropping summaries and foreshadows keeps facts and (last) volumes.
    const keepFactsBudget =
      mandatoryTokens + byId.get('facts')! + byId.get('volumes')!
    const keepFacts = buildBookReviewContext({
      ...bookInput(),
      budgetTokens: keepFactsBudget
    })
    expect(keepFacts.droppedFor).toEqual([...summaryLabels, '伏笔总览'])
    expect(keepFacts.sections.find((section) => section.id === 'facts')?.included).toBe(true)
    expect(keepFacts.sections.find((section) => section.id === 'volumes')?.included).toBe(true)
    expect(keepFacts.totalEstimatedTokens).toBe(keepFactsBudget)

    // Exactly the mandatory budget drops every droppable section in order.
    const mandatoryOnly = buildBookReviewContext({
      ...bookInput(),
      budgetTokens: mandatoryTokens
    })
    expect(mandatoryOnly.droppedFor).toEqual([
      ...summaryLabels,
      '伏笔总览',
      '事实账本概览',
      '分卷规划'
    ])
    expect(mandatoryOnly.sections.filter((section) => section.included).map((s) => s.id)).toEqual(
      ['book-meta', 'stale-note']
    )
    expect(mandatoryOnly.totalEstimatedTokens).toBe(mandatoryTokens)

    // Below mandatory: book-meta/stale-note stay and `预算仍超出` is appended.
    const overBudget = buildBookReviewContext({
      ...bookInput(),
      budgetTokens: mandatoryTokens - 1
    })
    expect(overBudget.droppedFor).toEqual([
      ...summaryLabels,
      '伏笔总览',
      '事实账本概览',
      '分卷规划',
      '预算仍超出'
    ])
    expect(overBudget.droppedFor).not.toContain('全书概要')
    expect(overBudget.droppedFor).not.toContain('一致性提示')
    expect(overBudget.sections.filter((section) => section.included).map((s) => s.id)).toEqual([
      'book-meta',
      'stale-note'
    ])
    expect(overBudget.totalEstimatedTokens).toBe(mandatoryTokens)
  })
})
