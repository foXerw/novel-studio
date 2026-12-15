import { describe, expect, it } from 'vitest'
import { estimateTokens } from '../ai/tokens'
import type {
  StoryDoctorChapterInfo,
  StoryDoctorEntityInfo,
  StoryDoctorFactRow
} from '../repositories/storyDoctorRepository'
import {
  STORY_DOCTOR_CONTEXT_BUDGET_TOKENS,
  STORY_DOCTOR_MAX_FACTS,
  buildStoryDoctorContext
} from './storyDoctorContext'

function makeEntity(
  overrides: Partial<StoryDoctorEntityInfo> = {}
): StoryDoctorEntityInfo {
  return {
    id: 'hero-id',
    type: 'character',
    name: '林昼',
    aliases: [],
    ...overrides
  }
}

function makeChapter(
  overrides: Partial<StoryDoctorChapterInfo> = {}
): StoryDoctorChapterInfo {
  return {
    id: 'chapter-1',
    order: 1,
    title: '雨夜',
    summary: '林昼在雨夜听见影说话。',
    ...overrides
  }
}

function makeFact(overrides: Partial<StoryDoctorFactRow> = {}): StoryDoctorFactRow {
  return {
    id: 'fact-1',
    subjectId: 'hero-id',
    subjectName: '林昼',
    predicate: 'has_ability',
    objectId: null,
    objectName: null,
    value: '听见影子低语',
    truthStatus: 'true',
    narrativeMode: 'reality',
    validFromTick: null,
    validToTick: null,
    revealedInOrder: 1,
    assertedInChapterId: 'chapter-1',
    assertedChapterOrder: 1,
    assertedChapterTitle: '雨夜',
    sourceQuote: '影子低语。',
    ...overrides
  }
}

describe('buildStoryDoctorContext', () => {
  it('defines the budget and fact-count limits', () => {
    expect(STORY_DOCTOR_CONTEXT_BUDGET_TOKENS).toBe(10000)
    expect(STORY_DOCTOR_MAX_FACTS).toBe(160)
  })

  it('renders sections in fixed order with labels and trimmed author message', () => {
    const result = buildStoryDoctorContext({
      message: '  请把林昼的能力改成听见影低语。  ',
      entities: [makeEntity()],
      chapters: [makeChapter()],
      facts: [makeFact()]
    })

    expect(result.sections.map((section) => [section.id, section.label])).toEqual([
      ['author-message', '作者的话'],
      ['entities', '实体列表'],
      ['chapters', '已定稿章节'],
      ['facts', '当前有效事实']
    ])
    expect(result.sections[0]?.content).toBe('请把林昼的能力改成听见影低语。')
    expect(result.includedFactIds).toEqual(['fact-1'])
    expect(result.omittedFacts).toBe(0)
  })

  it('formats entity lines with optional aliases and preserves input order', () => {
    const result = buildStoryDoctorContext({
      message: '检查实体',
      entities: [
        makeEntity({ id: 'e2', type: 'creature', name: '影', aliases: [] }),
        makeEntity({
          id: 'e1',
          type: 'character',
          name: '林昼',
          aliases: ['阿昼', '守夜人']
        })
      ],
      chapters: [],
      facts: []
    })

    const entities = result.sections.find((section) => section.id === 'entities')
    expect(entities?.content).toBe(
      [
        '- e2｜影（creature）',
        '- e1｜林昼（character；别名：阿昼、守夜人）'
      ].join('\n')
    )
  })

  it('orders chapters by narrative order and appends non-empty summaries', () => {
    const result = buildStoryDoctorContext({
      message: '检查章节',
      entities: [],
      chapters: [
        makeChapter({
          id: 'c2',
          order: 2,
          title: '钟楼',
          summary: '  林昼在钟楼发现钥匙。  '
        }),
        makeChapter({ id: 'c3', order: 3, title: '空摘要', summary: '   ' }),
        makeChapter({ id: 'c1', order: 1, title: '雨夜', summary: null })
      ],
      facts: []
    })

    const chapters = result.sections.find((section) => section.id === 'chapters')
    expect(chapters?.content).toBe(
      [
        '- 第 1 章《雨夜》（id：c1）',
        '- 第 2 章《钟楼》（id：c2）：林昼在钟楼发现钥匙。',
        '- 第 3 章《空摘要》（id：c3）'
      ].join('\n')
    )
  })

  it('formats fact lines with world subject, object/value fallback, labels, chapter, and validity', () => {
    const result = buildStoryDoctorContext({
      message: '修正事实',
      entities: [],
      chapters: [
        makeChapter({ id: 'chapter-1', order: 1, title: '雨夜', summary: null }),
        makeChapter({ id: 'chapter-2', order: 2, title: '钟楼', summary: null }),
        makeChapter({ id: 'chapter-3', order: 3, title: '梦境', summary: null }),
        makeChapter({ id: 'chapter-4', order: 4, title: '终章', summary: null })
      ],
      facts: [
        makeFact({
          id: 'f-un',
          subjectId: null,
          subjectName: null,
          predicate: 'alive',
          objectId: null,
          objectName: null,
          value: null,
          truthStatus: 'contradicted',
          narrativeMode: 'unreliable',
          validFromTick: null,
          validToTick: 5,
          assertedInChapterId: 'chapter-4',
          assertedChapterOrder: 4,
          assertedChapterTitle: '终章'
        }),
        makeFact({
          id: 'f-object',
          subjectId: 'hero-id',
          subjectName: '林昼',
          predicate: 'relation',
          objectId: 'shadow-id',
          objectName: '影',
          value: '师徒',
          truthStatus: 'belief',
          narrativeMode: 'dream',
          validFromTick: 10,
          validToTick: null,
          assertedInChapterId: 'chapter-3',
          assertedChapterOrder: 3,
          assertedChapterTitle: '梦境',
          sourceQuote: null
        }),
        makeFact({
          id: 'f-world',
          subjectId: null,
          subjectName: null,
          predicate: 'located_at',
          objectId: null,
          objectName: null,
          value: '无光之城',
          truthStatus: 'true',
          narrativeMode: 'reality',
          validFromTick: null,
          validToTick: null,
          assertedInChapterId: 'chapter-1',
          assertedChapterOrder: 1,
          assertedChapterTitle: '雨夜',
          sourceQuote: null
        }),
        makeFact({
          id: 'f-claim',
          subjectId: 'shadow-id',
          subjectName: '影',
          predicate: 'knows',
          objectId: null,
          objectName: null,
          value: '王国真相',
          truthStatus: 'claim',
          narrativeMode: 'flashback',
          validFromTick: 10,
          validToTick: 20,
          assertedInChapterId: 'chapter-2',
          assertedChapterOrder: 2,
          assertedChapterTitle: '钟楼',
          sourceQuote: null
        })
      ]
    })

    const facts = result.sections.find((section) => section.id === 'facts')
    expect(facts?.content).toBe(
      [
        '- [f-world] 世界 位于：无光之城（真实·现实；第 1 章《雨夜》；有效期不限）',
        '- [f-claim] 影 知晓：王国真相（声称·回忆；第 2 章《钟楼》；故事时间 10–20（含起点，不含终点））',
        '- [f-object] 林昼 关系：影（信念·梦境；第 3 章《梦境》；故事时间 10 起）',
        '- [f-un] 世界 存活状态（矛盾·不可靠叙述；第 4 章《终章》；故事时间 5 前（不含））'
      ].join('\n')
    )
    expect(result.includedFactIds).toEqual(['f-world', 'f-claim', 'f-object', 'f-un'])
    expect(result.omittedFacts).toBe(0)
  })

  it('excludes facts asserted in non-canon or unassociated chapters', () => {
    const chapters = [
      makeChapter({ id: 'chapter-1', order: 1, title: '雨夜', summary: null })
    ]
    const result = buildStoryDoctorContext({
      message: '修正事实',
      entities: [],
      chapters,
      facts: [
        makeFact({
          id: 'fact-canon',
          assertedInChapterId: 'chapter-1',
          assertedChapterOrder: 1,
          assertedChapterTitle: '雨夜'
        }),
        makeFact({
          id: 'fact-drafting',
          assertedInChapterId: 'chapter-2',
          assertedChapterOrder: 2,
          assertedChapterTitle: '草稿章'
        }),
        makeFact({
          id: 'fact-unassociated',
          assertedInChapterId: null,
          assertedChapterOrder: null,
          assertedChapterTitle: null
        })
      ]
    })

    expect(result.includedFactIds).toEqual(['fact-canon'])
    expect(result.omittedFacts).toBe(0)
    expect(result.text).toContain('[fact-canon]')
    expect(result.text).not.toContain('fact-drafting')
    expect(result.text).not.toContain('fact-unassociated')

    const none = buildStoryDoctorContext({
      message: '修正事实',
      entities: [],
      chapters,
      facts: [
        makeFact({
          id: 'fact-drafting',
          assertedInChapterId: 'chapter-2',
          assertedChapterOrder: 2,
          assertedChapterTitle: '草稿章'
        }),
        makeFact({
          id: 'fact-unassociated',
          assertedInChapterId: null,
          assertedChapterOrder: null,
          assertedChapterTitle: null
        })
      ]
    })
    expect(none.sections.map((section) => section.id)).toEqual([
      'author-message',
      'chapters'
    ])
    expect(none.includedFactIds).toEqual([])
    expect(none.omittedFacts).toBe(0)
    expect(none.text).not.toContain('fact-drafting')
    expect(none.text).not.toContain('fact-unassociated')
  })

  it('omits empty optional sections while always keeping the author message', () => {
    const messageOnly = buildStoryDoctorContext({
      message: '只修正世界',
      entities: [],
      chapters: [],
      facts: []
    })

    expect(messageOnly.sections).toEqual([
      { id: 'author-message', label: '作者的话', content: '只修正世界' }
    ])
    expect(messageOnly.text).toBe('## 作者的话\n只修正世界')
    expect(messageOnly.includedFactIds).toEqual([])
    expect(messageOnly.omittedFacts).toBe(0)

    const blank = buildStoryDoctorContext({
      message: '   ',
      entities: [],
      chapters: [],
      facts: []
    })
    expect(blank.sections).toEqual([
      { id: 'author-message', label: '作者的话', content: '' }
    ])
    expect(blank.text).toBe('## 作者的话\n')
  })

  it('includes all facts in ascending chapter order with nulls last and id tie-break', () => {
    const result = buildStoryDoctorContext({
      message: '全部事实',
      entities: [],
      chapters: [
        makeChapter({ id: 'chapter-1', order: 1, title: '雨夜', summary: null }),
        makeChapter({ id: 'chapter-2', order: 2, title: '钟楼', summary: null })
      ],
      facts: [
        makeFact({
          id: 'fact-d',
          assertedInChapterId: 'chapter-1',
          assertedChapterOrder: null,
          assertedChapterTitle: null
        }),
        makeFact({
          id: 'fact-b',
          assertedInChapterId: 'chapter-2',
          assertedChapterOrder: 2,
          assertedChapterTitle: '钟楼'
        }),
        makeFact({ id: 'fact-e', assertedChapterOrder: 1, assertedChapterTitle: '雨夜' }),
        makeFact({ id: 'fact-a', assertedChapterOrder: 1, assertedChapterTitle: '雨夜' }),
        makeFact({
          id: 'fact-c',
          assertedInChapterId: 'chapter-1',
          assertedChapterOrder: null,
          assertedChapterTitle: null
        })
      ]
    })

    const expectedIds = ['fact-a', 'fact-e', 'fact-b', 'fact-c', 'fact-d']
    expect(result.includedFactIds).toEqual(expectedIds)
    expect(result.omittedFacts).toBe(0)
    expect(result.sections.map((section) => section.id)).toEqual([
      'author-message',
      'chapters',
      'facts'
    ])

    const facts = result.sections.find((section) => section.id === 'facts')
    expect(facts?.content.split('\n')).toEqual(
      expectedIds.map((id) => expect.stringContaining(`- [${id}] `))
    )
    expect(facts?.content).not.toContain('已省略')
    expect(result.text).toBe(
      result.sections
        .map((section) => `## ${section.label}\n${section.content}`)
        .join('\n\n')
    )
  })

  it('truncates beyond 160 facts by relevance: matched first, then newest, rendered in chapter order', () => {
    const matchedFacts: StoryDoctorFactRow[] = [
      makeFact({
        id: 'match-entity',
        subjectId: 'e-hero',
        subjectName: null,
        predicate: 'located_at',
        value: '钟楼',
        assertedChapterOrder: 1,
        assertedChapterTitle: '第一章',
        sourceQuote: null
      }),
      makeFact({
        id: 'match-subject',
        subjectId: 'e-hero',
        subjectName: '林昼',
        predicate: 'status',
        value: '守夜人',
        assertedChapterOrder: 2,
        assertedChapterTitle: '第二章',
        sourceQuote: null
      }),
      makeFact({
        id: 'match-object',
        subjectId: 'e-shadow',
        subjectName: '影',
        predicate: 'relation',
        objectId: 'e-hero',
        objectName: '林昼',
        value: null,
        assertedChapterOrder: 3,
        assertedChapterTitle: '第三章',
        sourceQuote: null
      }),
      makeFact({
        id: 'match-value',
        subjectId: 'e-shadow',
        subjectName: '影',
        predicate: 'owns',
        objectId: null,
        objectName: null,
        value: '青铜钥匙',
        assertedChapterOrder: 5,
        assertedChapterTitle: '第五章',
        sourceQuote: null
      }),
      makeFact({
        id: 'match-quote',
        subjectId: null,
        subjectName: '路人',
        predicate: 'knows',
        value: '秘密',
        assertedChapterOrder: null,
        assertedChapterTitle: null,
        sourceQuote: '雨夜的约定'
      })
    ]
    const nonMatchedFacts: StoryDoctorFactRow[] = Array.from(
      { length: 160 },
      (_, index) => {
        const number = index + 1
        return makeFact({
          id: `non-${String(number).padStart(3, '0')}`,
          subjectId: null,
          subjectName: '路人甲',
          predicate: 'status',
          objectId: null,
          objectName: null,
          value: `普通事实${number}`,
          assertedChapterOrder: number,
          assertedChapterTitle: `章节${number}`,
          sourceQuote: null
        })
      }
    )

    const result = buildStoryDoctorContext({
      message: '林昼在雨夜的约定里找到了青铜钥匙',
      entities: [
        makeEntity({ id: 'e-hero', name: '林昼' }),
        makeEntity({ id: 'e-shadow', name: '影', aliases: ['暗影'] })
      ],
      chapters: [makeChapter({ id: 'chapter-1', order: 1, title: '雨夜' })],
      facts: [...nonMatchedFacts, ...matchedFacts]
    })

    expect(result.omittedFacts).toBe(5)
    expect(result.includedFactIds).toHaveLength(160)
    for (const id of [
      'match-entity',
      'match-subject',
      'match-object',
      'match-value',
      'match-quote'
    ]) {
      expect(result.includedFactIds).toContain(id)
    }
    const expectedNonMatched = Array.from(
      { length: 155 },
      (_, index) => `non-${String(index + 6).padStart(3, '0')}`
    )
    expect(result.includedFactIds).toEqual([
      'match-entity',
      'match-subject',
      'match-object',
      'match-value',
      ...expectedNonMatched,
      'match-quote'
    ])
    for (const id of ['non-001', 'non-002', 'non-003', 'non-004', 'non-005']) {
      expect(result.includedFactIds).not.toContain(id)
    }

    const facts = result.sections.find((section) => section.id === 'facts')
    expect(facts?.content).toContain(
      '（已省略 5 条事实；请只引用上方列出的 ID）'
    )
    expect(facts?.content.split('\n').at(-1)).toBe(
      '（已省略 5 条事实；请只引用上方列出的 ID）'
    )
    expect(facts?.content).not.toContain('[non-001]')
    expect(result.text).toContain('（已省略 5 条事实；请只引用上方列出的 ID）')
  })

  it('truncates oversized facts to fit the token budget and announces omissions', () => {
    const longValue = '长'.repeat(5000)
    const facts = Array.from({ length: 5 }, (_, index) => {
      const number = index + 1
      return makeFact({
        id: `f${number}`,
        subjectId: null,
        subjectName: '林昼',
        predicate: 'condition',
        objectId: null,
        objectName: null,
        value: longValue,
        truthStatus: 'true',
        narrativeMode: 'reality',
        assertedChapterOrder: number,
        assertedChapterTitle: `章节${number}`,
        sourceQuote: null
      })
    })

    const result = buildStoryDoctorContext({
      message: '请检查这些事实',
      entities: [],
      chapters: [makeChapter({ id: 'chapter-1', summary: null })],
      facts
    })

    expect(estimateTokens(result.text)).toBeLessThanOrEqual(
      STORY_DOCTOR_CONTEXT_BUDGET_TOKENS
    )
    expect(result.includedFactIds).toEqual(['f3', 'f4', 'f5'])
    expect(result.omittedFacts).toBe(2)
    expect(result.text).not.toContain('[f1]')
    expect(result.text).not.toContain('[f2]')
    expect(result.text).toContain('[f3]')
    expect(result.text).toContain(
      '（已省略 2 条事实；请只引用上方列出的 ID）'
    )
    // The omitted marker is tail of the facts section content.
    const factsSection = result.sections.find((section) => section.id === 'facts')
    expect(factsSection?.content.split('\n').at(-1)).toBe(
      '（已省略 2 条事实；请只引用上方列出的 ID）'
    )
  })

  it('is deterministic and independent of the input fact order when all facts fit', () => {
    const input = {
      message: '检查',
      entities: [makeEntity()],
      chapters: [makeChapter()],
      facts: [
        makeFact({ id: 'b', assertedChapterOrder: 2, assertedChapterTitle: '钟楼' }),
        makeFact({ id: 'a', assertedChapterOrder: 1, assertedChapterTitle: '雨夜' }),
        makeFact({
          id: 'c',
          assertedChapterOrder: null,
          assertedChapterTitle: null
        })
      ]
    }

    const first = buildStoryDoctorContext(input)
    expect(buildStoryDoctorContext(input)).toEqual(first)
    expect(
      buildStoryDoctorContext({ ...input, facts: [...input.facts].reverse() })
    ).toEqual(first)
  })

  it('joins sections as markdown headings separated by blank lines', () => {
    const result = buildStoryDoctorContext({
      message: ' 修正事实 ',
      entities: [makeEntity({ id: 'e1', name: '林昼', aliases: ['阿昼'] })],
      chapters: [makeChapter({ id: 'c1', order: 1, title: '雨夜', summary: null })],
      facts: []
    })

    expect(result.text).toBe(
      [
        '## 作者的话\n修正事实',
        '## 实体列表\n- e1｜林昼（character；别名：阿昼）',
        '## 已定稿章节\n- 第 1 章《雨夜》（id：c1）'
      ].join('\n\n')
    )
  })

  it('enforces the token budget when base sections alone exceed it and trims deterministically', () => {
    const entities = Array.from({ length: 300 }, (_, index) =>
      makeEntity({
        id: `entity-${index}`,
        name: `角色${index}`,
        aliases: [`别名${index}-${'甲'.repeat(120)}`]
      })
    )
    const chapters = Array.from({ length: 260 }, (_, index) =>
      makeChapter({
        id: `chapter-${index + 1}`,
        order: index + 1,
        title: `章节${index + 1}`,
        summary: '摘要'.repeat(200)
      })
    )
    const facts = Array.from({ length: 12 }, (_, index) =>
      makeFact({
        id: `fact-${index}`,
        subjectName: '林昼',
        value: `事实${index}`,
        assertedInChapterId: 'chapter-1',
        assertedChapterOrder: 1,
        assertedChapterTitle: '章节1'
      })
    )
    const input = {
      message: '请修正角色250的设定',
      entities,
      chapters,
      facts
    }

    const result = buildStoryDoctorContext(input)
    expect(estimateTokens(result.text)).toBeLessThanOrEqual(
      STORY_DOCTOR_CONTEXT_BUDGET_TOKENS
    )
    expect(result.text).toContain('## 作者的话\n请修正角色250的设定')
    expect(result.text).toMatch(/（已省略 \d+ 个实体）/)
    const entitySection = result.sections.find((section) => section.id === 'entities')
    expect(entitySection?.content).toContain('角色250')
    expect(result.text).not.toContain('摘要摘要摘要')
    expect(buildStoryDoctorContext(input)).toEqual(result)
    expect(
      buildStoryDoctorContext({ ...input, facts: [...input.facts].reverse() })
    ).toEqual(result)
  })

  it('truncates chapter core lines from the end when they alone exceed the budget', () => {
    const chapters = Array.from({ length: 1200 }, (_, index) =>
      makeChapter({
        id: `chapter-long-${index + 1}`,
        order: index + 1,
        title: `很长的章节标题${index + 1}${'长'.repeat(40)}`,
        summary: '摘要'.repeat(100)
      })
    )
    const input = {
      message: '检查章节',
      entities: [],
      chapters,
      facts: []
    }

    const result = buildStoryDoctorContext(input)
    expect(estimateTokens(result.text)).toBeLessThanOrEqual(
      STORY_DOCTOR_CONTEXT_BUDGET_TOKENS
    )
    expect(result.text).toContain('## 作者的话\n检查章节')
    expect(result.text).toMatch(/（已省略 \d+ 个章节）/)
    expect(result.text).toContain('（已省略 1200 个章节摘要）')
    expect(result.sections.map((section) => section.id)).toEqual([
      'author-message',
      'chapters'
    ])
    expect(result.includedFactIds).toEqual([])
    expect(result.omittedFacts).toBe(0)
    expect(buildStoryDoctorContext(input)).toEqual(result)
  })

  it('excludes facts whose asserting chapter was trimmed from the chapter list', () => {
    const chapters = Array.from({ length: 100 }, (_, index) => {
      const order = index + 1
      return makeChapter({
        id: `chapter-${String(order).padStart(3, '0')}`,
        order,
        title: order === 1 ? '短章' : `标题${order}${'长'.repeat(300)}`,
        summary: null
      })
    })
    const firstChapter = chapters[0]!
    const lastChapter = chapters[chapters.length - 1]!
    const result = buildStoryDoctorContext({
      message: '修正设定',
      entities: [],
      chapters,
      facts: [
        makeFact({
          id: 'fact-kept',
          subjectName: '林昼',
          value: '保留事实',
          assertedInChapterId: firstChapter.id,
          assertedChapterOrder: firstChapter.order,
          assertedChapterTitle: firstChapter.title,
          sourceQuote: null
        }),
        makeFact({
          id: 'fact-trimmed',
          subjectName: '林昼',
          value: '被裁剪章节事实',
          assertedInChapterId: lastChapter.id,
          assertedChapterOrder: lastChapter.order,
          assertedChapterTitle: lastChapter.title,
          sourceQuote: null
        })
      ]
    })

    expect(estimateTokens(result.text)).toBeLessThanOrEqual(
      STORY_DOCTOR_CONTEXT_BUDGET_TOKENS
    )
    expect(result.text).toMatch(/（已省略 \d+ 个章节）/)
    expect(result.text).not.toContain('[fact-trimmed]')
    expect(result.includedFactIds).not.toContain('fact-trimmed')
    expect(result.includedFactIds).toContain('fact-kept')
    expect(result.omittedFacts).toBe(1)
    expect(result.includedFactIds.length + result.omittedFacts).toBe(2)
    const chaptersSection = result.sections.find(
      (section) => section.id === 'chapters'
    )
    expect(chaptersSection?.content).toContain(`id：${firstChapter.id}）`)
    expect(chaptersSection?.content).not.toContain(`id：${lastChapter.id}）`)
  })

  it('keeps base sections within budget when they are just under or over the limit', () => {
    const message = '检查设定'
    const chapterPrefix = '- 第 1 章《标题》（id：chapter-1）'
    const basePrefix = `## 作者的话\n${message}\n\n## 已定稿章节\n${chapterPrefix}：`
    const maxChars = STORY_DOCTOR_CONTEXT_BUDGET_TOKENS * 2

    const underSummary = '甲'.repeat(maxChars - basePrefix.length - 100)
    const underText = `${basePrefix}${underSummary}`
    expect(estimateTokens(underText)).toBeLessThanOrEqual(
      STORY_DOCTOR_CONTEXT_BUDGET_TOKENS
    )
    const under = buildStoryDoctorContext({
      message,
      entities: [],
      chapters: [
        makeChapter({ id: 'chapter-1', order: 1, title: '标题', summary: underSummary })
      ],
      facts: []
    })
    expect(under.text).toBe(underText)
    expect(estimateTokens(under.text)).toBeLessThanOrEqual(
      STORY_DOCTOR_CONTEXT_BUDGET_TOKENS
    )

    const overSummary = '甲'.repeat(maxChars - basePrefix.length + 200)
    const over = buildStoryDoctorContext({
      message,
      entities: [],
      chapters: [
        makeChapter({ id: 'chapter-1', order: 1, title: '标题', summary: overSummary })
      ],
      facts: []
    })
    expect(over.text).toContain('## 作者的话\n检查设定')
    expect(over.text).toContain(chapterPrefix)
    expect(over.text).toContain('（已省略 1 个章节摘要）')
    expect(over.text).not.toContain(overSummary)
    expect(estimateTokens(over.text)).toBeLessThanOrEqual(
      STORY_DOCTOR_CONTEXT_BUDGET_TOKENS
    )
  })

  it('omits the facts section when no fact fits together with its omission marker', () => {
    const message = '检查设定'
    const chapterCore = '- 第 1 章《标题》（id：chapter-1）'
    const authorText = `## 作者的话\n${message}`
    const chapterSectionText = `## 已定稿章节\n${chapterCore}`
    const entityHeading = '## 实体列表\n'
    const factsSectionOverhead = 2 + '## 当前有效事实\n'.length
    const maxChars = STORY_DOCTOR_CONTEXT_BUDGET_TOKENS * 2
    const facts = [
      makeFact({
        id: 'f1',
        subjectName: '林昼',
        value: '事实一',
        assertedInChapterId: 'chapter-1',
        assertedChapterOrder: 1,
        assertedChapterTitle: '标题',
        sourceQuote: null
      }),
      makeFact({
        id: 'f2',
        subjectName: '林昼',
        value: '事实二',
        assertedInChapterId: 'chapter-1',
        assertedChapterOrder: 1,
        assertedChapterTitle: '标题',
        sourceQuote: null
      })
    ]

    const probe = buildStoryDoctorContext({
      message,
      entities: [],
      chapters: [makeChapter({ id: 'chapter-1', order: 1, title: '标题', summary: null })],
      facts
    })
    const probeFacts = probe.sections.find((section) => section.id === 'facts')
    expect(probeFacts).toBeDefined()
    const factLineLength = (probeFacts?.content.split('\n')[0] ?? '').length
    expect(factLineLength).toBeGreaterThan(0)

    const probeEntity = buildStoryDoctorContext({
      message,
      entities: [
        makeEntity({ id: 'e1', name: '角色', aliases: ['甲'.repeat(10)] })
      ],
      chapters: [makeChapter({ id: 'chapter-1', order: 1, title: '标题', summary: null })],
      facts: []
    })
    const probeLine =
      probeEntity.sections.find((section) => section.id === 'entities')?.content ?? ''
    const fixedEntityLineLength = probeLine.length - 10

    // Leave room for one fact line plus 5 chars, but not its omission marker.
    const availableForFacts = factLineLength + 5
    const desiredBaseLength =
      maxChars - factsSectionOverhead - availableForFacts
    const entityLineLength =
      desiredBaseLength -
      (authorText.length +
        2 +
        entityHeading.length +
        2 +
        chapterSectionText.length)
    expect(entityLineLength).toBeGreaterThan(fixedEntityLineLength)
    const aliasLength = entityLineLength - fixedEntityLineLength

    const result = buildStoryDoctorContext({
      message,
      entities: [
        makeEntity({ id: 'e1', name: '角色', aliases: ['甲'.repeat(aliasLength)] })
      ],
      chapters: [makeChapter({ id: 'chapter-1', order: 1, title: '标题', summary: null })],
      facts
    })

    expect(result.includedFactIds).toEqual([])
    expect(result.omittedFacts).toBe(2)
    expect(result.sections.map((section) => section.id)).toEqual([
      'author-message',
      'entities',
      'chapters'
    ])
    expect(result.text).not.toContain('已省略')
    expect(result.text).not.toContain('[f1]')
    expect(estimateTokens(result.text)).toBeLessThanOrEqual(
      STORY_DOCTOR_CONTEXT_BUDGET_TOKENS
    )
  })

  it('keeps the omission marker when some facts are omitted and prioritizes matched facts', () => {
    const chapters = Array.from({ length: 80 }, (_, index) =>
      makeChapter({
        id: `chapter-${index + 1}`,
        order: index + 1,
        title: `章${index + 1}`,
        summary: '摘要'.repeat(200)
      })
    )
    const matchedFact = makeFact({
      id: 'fact-key',
      subjectName: '林昼',
      value: '关键设定',
      assertedInChapterId: 'chapter-1',
      assertedChapterOrder: 1,
      assertedChapterTitle: '章1',
      sourceQuote: null
    })
    const otherFacts = Array.from({ length: 40 }, (_, index) =>
      makeFact({
        id: `fact-${String(index + 2).padStart(2, '0')}`,
        subjectName: '路人',
        value: `普通事实${index + 1}${'丁'.repeat(480)}`,
        assertedInChapterId: `chapter-${index + 2}`,
        assertedChapterOrder: index + 2,
        assertedChapterTitle: `章${index + 2}`,
        sourceQuote: null
      })
    )
    const facts = [matchedFact, ...otherFacts]

    const result = buildStoryDoctorContext({
      message: '请修正关键设定',
      entities: [],
      chapters,
      facts
    })

    expect(estimateTokens(result.text)).toBeLessThanOrEqual(
      STORY_DOCTOR_CONTEXT_BUDGET_TOKENS
    )
    expect(result.includedFactIds.length).toBeGreaterThan(0)
    expect(result.omittedFacts).toBeGreaterThan(0)
    expect(result.includedFactIds.length + result.omittedFacts).toBe(facts.length)
    expect(result.includedFactIds).toContain('fact-key')
    expect(result.includedFactIds[0]).toBe('fact-key')
    const marker = `（已省略 ${result.omittedFacts} 条事实；请只引用上方列出的 ID）`
    expect(result.text).toContain(marker)
    const factsSection = result.sections.find((section) => section.id === 'facts')
    expect(factsSection?.content.split('\n').at(-1)).toBe(marker)
  })

  it('adds chapter summaries greedily only while the total budget allows', () => {
    const chapters = Array.from({ length: 12 }, (_, index) =>
      makeChapter({
        id: `chapter-${index + 1}`,
        order: index + 1,
        title: `章${index + 1}`,
        summary: `第${index + 1}章摘要${'戊'.repeat(1800)}`
      })
    )
    const result = buildStoryDoctorContext({
      message: '检查章节',
      entities: [],
      chapters,
      facts: []
    })

    expect(estimateTokens(result.text)).toBeLessThanOrEqual(
      STORY_DOCTOR_CONTEXT_BUDGET_TOKENS
    )
    expect(result.sections.map((section) => section.id)).toEqual([
      'author-message',
      'chapters'
    ])
    for (let index = 1; index <= 12; index += 1) {
      expect(result.text).toContain(`id：chapter-${index}）`)
    }
    expect(result.text).toContain('第1章摘要')
    expect(result.text).not.toContain('第12章摘要')
    expect(result.text).toContain('（已省略 2 个章节摘要）')
  })
})
