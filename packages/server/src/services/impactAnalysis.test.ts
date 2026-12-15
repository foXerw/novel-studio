import { describe, expect, it } from 'vitest'
import {
  analyzeChapterImpact,
  deriveFactDependencyEdges,
  diffChapterFacts,
  factSemanticKey,
  isWorldFact,
  type ChapterImpactInput,
  type FactDependencyEdge,
  type FactSnapshot,
  type LostForeshadowPayoff
} from './impactAnalysis'

function fact(overrides: Partial<FactSnapshot> & { id: string }): FactSnapshot {
  return {
    subjectId: 'entity-lin',
    predicate: 'has_ability',
    objectId: null,
    value: '灵视',
    validFromTick: null,
    validToTick: null,
    timePrecision: 'exact',
    truthStatus: 'true',
    narrativeMode: 'reality',
    assertedInChapterId: 'chapter-1',
    sourceQuote: null,
    sourceRevisionId: null,
    ...overrides
  }
}

function edge(
  overrides: Partial<FactDependencyEdge> & { fromFactId: string; toFactId: string }
): FactDependencyEdge {
  return {
    relation: 'requires',
    confidence: 1,
    status: 'active',
    ...overrides
  }
}

function byId(...facts: FactSnapshot[]): Map<string, FactSnapshot> {
  return new Map(facts.map((item) => [item.id, item]))
}

function chapterMap(
  ...entries: [id: string, order: number, title: string][]
): Map<string, { order: number; title: string }> {
  return new Map(entries.map(([id, order, title]) => [id, { order, title }]))
}

function entityMap(entries: Record<string, string>): Map<string, string> {
  return new Map(Object.entries(entries))
}

function impactInput(overrides: Partial<ChapterImpactInput> = {}): ChapterImpactInput {
  return {
    chapterId: 'chapter-1',
    chapterOrder: 1,
    oldFacts: [],
    newFacts: [],
    dependencies: [],
    factsById: new Map(),
    chaptersById: new Map([['chapter-1', { order: 1, title: '开端' }]]),
    entityNames: new Map(),
    lostForeshadowPayoffs: [],
    ...overrides
  }
}

describe('factSemanticKey', () => {
  it('normalizes value whitespace and case while keeping subject, predicate, and object', () => {
    expect(
      factSemanticKey({
        subjectId: 'entity-lin',
        predicate: 'has_ability',
        objectId: 'entity-sight',
        value: '  Spirit\t Sight  '
      })
    ).toBe('entity-lin|has_ability|entity-sight|spirit sight')
  })

  it('uses empty segments for null subject, object, and value', () => {
    expect(
      factSemanticKey({
        subjectId: null,
        predicate: 'status',
        objectId: null,
        value: null
      })
    ).toBe('|status||')
  })

  it('collapses internal newlines and surrounding whitespace', () => {
    expect(
      factSemanticKey({
        subjectId: 'entity-lin',
        predicate: 'goal',
        objectId: null,
        value: '  寻找\n  真相  '
      })
    ).toBe('entity-lin|goal||寻找 真相')
  })
})

describe('isWorldFact', () => {
  it('accepts true facts narrated as reality or flashback only', () => {
    for (const mode of ['reality', 'flashback'] as const) {
      expect(isWorldFact({ truthStatus: 'true', narrativeMode: mode })).toBe(true)
    }
    for (const mode of [
      'dream',
      'vision',
      'hypothetical',
      'in_world_fiction',
      'unreliable'
    ] as const) {
      expect(isWorldFact({ truthStatus: 'true', narrativeMode: mode })).toBe(false)
    }
    for (const truthStatus of ['claim', 'belief', 'unknown', 'contradicted'] as const) {
      expect(isWorldFact({ truthStatus, narrativeMode: 'reality' })).toBe(false)
    }
  })
})

describe('deriveFactDependencyEdges', () => {
  it('derives requires edges for ability and item uses over world facts, sorted deterministically', () => {
    const facts: FactSnapshot[] = [
      fact({
        id: 'use-item-b',
        predicate: 'uses_item',
        subjectId: 'entity-lin',
        objectId: null,
        value: '古剑'
      }),
      fact({
        id: 'owns-2',
        predicate: 'owns',
        subjectId: 'entity-lin',
        objectId: null,
        value: '古剑'
      }),
      fact({
        id: 'owns-1',
        predicate: 'owns',
        subjectId: 'entity-lin',
        objectId: null,
        value: '古剑'
      }),
      fact({
        id: 'use-ability-z',
        predicate: 'uses_ability',
        subjectId: 'entity-lin',
        objectId: 'entity-sight',
        value: null
      }),
      fact({
        id: 'has-ability-b',
        predicate: 'has_ability',
        subjectId: 'entity-lin',
        objectId: 'entity-sight',
        value: null
      }),
      fact({
        id: 'has-ability-a',
        predicate: 'has_ability',
        subjectId: 'entity-lin',
        objectId: 'entity-sight',
        value: null
      }),
      fact({
        id: 'other-subject-use',
        predicate: 'uses_ability',
        subjectId: 'entity-other',
        objectId: 'entity-sight',
        value: null
      }),
      fact({
        id: 'dream-has',
        predicate: 'has_ability',
        subjectId: 'entity-lin',
        objectId: 'entity-sight',
        value: null,
        narrativeMode: 'dream'
      }),
      fact({
        id: 'claim-owns',
        predicate: 'owns',
        subjectId: 'entity-lin',
        objectId: null,
        value: '古剑',
        truthStatus: 'claim'
      }),
      fact({
        id: 'use-ability-a',
        predicate: 'uses_ability',
        subjectId: 'entity-lin',
        objectId: 'entity-sight',
        value: null
      })
    ]

    expect(deriveFactDependencyEdges(facts)).toEqual([
      {
        fromFactId: 'use-ability-a',
        toFactId: 'has-ability-a',
        relation: 'requires',
        confidence: 1,
        source: 'rule',
        status: 'active'
      },
      {
        fromFactId: 'use-ability-a',
        toFactId: 'has-ability-b',
        relation: 'requires',
        confidence: 1,
        source: 'rule',
        status: 'active'
      },
      {
        fromFactId: 'use-ability-z',
        toFactId: 'has-ability-a',
        relation: 'requires',
        confidence: 1,
        source: 'rule',
        status: 'active'
      },
      {
        fromFactId: 'use-ability-z',
        toFactId: 'has-ability-b',
        relation: 'requires',
        confidence: 1,
        source: 'rule',
        status: 'active'
      },
      {
        fromFactId: 'use-item-b',
        toFactId: 'owns-1',
        relation: 'requires',
        confidence: 1,
        source: 'rule',
        status: 'active'
      },
      {
        fromFactId: 'use-item-b',
        toFactId: 'owns-2',
        relation: 'requires',
        confidence: 1,
        source: 'rule',
        status: 'active'
      }
    ])
  })

  it('requires a non-null subject and a non-empty object or value key', () => {
    const facts = [
      fact({
        id: 'world-uses',
        predicate: 'uses_ability',
        subjectId: null,
        objectId: 'entity-sight',
        value: null
      }),
      fact({
        id: 'has-sight',
        predicate: 'has_ability',
        subjectId: 'entity-lin',
        objectId: 'entity-sight',
        value: null
      }),
      fact({
        id: 'lin-uses-empty',
        predicate: 'uses_ability',
        subjectId: 'entity-lin',
        objectId: null,
        value: null
      }),
      fact({
        id: 'lin-has-empty',
        predicate: 'has_ability',
        subjectId: 'entity-lin',
        objectId: null,
        value: null
      }),
      fact({
        id: 'lin-uses-blank',
        predicate: 'uses_item',
        subjectId: 'entity-lin',
        objectId: null,
        value: '   '
      }),
      fact({
        id: 'lin-owns-blank',
        predicate: 'owns',
        subjectId: 'entity-lin',
        objectId: null,
        value: '   '
      })
    ]

    expect(deriveFactDependencyEdges(facts)).toEqual([])
  })

  it('keeps edges only when validity intervals [from, to) overlap', () => {
    const facts = [
      // Touching endpoints are disjoint: [5, 10) and [10, 20).
      fact({
        id: 'use-touch',
        predicate: 'uses_ability',
        objectId: null,
        value: '接触',
        validFromTick: 5,
        validToTick: 10
      }),
      fact({
        id: 'has-touch',
        predicate: 'has_ability',
        objectId: null,
        value: '接触',
        validFromTick: 10,
        validToTick: 20
      }),
      fact({
        id: 'use-overlap',
        predicate: 'uses_ability',
        objectId: null,
        value: '重叠',
        validFromTick: 5,
        validToTick: 10
      }),
      fact({
        id: 'has-overlap',
        predicate: 'has_ability',
        objectId: null,
        value: '重叠',
        validFromTick: 9,
        validToTick: 12
      }),
      fact({
        id: 'use-open-end',
        predicate: 'uses_item',
        objectId: null,
        value: '开界',
        validFromTick: null,
        validToTick: 5
      }),
      fact({
        id: 'owns-open-start',
        predicate: 'owns',
        objectId: null,
        value: '开界',
        validFromTick: 4,
        validToTick: null
      }),
      fact({
        id: 'use-disjoint',
        predicate: 'uses_ability',
        objectId: null,
        value: '分离',
        validFromTick: 30,
        validToTick: 40
      }),
      fact({
        id: 'has-disjoint',
        predicate: 'has_ability',
        objectId: null,
        value: '分离',
        validFromTick: 50,
        validToTick: 60
      }),
      fact({
        id: 'use-empty',
        predicate: 'uses_ability',
        objectId: null,
        value: '空区间',
        validFromTick: 7,
        validToTick: 7
      }),
      fact({
        id: 'has-open',
        predicate: 'has_ability',
        objectId: null,
        value: '空区间',
        validFromTick: null,
        validToTick: null
      })
    ]

    expect(deriveFactDependencyEdges(facts)).toEqual([
      {
        fromFactId: 'use-open-end',
        toFactId: 'owns-open-start',
        relation: 'requires',
        confidence: 1,
        source: 'rule',
        status: 'active'
      },
      {
        fromFactId: 'use-overlap',
        toFactId: 'has-overlap',
        relation: 'requires',
        confidence: 1,
        source: 'rule',
        status: 'active'
      }
    ])
  })

  it('skips self edges and duplicate fact entries', () => {
    const sameIdHas = fact({
      id: 'same-id',
      predicate: 'has_ability',
      subjectId: 'entity-lin',
      objectId: 'entity-sight',
      value: null
    })
    const sameIdUses = fact({
      id: 'same-id',
      predicate: 'uses_ability',
      subjectId: 'entity-lin',
      objectId: 'entity-sight',
      value: null
    })
    expect(deriveFactDependencyEdges([sameIdHas, sameIdUses])).toEqual([])

    const owned = fact({
      id: 'owns-1',
      predicate: 'owns',
      subjectId: 'entity-lin',
      objectId: null,
      value: '古剑'
    })
    const used = fact({
      id: 'uses-1',
      predicate: 'uses_item',
      subjectId: 'entity-lin',
      objectId: null,
      value: '古剑'
    })
    expect(deriveFactDependencyEdges([owned, used, owned, used])).toEqual([
      {
        fromFactId: 'uses-1',
        toFactId: 'owns-1',
        relation: 'requires',
        confidence: 1,
        source: 'rule',
        status: 'active'
      }
    ])
  })

  it('derives thousands of facts quickly with deterministic output order', () => {
    const pairCount = 3000
    const facts: FactSnapshot[] = []
    for (let index = 0; index < pairCount; index += 1) {
      const suffix = String(index).padStart(5, '0')
      const subjectId = `entity-${suffix}`
      const value = `能力-${suffix}`
      facts.push(
        fact({
          id: `has-${suffix}`,
          subjectId,
          predicate: 'has_ability',
          objectId: null,
          value
        }),
        fact({
          id: `uses-${suffix}`,
          subjectId,
          predicate: 'uses_ability',
          objectId: null,
          value
        })
      )
    }

    const startedAt = performance.now()
    const edges = deriveFactDependencyEdges(facts)
    const elapsedMs = performance.now() - startedAt

    expect(edges).toHaveLength(pairCount)
    expect(edges[0]).toEqual({
      fromFactId: 'uses-00000',
      toFactId: 'has-00000',
      relation: 'requires',
      confidence: 1,
      source: 'rule',
      status: 'active'
    })
    expect(edges[pairCount - 1]).toEqual({
      fromFactId: 'uses-02999',
      toFactId: 'has-02999',
      relation: 'requires',
      confidence: 1,
      source: 'rule',
      status: 'active'
    })
    expect(elapsedMs).toBeLessThan(2000)
  })
})

describe('diffChapterFacts', () => {
  it('matches by normalized semantic key and classifies unchanged, changed, removed, and added', () => {
    const oldUnchanged = fact({
      id: 'old-1',
      subjectId: 'entity-lin',
      predicate: 'has_ability',
      objectId: null,
      value: '  Spirit  Sight ',
      sourceQuote: '旧引文'
    })
    const newUnchanged = fact({
      id: 'new-1',
      subjectId: 'entity-lin',
      predicate: 'has_ability',
      objectId: null,
      value: 'spirit sight',
      sourceQuote: '新引文'
    })
    const oldChanged = fact({
      id: 'old-2',
      subjectId: 'entity-lin',
      predicate: 'owns',
      objectId: 'entity-sword',
      value: null,
      truthStatus: 'true'
    })
    const newChanged: FactSnapshot = { ...oldChanged, id: 'new-2', truthStatus: 'claim' }
    const oldRemoved = fact({
      id: 'old-3',
      subjectId: 'entity-lin',
      predicate: 'located_at',
      objectId: null,
      value: '城外'
    })
    const newAdded = fact({
      id: 'new-4',
      subjectId: 'entity-lin',
      predicate: 'knows',
      objectId: 'entity-x',
      value: null
    })

    const diff = diffChapterFacts(
      [oldUnchanged, oldChanged, oldRemoved],
      [newUnchanged, newChanged, newAdded]
    )

    expect(diff.unchanged).toEqual([oldUnchanged])
    expect(diff.changed).toEqual([{ before: oldChanged, after: newChanged }])
    expect(diff.removed).toEqual([oldRemoved])
    expect(diff.added).toEqual([newAdded])
  })

  it('treats a change in any tracked field as changed', () => {
    const patches: Partial<FactSnapshot>[] = [
      { truthStatus: 'claim' },
      { narrativeMode: 'flashback' },
      { validFromTick: 3 },
      { validToTick: 9 },
      { timePrecision: 'unknown' }
    ]
    for (const patch of patches) {
      const before = fact({
        id: 'old',
        subjectId: 'entity-lin',
        predicate: 'has_ability',
        objectId: null,
        value: '灵视'
      })
      const after: FactSnapshot = { ...before, id: 'new', ...patch }
      const diff = diffChapterFacts([before], [after])
      expect(diff.unchanged).toEqual([])
      expect(diff.removed).toEqual([])
      expect(diff.added).toEqual([])
      expect(diff.changed).toEqual([{ before, after }])
    }
  })

  it('does not pair facts whose semantic keys differ', () => {
    const oldFact = fact({
      id: 'old',
      subjectId: 'entity-lin',
      predicate: 'has_ability',
      objectId: null,
      value: '灵视'
    })
    const shiftedValue = fact({
      id: 'new-value',
      subjectId: 'entity-lin',
      predicate: 'has_ability',
      objectId: null,
      value: '预知'
    })
    const shiftedSubject = fact({
      id: 'new-subject',
      subjectId: 'entity-other',
      predicate: 'has_ability',
      objectId: null,
      value: '灵视'
    })

    const diff = diffChapterFacts([oldFact], [shiftedValue, shiftedSubject])

    expect(diff.unchanged).toEqual([])
    expect(diff.changed).toEqual([])
    expect(diff.removed).toEqual([oldFact])
    expect(diff.added).toEqual([shiftedValue, shiftedSubject])
  })

  it('pairs duplicate semantic-key facts by exact state when reordered', () => {
    const oldTrue = fact({ id: 'old-true', truthStatus: 'true' })
    const oldClaim = fact({ id: 'old-claim', truthStatus: 'claim' })
    const newClaim = fact({ id: 'new-claim', truthStatus: 'claim' })
    const newTrue = fact({ id: 'new-true', truthStatus: 'true' })

    const diff = diffChapterFacts([oldTrue, oldClaim], [newClaim, newTrue])

    expect(diff.unchanged).toEqual([oldTrue, oldClaim])
    expect(diff.changed).toEqual([])
    expect(diff.removed).toEqual([])
    expect(diff.added).toEqual([])
  })

  it('pairs duplicate semantic-key facts by exact state when counts are unequal', () => {
    const oldTrue = fact({ id: 'old-true', truthStatus: 'true' })
    const oldClaim = fact({ id: 'old-claim', truthStatus: 'claim' })
    const newClaim = fact({ id: 'new-claim', truthStatus: 'claim', sourceQuote: '新引文' })

    const diff = diffChapterFacts([oldTrue, oldClaim], [newClaim])

    expect(diff.unchanged).toEqual([oldClaim])
    expect(diff.changed).toEqual([])
    expect(diff.removed).toEqual([oldTrue])
    expect(diff.added).toEqual([])
  })

  it('pairs leftover duplicate-key facts deterministically as changed and added', () => {
    const oldTrueOne = fact({ id: 'old-true-1', truthStatus: 'true' })
    const oldTrueTwo = fact({ id: 'old-true-2', truthStatus: 'true' })
    const oldClaim = fact({ id: 'old-claim', truthStatus: 'claim' })
    const newTrue = fact({ id: 'new-true', truthStatus: 'true' })
    const newClaimOne = fact({ id: 'new-claim-1', truthStatus: 'claim' })
    const newClaimTwo = fact({ id: 'new-claim-2', truthStatus: 'claim' })
    const newClaimThree = fact({ id: 'new-claim-3', truthStatus: 'claim' })

    const diff = diffChapterFacts(
      [oldTrueOne, oldTrueTwo, oldClaim],
      [newTrue, newClaimOne, newClaimTwo, newClaimThree]
    )

    expect(diff.unchanged).toEqual([oldTrueOne, oldClaim])
    expect(diff.changed).toEqual([{ before: oldTrueTwo, after: newClaimTwo }])
    expect(diff.removed).toEqual([])
    expect(diff.added).toEqual([newClaimThree])
  })
})

describe('analyzeChapterImpact', () => {
  it('turns an ability removal into a blocker impact with Chinese labels and evidence', () => {
    const oldFact = fact({
      id: 'fact-old-ability',
      subjectId: 'entity-lin',
      predicate: 'has_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-3',
      sourceQuote: '他第一次看见灵视中的世界。'
    })
    const dependent = fact({
      id: 'fact-use-sight',
      subjectId: 'entity-lin',
      predicate: 'uses_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-6',
      sourceQuote: '他催动灵视，看见墙后的暗门。'
    })
    const result = analyzeChapterImpact(
      impactInput({
        chapterId: 'chapter-3',
        chapterOrder: 3,
        oldFacts: [oldFact],
        newFacts: [],
        dependencies: [edge({ fromFactId: dependent.id, toFactId: oldFact.id })],
        factsById: byId(oldFact, dependent),
        chaptersById: chapterMap(['chapter-3', 3, '觉醒'], ['chapter-6', 6, '夜战']),
        entityNames: entityMap({ 'entity-lin': '林昼', 'entity-sight': '灵视' })
      })
    )

    expect(result.summary).toBe(
      '第3章修订：移除 1 条、变更 0 条、新增 0 条事实，影响 1 个下游章节'
    )
    expect(result.items).toEqual([
      {
        targetType: 'chapter',
        targetId: 'chapter-6',
        targetChapterId: 'chapter-6',
        targetChapterOrder: 6,
        targetChapterTitle: '夜战',
        severity: 'blocker',
        reason:
          '第3章《觉醒》的修订使事实「林昼 拥有能力：灵视」不再成立；第6章《夜战》仍依赖它（林昼 使用能力：灵视）。',
        suggestedFix: '修订第6章《夜战》以消除对该事实的依赖，或驳回该影响项、标为例外。',
        autoFixable: true,
        evidence: [
          { evidenceType: 'fact', evidenceId: oldFact.id, quote: oldFact.sourceQuote },
          { evidenceType: 'fact', evidenceId: dependent.id, quote: dependent.sourceQuote },
          { evidenceType: 'chapter', evidenceId: 'chapter-6', quote: null }
        ]
      }
    ])
  })

  it('turns an item removal into a blocker impact', () => {
    const oldFact = fact({
      id: 'fact-old-owns',
      subjectId: 'entity-lin',
      predicate: 'owns',
      objectId: null,
      value: '古剑',
      assertedInChapterId: 'chapter-2'
    })
    const dependent = fact({
      id: 'fact-use-sword',
      subjectId: 'entity-lin',
      predicate: 'uses_item',
      objectId: null,
      value: '古剑',
      assertedInChapterId: 'chapter-5'
    })
    const result = analyzeChapterImpact(
      impactInput({
        chapterId: 'chapter-2',
        chapterOrder: 2,
        oldFacts: [oldFact],
        newFacts: [],
        dependencies: [edge({ fromFactId: dependent.id, toFactId: oldFact.id })],
        factsById: byId(oldFact, dependent),
        chaptersById: chapterMap(['chapter-2', 2, '取剑'], ['chapter-5', 5, '夺刃']),
        entityNames: entityMap({ 'entity-lin': '林昼' })
      })
    )

    expect(result.summary).toBe(
      '第2章修订：移除 1 条、变更 0 条、新增 0 条事实，影响 1 个下游章节'
    )
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({
      targetType: 'chapter',
      targetId: 'chapter-5',
      targetChapterId: 'chapter-5',
      targetChapterOrder: 5,
      targetChapterTitle: '夺刃',
      severity: 'blocker',
      reason:
        '第2章《取剑》的修订使事实「林昼 持有：古剑」不再成立；第5章《夺刃》仍依赖它（林昼 使用物品：古剑）。',
      suggestedFix: '修订第5章《夺刃》以消除对该事实的依赖，或驳回该影响项、标为例外。',
      autoFixable: true
    })
  })

  it('treats a value change as removing the old fact and triggering its dependents', () => {
    const oldFact = fact({
      id: 'old-ability',
      subjectId: 'entity-lin',
      predicate: 'has_ability',
      objectId: null,
      value: '灵视',
      assertedInChapterId: 'chapter-1'
    })
    const newFact = fact({
      id: 'new-ability',
      subjectId: 'entity-lin',
      predicate: 'has_ability',
      objectId: null,
      value: '预知',
      assertedInChapterId: 'chapter-1'
    })
    const dependent = fact({
      id: 'dep-use-sight',
      subjectId: 'entity-lin',
      predicate: 'uses_ability',
      objectId: null,
      value: '灵视',
      assertedInChapterId: 'chapter-4'
    })

    const result = analyzeChapterImpact(
      impactInput({
        chapterId: 'chapter-1',
        chapterOrder: 1,
        oldFacts: [oldFact],
        newFacts: [newFact],
        dependencies: [edge({ fromFactId: dependent.id, toFactId: oldFact.id })],
        factsById: byId(oldFact, dependent, newFact),
        chaptersById: chapterMap(['chapter-1', 1, '开端'], ['chapter-4', 4, '远行']),
        entityNames: entityMap({ 'entity-lin': '林昼' })
      })
    )

    expect(result.summary).toBe(
      '第1章修订：移除 1 条、变更 0 条、新增 1 条事实，影响 1 个下游章节'
    )
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({
      targetChapterId: 'chapter-4',
      severity: 'blocker',
      reason:
        '第1章《开端》的修订使事实「林昼 拥有能力：灵视」不再成立；第4章《远行》仍依赖它（林昼 使用能力：灵视）。'
    })
  })

  it('triggers dependents when a matched fact changes a tracked field', () => {
    const oldFact = fact({
      id: 'old-ability',
      subjectId: 'entity-lin',
      predicate: 'has_ability',
      objectId: null,
      value: '灵视',
      truthStatus: 'true',
      assertedInChapterId: 'chapter-3'
    })
    const newFact = fact({
      id: 'new-ability',
      subjectId: 'entity-lin',
      predicate: 'has_ability',
      objectId: null,
      value: '灵视',
      truthStatus: 'claim',
      assertedInChapterId: 'chapter-3'
    })
    const dependent = fact({
      id: 'dep-use-sight',
      subjectId: 'entity-lin',
      predicate: 'uses_ability',
      objectId: null,
      value: '灵视',
      assertedInChapterId: 'chapter-5'
    })

    const result = analyzeChapterImpact(
      impactInput({
        chapterId: 'chapter-3',
        chapterOrder: 3,
        oldFacts: [oldFact],
        newFacts: [newFact],
        dependencies: [edge({ fromFactId: dependent.id, toFactId: oldFact.id })],
        factsById: byId(oldFact, dependent, newFact),
        chaptersById: chapterMap(['chapter-3', 3, '觉醒'], ['chapter-5', 5, '余波']),
        entityNames: entityMap({ 'entity-lin': '林昼' })
      })
    )

    expect(result.summary).toBe(
      '第3章修订：移除 0 条、变更 1 条、新增 0 条事实，影响 1 个下游章节'
    )
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({
      targetChapterId: 'chapter-5',
      severity: 'blocker'
    })
  })

  it('produces no impacts when facts are unchanged', () => {
    const oldFact = fact({
      id: 'old-ability',
      subjectId: 'entity-lin',
      predicate: 'has_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-3'
    })
    const newFact = fact({
      id: 'new-ability',
      subjectId: 'entity-lin',
      predicate: 'has_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-3',
      sourceQuote: '新的引文'
    })
    const dependent = fact({
      id: 'dep-use-sight',
      subjectId: 'entity-lin',
      predicate: 'uses_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-6'
    })

    const result = analyzeChapterImpact(
      impactInput({
        chapterId: 'chapter-3',
        chapterOrder: 3,
        oldFacts: [oldFact],
        newFacts: [newFact],
        dependencies: [edge({ fromFactId: dependent.id, toFactId: oldFact.id })],
        factsById: byId(oldFact, dependent),
        chaptersById: chapterMap(['chapter-3', 3, '觉醒'], ['chapter-6', 6, '夜战']),
        entityNames: entityMap({ 'entity-lin': '林昼', 'entity-sight': '灵视' })
      })
    )

    expect(result.items).toEqual([])
    expect(result.summary).toBe(
      '第3章修订：移除 0 条、变更 0 条、新增 0 条事实，未影响下游章节'
    )
  })

  it('skips same-chapter, earlier/same-order, missing chapter, and missing dependent facts', () => {
    const oldFact = fact({
      id: 'old-ability',
      subjectId: 'entity-lin',
      predicate: 'has_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-3'
    })
    const sameChapter = fact({
      id: 'dep-same',
      predicate: 'uses_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-3'
    })
    const sameOrder = fact({
      id: 'dep-same-order',
      predicate: 'uses_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-3b'
    })
    const earlier = fact({
      id: 'dep-earlier',
      predicate: 'uses_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-2'
    })
    const noChapter = fact({
      id: 'dep-no-chapter',
      predicate: 'uses_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: null
    })
    const unknownChapter = fact({
      id: 'dep-unknown-chapter',
      predicate: 'uses_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-missing'
    })
    const staleEdgeDep = fact({
      id: 'dep-stale-edge',
      predicate: 'uses_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-4'
    })

    const result = analyzeChapterImpact(
      impactInput({
        chapterId: 'chapter-3',
        chapterOrder: 3,
        oldFacts: [oldFact],
        newFacts: [],
        dependencies: [
          edge({ fromFactId: sameChapter.id, toFactId: oldFact.id }),
          edge({ fromFactId: sameOrder.id, toFactId: oldFact.id }),
          edge({ fromFactId: earlier.id, toFactId: oldFact.id }),
          edge({ fromFactId: noChapter.id, toFactId: oldFact.id }),
          edge({ fromFactId: unknownChapter.id, toFactId: oldFact.id }),
          edge({ fromFactId: 'fact-ghost', toFactId: oldFact.id }),
          edge({ fromFactId: staleEdgeDep.id, toFactId: oldFact.id, status: 'stale' })
        ],
        factsById: byId(
          oldFact,
          sameChapter,
          sameOrder,
          earlier,
          noChapter,
          unknownChapter,
          staleEdgeDep
        ),
        chaptersById: chapterMap(
          ['chapter-2', 2, '前章'],
          ['chapter-3', 3, '觉醒'],
          ['chapter-3b', 3, '并行'],
          ['chapter-4', 4, '后章']
        ),
        entityNames: entityMap({ 'entity-lin': '林昼', 'entity-sight': '灵视' })
      })
    )

    expect(result.items).toEqual([])
    expect(result.summary).toBe(
      '第3章修订：移除 1 条、变更 0 条、新增 0 条事实，未影响下游章节'
    )
  })

  it('downgrades uncertain edges and low confidence edges to medium', () => {
    const cases: { status: 'active' | 'uncertain'; confidence: number; severity: string }[] = [
      { status: 'uncertain', confidence: 1, severity: 'medium' },
      { status: 'active', confidence: 0.79, severity: 'medium' },
      { status: 'active', confidence: 0.8, severity: 'blocker' }
    ]
    for (const testCase of cases) {
      const oldFact = fact({
        id: 'old-ability',
        subjectId: 'entity-lin',
        predicate: 'has_ability',
        objectId: 'entity-sight',
        value: null,
        assertedInChapterId: 'chapter-3'
      })
      const dependent = fact({
        id: 'dep-use-sight',
        subjectId: 'entity-lin',
        predicate: 'uses_ability',
        objectId: 'entity-sight',
        value: null,
        assertedInChapterId: 'chapter-4'
      })
      const result = analyzeChapterImpact(
        impactInput({
          chapterId: 'chapter-3',
          chapterOrder: 3,
          oldFacts: [oldFact],
          newFacts: [],
          dependencies: [
            edge({
              fromFactId: dependent.id,
              toFactId: oldFact.id,
              status: testCase.status,
              confidence: testCase.confidence
            })
          ],
          factsById: byId(oldFact, dependent),
          chaptersById: chapterMap(['chapter-3', 3, '觉醒'], ['chapter-4', 4, '余波']),
          entityNames: entityMap({ 'entity-lin': '林昼', 'entity-sight': '灵视' })
        })
      )

      expect(result.items).toHaveLength(1)
      expect(result.items[0].severity).toBe(testCase.severity)
      expect(result.items[0].autoFixable).toBe(true)
      expect(result.items[0].suggestedFix).toContain('第4章《余波》')
      expect(result.items[0].suggestedFix).toContain('修订')
      expect(result.items[0].suggestedFix).toContain('驳回')
      expect(result.items[0].suggestedFix).toContain('例外')
      expect(result.summary).toBe(
        '第3章修订：移除 1 条、变更 0 条、新增 0 条事实，影响 1 个下游章节'
      )
    }
  })

  it('reports lost foreshadow payoffs as high impacts with chapter and quote evidence', () => {
    const payoff: LostForeshadowPayoff = {
      foreshadowId: 'foreshadow-key',
      title: '青铜钥匙',
      payoffChapterId: 'chapter-7',
      payoffChapterTitle: '回收',
      payoffChapterOrder: 7,
      payoffQuote: '钥匙在火光中转动。'
    }
    const result = analyzeChapterImpact(
      impactInput({
        chapterId: 'chapter-3',
        chapterOrder: 3,
        oldFacts: [],
        newFacts: [],
        chaptersById: chapterMap(['chapter-3', 3, '旧约'], ['chapter-7', 7, '回收']),
        lostForeshadowPayoffs: [payoff]
      })
    )

    expect(result.summary).toBe(
      '第3章修订：移除 0 条、变更 0 条、新增 0 条事实，影响 1 个下游章节'
    )
    expect(result.items).toEqual([
      {
        targetType: 'chapter',
        targetId: 'chapter-7',
        targetChapterId: 'chapter-7',
        targetChapterOrder: 7,
        targetChapterTitle: '回收',
        severity: 'high',
        reason:
          '第3章《旧约》的修订移除了伏笔「青铜钥匙」的埋设；第7章《回收》的伏笔回收仍依赖它。',
        suggestedFix:
          '修订第7章《回收》以移除或改写伏笔「青铜钥匙」的回收，或驳回该影响项、标为例外。',
        autoFixable: true,
        evidence: [
          { evidenceType: 'chapter', evidenceId: 'chapter-7', quote: null },
          { evidenceType: 'quote', evidenceId: null, quote: '钥匙在火光中转动。' },
          { evidenceType: 'chapter', evidenceId: 'chapter-3', quote: null }
        ]
      }
    ])
  })

  it('groups by target chapter with max severity, joined reasons, deduped evidence, and ordered items', () => {
    const oldAbility = fact({
      id: 'fact-old-ability',
      subjectId: 'entity-lin',
      predicate: 'has_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-1',
      sourceQuote: '他觉醒了灵视。'
    })
    const depCh2 = fact({
      id: 'dep-ch2-knows',
      subjectId: 'entity-lin',
      predicate: 'knows',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-2',
      sourceQuote: '第二章引文'
    })
    const depCh3 = fact({
      id: 'dep-ch3-knows',
      subjectId: 'entity-lin',
      predicate: 'knows',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-3',
      sourceQuote: '第三章引文'
    })
    const depCh4About = fact({
      id: 'dep-ch4-about',
      subjectId: 'entity-lin',
      predicate: 'knows',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-4',
      sourceQuote: '第四章知晓引文'
    })
    const depCh4Use = fact({
      id: 'dep-ch4-use',
      subjectId: 'entity-lin',
      predicate: 'uses_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-4',
      sourceQuote: '第四章使用引文'
    })
    const depCh5 = fact({
      id: 'dep-ch5-use',
      subjectId: 'entity-lin',
      predicate: 'uses_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-5',
      sourceQuote: '第五章引文'
    })
    const depCh7 = fact({
      id: 'dep-ch7-use',
      subjectId: 'entity-lin',
      predicate: 'uses_ability',
      objectId: 'entity-sight',
      value: null,
      assertedInChapterId: 'chapter-7',
      sourceQuote: '第七章引文'
    })
    const payoff: LostForeshadowPayoff = {
      foreshadowId: 'foreshadow-key',
      title: '青铜钥匙',
      payoffChapterId: 'chapter-4',
      payoffChapterTitle: '夜行',
      payoffChapterOrder: 4,
      payoffQuote: '钥匙在火光中转动。'
    }

    const result = analyzeChapterImpact(
      impactInput({
        chapterId: 'chapter-1',
        chapterOrder: 1,
        oldFacts: [oldAbility],
        newFacts: [],
        // Intentionally unsorted: the engine must traverse deterministically
        // by the dependent facts' observable fields (independent of fact ids).
        dependencies: [
          edge({ fromFactId: depCh7.id, toFactId: oldAbility.id }),
          edge({ fromFactId: depCh4Use.id, toFactId: oldAbility.id }),
          edge({ fromFactId: depCh2.id, toFactId: oldAbility.id, relation: 'about' }),
          edge({ fromFactId: depCh5.id, toFactId: oldAbility.id, confidence: 0.5 }),
          edge({ fromFactId: depCh4About.id, toFactId: oldAbility.id, relation: 'about' }),
          edge({ fromFactId: depCh3.id, toFactId: oldAbility.id, relation: 'about' })
        ],
        factsById: byId(
          oldAbility,
          depCh2,
          depCh3,
          depCh4About,
          depCh4Use,
          depCh5,
          depCh7
        ),
        chaptersById: chapterMap(
          ['chapter-1', 1, '序章'],
          ['chapter-2', 2, '插曲'],
          ['chapter-3', 3, '暗流'],
          ['chapter-4', 4, '夜行'],
          ['chapter-5', 5, '尾声'],
          ['chapter-7', 7, '决战']
        ),
        entityNames: entityMap({ 'entity-lin': '林昼', 'entity-sight': '灵视' }),
        lostForeshadowPayoffs: [payoff]
      })
    )

    expect(result.summary).toBe(
      '第1章修订：移除 1 条、变更 0 条、新增 0 条事实，影响 5 个下游章节'
    )
    expect(result.items.map((item) => item.targetChapterId)).toEqual([
      'chapter-4',
      'chapter-7',
      'chapter-2',
      'chapter-3',
      'chapter-5'
    ])
    expect(result.items.map((item) => item.severity)).toEqual([
      'blocker',
      'blocker',
      'high',
      'high',
      'medium'
    ])
    expect(result.items.map((item) => item.targetChapterOrder)).toEqual([4, 7, 2, 3, 5])

    const chapter4 = result.items[0]
    expect(chapter4).toEqual({
      targetType: 'chapter',
      targetId: 'chapter-4',
      targetChapterId: 'chapter-4',
      targetChapterOrder: 4,
      targetChapterTitle: '夜行',
      severity: 'blocker',
      reason: [
        '第1章《序章》的修订使事实「林昼 拥有能力：灵视」不再成立；第4章《夜行》仍依赖它（林昼 知晓：灵视）。',
        '第1章《序章》的修订使事实「林昼 拥有能力：灵视」不再成立；第4章《夜行》仍依赖它（林昼 使用能力：灵视）。',
        '第1章《序章》的修订移除了伏笔「青铜钥匙」的埋设；第4章《夜行》的伏笔回收仍依赖它。'
      ].join('；'),
      suggestedFix: '修订第4章《夜行》以消除对该事实的依赖，或驳回该影响项、标为例外。',
      autoFixable: true,
      evidence: [
        { evidenceType: 'fact', evidenceId: 'fact-old-ability', quote: '他觉醒了灵视。' },
        { evidenceType: 'fact', evidenceId: 'dep-ch4-about', quote: '第四章知晓引文' },
        { evidenceType: 'chapter', evidenceId: 'chapter-4', quote: null },
        { evidenceType: 'fact', evidenceId: 'dep-ch4-use', quote: '第四章使用引文' },
        { evidenceType: 'quote', evidenceId: null, quote: '钥匙在火光中转动。' },
        { evidenceType: 'chapter', evidenceId: 'chapter-1', quote: null }
      ]
    })
    expect(chapter4.suggestedFix).not.toContain('青铜钥匙')

    const chapter7 = result.items[1]
    expect(chapter7).toMatchObject({
      targetChapterTitle: '决战',
      severity: 'blocker',
      reason:
        '第1章《序章》的修订使事实「林昼 拥有能力：灵视」不再成立；第7章《决战》仍依赖它（林昼 使用能力：灵视）。',
      suggestedFix: '修订第7章《决战》以消除对该事实的依赖，或驳回该影响项、标为例外。'
    })

    const chapter2 = result.items[2]
    expect(chapter2).toMatchObject({
      targetChapterTitle: '插曲',
      severity: 'high',
      reason:
        '第1章《序章》的修订使事实「林昼 拥有能力：灵视」不再成立；第2章《插曲》仍依赖它（林昼 知晓：灵视）。',
      suggestedFix: '修订第2章《插曲》以消除对该事实的依赖，或驳回该影响项、标为例外。'
    })

    const chapter3 = result.items[3]
    expect(chapter3).toMatchObject({
      targetChapterTitle: '暗流',
      severity: 'high'
    })

    const chapter5 = result.items[4]
    expect(chapter5).toMatchObject({
      targetChapterTitle: '尾声',
      severity: 'medium',
      reason:
        '第1章《序章》的修订使事实「林昼 拥有能力：灵视」不再成立；第5章《尾声》仍依赖它（林昼 使用能力：灵视）。'
    })
  })

  it('falls back to 世界 for a null subject and raw entity ids for unknown names', () => {
    const oldFact = fact({
      id: 'old-world',
      subjectId: null,
      predicate: 'status',
      objectId: null,
      value: '战乱',
      assertedInChapterId: 'chapter-1'
    })
    const dependent = fact({
      id: 'dep-unknown',
      subjectId: 'entity-unknown',
      predicate: 'knows',
      objectId: 'entity-missing',
      value: null,
      assertedInChapterId: 'chapter-2'
    })

    const result = analyzeChapterImpact(
      impactInput({
        chapterId: 'chapter-1',
        chapterOrder: 1,
        oldFacts: [oldFact],
        newFacts: [],
        dependencies: [
          edge({ fromFactId: dependent.id, toFactId: oldFact.id, relation: 'about' })
        ],
        factsById: byId(oldFact, dependent),
        chaptersById: chapterMap(['chapter-1', 1, '开端'], ['chapter-2', 2, '远方'])
      })
    )

    expect(result.items).toHaveLength(1)
    expect(result.items[0].severity).toBe('high')
    expect(result.items[0].reason).toBe(
      '第1章《开端》的修订使事实「世界 身份/状态：战乱」不再成立；第2章《远方》仍依赖它（entity-unknown 知晓：entity-missing）。'
    )
  })
})
