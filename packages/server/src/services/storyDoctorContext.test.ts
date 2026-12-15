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
      chapters: [],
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
          assertedInChapterId: null,
          assertedChapterOrder: null,
          assertedChapterTitle: null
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
        '- [f-un] 世界 存活状态（矛盾·不可靠叙述；未关联章节；故事时间 5 前（不含））'
      ].join('\n')
    )
    expect(result.includedFactIds).toEqual(['f-world', 'f-claim', 'f-object', 'f-un'])
    expect(result.omittedFacts).toBe(0)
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
      chapters: [],
      facts: [
        makeFact({
          id: 'fact-d',
          assertedChapterOrder: null,
          assertedChapterTitle: null
        }),
        makeFact({ id: 'fact-b', assertedChapterOrder: 2, assertedChapterTitle: '钟楼' }),
        makeFact({ id: 'fact-e', assertedChapterOrder: 1, assertedChapterTitle: '雨夜' }),
        makeFact({ id: 'fact-a', assertedChapterOrder: 1, assertedChapterTitle: '雨夜' }),
        makeFact({
          id: 'fact-c',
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
      chapters: [],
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
})
