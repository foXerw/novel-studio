import { describe, expect, it } from 'vitest'
import {
  selectStateSlice,
  type FactRevealSourceRow,
  type FactSourceRow,
  type ForeshadowSourceRow,
  type KnowledgeSourceRow,
  type StateSliceSource
} from './stateSlice'

function source(overrides: Partial<StateSliceSource> = {}): StateSliceSource {
  return {
    facts: [],
    factReveals: [],
    knowledge: [],
    foreshadows: [],
    ...overrides
  }
}

function fact(overrides: Partial<FactSourceRow> = {}): FactSourceRow {
  return {
    id: 'fact-1',
    subjectId: 'entity-hero',
    predicate: 'has_ability',
    objectId: null,
    valueJson: null,
    validFromTick: null,
    validToTick: null,
    timePrecision: 'unknown',
    revealedInChapterId: null,
    revealedInOrder: 1,
    assertedInChapterId: null,
    sourceRevisionId: null,
    sourceQuote: '他听见影子的低语。',
    narrativeMode: 'reality',
    truthStatus: 'true',
    confidence: 0.92,
    status: 'active',
    ...overrides
  }
}

function reveal(overrides: Partial<FactRevealSourceRow> = {}): FactRevealSourceRow {
  return {
    factId: 'fact-1',
    order: 1,
    truthStatus: 'true',
    narrativeMode: 'reality',
    ...overrides
  }
}

function knowledge(overrides: Partial<KnowledgeSourceRow> = {}): KnowledgeSourceRow {
  return {
    id: 'knowledge-1',
    characterId: 'entity-hero',
    targetType: 'entity',
    targetId: 'entity-city',
    propositionText: null,
    learnedAtTick: null,
    learnedInChapterId: null,
    learnedInOrder: 1,
    status: 'knows',
    confidence: 0.9,
    sourceRevisionId: null,
    sourceQuote: '他记住了这座城。',
    ...overrides
  }
}

function foreshadow(overrides: Partial<ForeshadowSourceRow> = {}): ForeshadowSourceRow {
  return {
    id: 'foreshadow-1',
    title: '断裂的剑',
    description: '雨中断裂的剑。',
    plantedChapterId: 'chapter-1',
    plantedInOrder: 1,
    plannedPayoffChapterId: null,
    dueByChapterId: 'chapter-2',
    dueByOrder: 2,
    resolvedChapterId: null,
    status: 'open',
    importance: 'high',
    relatedEntityIds: ['entity-hero'],
    setupQuote: '断剑插在雨中。',
    ...overrides
  }
}

describe('selectStateSlice facts', () => {
  it('excludes facts revealed after the target order and inactive facts', () => {
    const slice = selectStateSlice(
      source({
        facts: [
          fact({ id: 'fact-early', revealedInOrder: 2 }),
          fact({ id: 'fact-late', revealedInOrder: 3 }),
          fact({ id: 'fact-superseded', revealedInOrder: 1, status: 'superseded' })
        ]
      }),
      2,
      null
    )

    expect(slice.chapterOrder).toBe(2)
    expect(slice.storyTick).toBeNull()
    expect(slice.worldFacts.map((row) => row.id)).toEqual(['fact-early'])
  })

  it('treats a null story tick as unbounded and applies an exclusive upper bound', () => {
    const bounded = fact({ id: 'fact-bounded', validFromTick: 10, validToTick: 20 })

    const unbounded = selectStateSlice(source({ facts: [bounded] }), 1, null)
    expect(unbounded.worldFacts.map((row) => row.id)).toEqual(['fact-bounded'])

    const atStart = selectStateSlice(source({ facts: [bounded] }), 1, 10)
    expect(atStart.worldFacts.map((row) => row.id)).toEqual(['fact-bounded'])

    const beforeWindow = selectStateSlice(source({ facts: [bounded] }), 1, 9)
    expect(beforeWindow.worldFacts).toEqual([])

    const atEnd = selectStateSlice(source({ facts: [bounded] }), 1, 20)
    expect(atEnd.worldFacts).toEqual([])

    const openEnded = selectStateSlice(
      source({ facts: [fact({ id: 'fact-open-end', validFromTick: 10 })] }),
      1,
      1000
    )
    expect(openEnded.worldFacts.map((row) => row.id)).toEqual(['fact-open-end'])
  })

  it('buckets facts by the latest reveal at or before the target order', () => {
    const slice = selectStateSlice(
      source({
        facts: [
          // Default is a claim; a reveal at the target order makes it world truth.
          fact({ id: 'fact-revealed-true', truthStatus: 'claim' }),
          // Default is true; a reveal at the target order turns it into a claim.
          fact({ id: 'fact-revealed-claim', truthStatus: 'true' }),
          // A reveal after the target order must not apply.
          fact({ id: 'fact-later-reveal', truthStatus: 'true' }),
          // True in reality but narrated as a dream belongs to neither bucket.
          fact({ id: 'fact-dream', narrativeMode: 'dream' }),
          // Contradicted facts are not world state and not claims.
          fact({ id: 'fact-contradicted', truthStatus: 'contradicted' }),
          // Beliefs belong to the claims bucket.
          fact({ id: 'fact-belief', truthStatus: 'belief' })
        ],
        factReveals: [
          reveal({ factId: 'fact-revealed-true', order: 1 }),
          reveal({ factId: 'fact-revealed-claim', order: 1, truthStatus: 'claim' }),
          reveal({ factId: 'fact-later-reveal', order: 3, truthStatus: 'claim' })
        ]
      }),
      2,
      null
    )

    expect(slice.worldFacts.map((row) => row.id)).toEqual([
      'fact-later-reveal',
      'fact-revealed-true'
    ])
    expect(slice.claims.map((row) => row.id)).toEqual(['fact-belief', 'fact-revealed-claim'])
  })

  it('keeps the effective truth/mode, quote, order, and entity ids on each view', () => {
    const slice = selectStateSlice(
      source({
        facts: [
          fact({
            id: 'fact-detailed',
            subjectId: 'entity-hero',
            objectId: 'entity-city',
            predicate: 'located_at',
            valueJson: '"城门口"',
            revealedInChapterId: 'chapter-2',
            revealedInOrder: 2,
            sourceQuote: '他站在无光之城的门口。',
            truthStatus: 'true',
            narrativeMode: 'flashback',
            confidence: 0.77
          })
        ]
      }),
      2,
      null
    )

    expect(slice.worldFacts).toEqual([
      {
        id: 'fact-detailed',
        subjectId: 'entity-hero',
        objectId: 'entity-city',
        predicate: 'located_at',
        value: '城门口',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        revealedInChapterId: 'chapter-2',
        revealedInOrder: 2,
        assertedInChapterId: null,
        sourceRevisionId: null,
        sourceQuote: '他站在无光之城的门口。',
        truthStatus: 'true',
        narrativeMode: 'flashback',
        confidence: 0.77
      }
    ])
  })
})

describe('selectStateSlice knowledge', () => {
  it('includes knowledge learned by the order with an active belief status', () => {
    const slice = selectStateSlice(
      source({
        knowledge: [
          knowledge({ id: 'knowledge-knows', learnedInOrder: 1 }),
          knowledge({ id: 'knowledge-suspects', learnedInOrder: 2, status: 'suspects' }),
          knowledge({ id: 'knowledge-false', learnedInOrder: 1, status: 'false_belief' }),
          knowledge({ id: 'knowledge-forgets', learnedInOrder: 1, status: 'forgets' }),
          knowledge({ id: 'knowledge-later', learnedInOrder: 3 })
        ]
      }),
      2,
      null
    )

    expect(slice.knowledge.map((row) => row.id)).toEqual([
      'knowledge-false',
      'knowledge-knows',
      'knowledge-suspects'
    ])
  })

  it('excludes knowledge learned after the story tick when the tick is bounded', () => {
    const late = knowledge({ id: 'knowledge-late', learnedAtTick: 50 })

    const atTick = selectStateSlice(source({ knowledge: [late] }), 1, 40)
    expect(atTick.knowledge).toEqual([])

    const atLearnTick = selectStateSlice(source({ knowledge: [late] }), 1, 50)
    expect(atLearnTick.knowledge.map((row) => row.id)).toEqual(['knowledge-late'])

    const noTick = selectStateSlice(source({ knowledge: [late] }), 1, null)
    expect(noTick.knowledge.map((row) => row.id)).toEqual(['knowledge-late'])
  })
})

describe('selectStateSlice foreshadows', () => {
  it('includes open foreshadows planted by the order', () => {
    const slice = selectStateSlice(
      source({
        foreshadows: [
          foreshadow({ id: 'foreshadow-planted', plantedInOrder: 1 }),
          foreshadow({ id: 'foreshadow-later', plantedInOrder: 3 }),
          foreshadow({ id: 'foreshadow-resolved', status: 'resolved' }),
          foreshadow({ id: 'foreshadow-abandoned', status: 'abandoned' })
        ]
      }),
      2,
      null
    )

    expect(slice.foreshadows).toHaveLength(1)
    expect(slice.foreshadows[0]).toMatchObject({
      id: 'foreshadow-planted',
      title: '断裂的剑',
      plantedInOrder: 1,
      dueByOrder: 2,
      relatedEntityIds: ['entity-hero'],
      setupQuote: '断剑插在雨中。'
    })
  })
})
