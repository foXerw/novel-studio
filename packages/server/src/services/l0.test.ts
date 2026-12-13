import { describe, expect, it } from 'vitest'
import type {
  ChapterTime,
  ExtractedEvent,
  ExtractedFact,
  ExtractedForeshadow,
  ExtractionCandidate,
  L0Issue
} from '@novel-studio/core'
import { runL0, type L0Input } from './l0'
import type { FactView, ForeshadowView, StateSlice } from './stateSlice'

const CHAPTER_TIME: ChapterTime = { label: '第二夜', startTick: 100, endTick: 200 }

function priorFact(overrides: Partial<FactView> = {}): FactView {
  return {
    id: 'fact-1',
    subjectId: 'entity-hero',
    predicate: 'has_ability',
    objectId: null,
    value: '影语',
    validFromTick: null,
    validToTick: null,
    timePrecision: 'approx',
    revealedInChapterId: 'chapter-1',
    revealedInOrder: 1,
    assertedInChapterId: 'chapter-1',
    sourceRevisionId: null,
    sourceQuote: '林昼早已学会影语。',
    truthStatus: 'true',
    narrativeMode: 'reality',
    confidence: 0.92,
    ...overrides
  }
}

function priorForeshadow(overrides: Partial<ForeshadowView> = {}): ForeshadowView {
  return {
    id: 'foreshadow-1',
    title: '断裂的剑',
    description: '雨中断裂的剑。',
    plantedChapterId: 'chapter-1',
    plantedInOrder: 1,
    plannedPayoffChapterId: null,
    dueByChapterId: null,
    dueByOrder: null,
    status: 'open',
    importance: 'high',
    relatedEntityIds: ['entity-hero'],
    setupQuote: '断剑插在雨中。',
    ...overrides
  }
}

function priorSlice(overrides: Partial<StateSlice> = {}): StateSlice {
  return {
    chapterOrder: 2,
    storyTick: 150,
    worldFacts: [],
    claims: [],
    knowledge: [],
    foreshadows: [],
    ...overrides
  }
}

function factData(overrides: Partial<ExtractedFact> = {}): ExtractedFact {
  return {
    subjectId: 'entity-hero',
    predicate: 'uses_ability',
    objectId: null,
    value: '影语',
    validFromTick: 150,
    validToTick: null,
    timePrecision: 'exact',
    narrativeMode: 'reality',
    truthStatus: 'true',
    quote: '林昼抬手，影子应声而动。',
    confidence: 0.9,
    ...overrides
  }
}

function factCandidate(overrides: Partial<ExtractedFact> = {}): ExtractionCandidate {
  return { kind: 'fact', data: factData(overrides) }
}

function eventData(overrides: Partial<ExtractedEvent> = {}): ExtractedEvent {
  return {
    title: '雨夜追击',
    description: '林昼在雨夜追出城门。',
    participantIds: ['entity-hero'],
    locationId: null,
    storyTick: 150,
    narrativeMode: 'reality',
    truthStatus: 'true',
    quote: '雨夜里，林昼追了出去。',
    confidence: 0.9,
    ...overrides
  }
}

function eventCandidate(overrides: Partial<ExtractedEvent> = {}): ExtractionCandidate {
  return { kind: 'event', data: eventData(overrides) }
}

function foreshadowData(overrides: Partial<ExtractedForeshadow> = {}): ExtractedForeshadow {
  return {
    action: 'payoff',
    title: '断裂的剑',
    description: '断剑被重新拔出。',
    relatedEntityIds: ['entity-hero'],
    dueByChapterOrder: null,
    quote: '他重新拔出那柄断剑。',
    confidence: 0.9,
    ...overrides
  }
}

function foreshadowCandidate(overrides: Partial<ExtractedForeshadow> = {}): ExtractionCandidate {
  return { kind: 'foreshadow', data: foreshadowData(overrides) }
}

function run(overrides: Partial<L0Input> = {}): L0Issue[] {
  return runL0({
    chapterId: 'chapter-2',
    chapterOrder: 2,
    chapterTime: CHAPTER_TIME,
    prior: priorSlice(),
    candidates: [],
    ...overrides
  })
}

function keys(issues: L0Issue[]): string[] {
  return issues.map((issue) => issue.dedupKey)
}

describe('runL0 contradictory facts', () => {
  it('blocks two world facts with the same subject/predicate but different objects', () => {
    const issues = run({
      prior: priorSlice({
        worldFacts: [
          priorFact({
            id: 'fact-city-a',
            predicate: 'located_at',
            objectId: 'entity-city-a',
            value: null,
            validFromTick: 120,
            validToTick: 180
          })
        ]
      }),
      candidates: [
        factCandidate({
          predicate: 'located_at',
          objectId: 'entity-city-b',
          value: null,
          validFromTick: 120,
          validToTick: 180
        })
      ]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      severity: 'blocker',
      category: 'consistency',
      targetType: 'fact',
      targetId: null,
      anchorQuote: '林昼抬手，影子应声而动。'
    })
    expect(issues[0].dedupKey).toBe(
      'l0:contradiction:entity-hero:located_at:entity-city-a|entity-city-b'
    )
    expect(issues[0].title).toContain('冲突')
    expect(issues[0].description).toContain('entity-city-a')
    expect(issues[0].description).toContain('entity-city-b')
    expect(issues[0].suggestion.length).toBeGreaterThan(0)
  })

  it('does not report non-overlapping validity intervals or conflicts outside the chapter range', () => {
    const cityA = priorFact({
      predicate: 'located_at',
      objectId: 'entity-city-a',
      value: null,
      validFromTick: null,
      validToTick: 110
    })
    const cityB = factCandidate({
      predicate: 'located_at',
      objectId: 'entity-city-b',
      value: null,
      validFromTick: 150,
      validToTick: 180
    })

    expect(run({ prior: priorSlice({ worldFacts: [cityA] }), candidates: [cityB] })).toEqual([])

    const earlyA = priorFact({
      predicate: 'located_at',
      objectId: 'entity-city-a',
      value: null,
      validFromTick: 0,
      validToTick: 30
    })
    const earlyB = factCandidate({
      predicate: 'located_at',
      objectId: 'entity-city-b',
      value: null,
      validFromTick: 10,
      validToTick: 20
    })

    expect(run({ prior: priorSlice({ worldFacts: [earlyA] }), candidates: [earlyB] })).toEqual([])
  })

  it('downgrades a contradiction with unknown time precision to a medium pending issue', () => {
    const issues = run({
      prior: priorSlice({
        worldFacts: [priorFact({ predicate: 'located_at', objectId: 'entity-city-a', value: null })]
      }),
      candidates: [
        factCandidate({
          predicate: 'located_at',
          objectId: 'entity-city-b',
          value: null,
          validFromTick: 120,
          validToTick: 180,
          timePrecision: 'unknown'
        })
      ]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('medium')
    expect(issues[0].category).toBe('consistency')
    expect(issues[0].title).toContain('待确认')
    expect(issues[0].dedupKey).toBe(
      'l0:contradiction:entity-hero:located_at:entity-city-a|entity-city-b'
    )
  })

  it('never hard-blocks a contradiction when the chapter time is unknown', () => {
    const issues = run({
      chapterTime: { label: null, startTick: null, endTick: null },
      prior: priorSlice({
        storyTick: null,
        worldFacts: [priorFact({ predicate: 'located_at', objectId: 'entity-city-a', value: null })]
      }),
      candidates: [
        factCandidate({ predicate: 'located_at', objectId: 'entity-city-b', value: null })
      ]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('medium')
    expect(issues[0].title).toContain('待确认')
  })

  it('compares alive values when the fact has no object id', () => {
    const issues = run({
      prior: priorSlice({
        worldFacts: [
          priorFact({
            predicate: 'alive',
            value: 'true',
            validFromTick: 100,
            validToTick: 200
          })
        ]
      }),
      candidates: [factCandidate({ predicate: 'alive', value: 'false' })]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('blocker')
    expect(issues[0].dedupKey).toBe('l0:contradiction:entity-hero:alive:false|true')
  })

  it('downgrades an exact candidate when the prior fact has unknown precision', () => {
    const issues = run({
      prior: priorSlice({
        worldFacts: [
          priorFact({
            predicate: 'located_at',
            objectId: 'entity-city-a',
            value: null,
            validFromTick: 100,
            validToTick: 200,
            timePrecision: 'unknown'
          })
        ]
      }),
      candidates: [
        factCandidate({
          predicate: 'located_at',
          objectId: 'entity-city-b',
          value: null,
          validFromTick: 150,
          validToTick: 180
        })
      ]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('medium')
    expect(issues[0].title).toContain('待确认')
  })

  it('treats a later change against an open-ended prior fact as a pending state change', () => {
    const issues = run({
      prior: priorSlice({
        worldFacts: [
          priorFact({
            predicate: 'located_at',
            objectId: 'entity-city-a',
            value: null,
            validFromTick: 10,
            validToTick: null
          })
        ]
      }),
      candidates: [
        factCandidate({
          predicate: 'located_at',
          objectId: 'entity-city-b',
          value: null,
          validFromTick: 120,
          validToTick: 180
        })
      ]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('medium')
    expect(issues[0].title).toContain('待确认')
    expect(issues[0].dedupKey).toBe(
      'l0:contradiction:entity-hero:located_at:entity-city-a|entity-city-b'
    )
  })

  it('keeps a blocker when both effective intervals are bounded and overlap', () => {
    const issues = run({
      prior: priorSlice({
        worldFacts: [
          priorFact({
            predicate: 'located_at',
            objectId: 'entity-city-a',
            value: null,
            validFromTick: 100,
            validToTick: 200
          })
        ]
      }),
      candidates: [
        factCandidate({
          predicate: 'located_at',
          objectId: 'entity-city-b',
          value: null,
          validFromTick: 150,
          validToTick: 180
        })
      ]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('blocker')
  })

  it('uses the chapter range for candidate-vs-candidate null bounds', () => {
    const issues = run({
      prior: priorSlice({ storyTick: null }),
      candidates: [
        factCandidate({
          predicate: 'located_at',
          objectId: 'entity-city-a',
          value: null,
          validFromTick: null,
          validToTick: null
        }),
        factCandidate({
          predicate: 'located_at',
          objectId: 'entity-city-b',
          value: null,
          validFromTick: null,
          validToTick: null
        })
      ]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('blocker')
  })

  it('does not contradict additive ability or ownership facts (R9)', () => {
    const secondAbility = run({
      prior: priorSlice({ worldFacts: [priorFact({ predicate: 'has_ability', value: '影语' })] }),
      candidates: [factCandidate({ predicate: 'has_ability', value: '火焰' })]
    })
    expect(secondAbility).toEqual([])

    const secondItem = run({
      prior: priorSlice({
        worldFacts: [priorFact({ predicate: 'owns', objectId: 'item-sword', value: null })]
      }),
      candidates: [factCandidate({ predicate: 'owns', objectId: 'item-amulet', value: null })]
    })
    expect(secondItem).toEqual([])
  })
})

describe('runL0 ability and item use', () => {
  it('blocks a high-confidence ability use with no active has_ability', () => {
    const issues = run({ candidates: [factCandidate()] })

    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      severity: 'blocker',
      category: 'consistency',
      targetType: 'fact',
      targetId: null,
      anchorQuote: '林昼抬手，影子应声而动。'
    })
    expect(issues[0].dedupKey).toBe('l0:ability:entity-hero')
    expect(issues[0].description).toContain('影语')
  })

  it('accepts a prior has_ability that is valid at the chapter tick and rejects an expired one', () => {
    const active = priorFact({ validFromTick: 0, validToTick: 200 })
    expect(
      run({ prior: priorSlice({ worldFacts: [active] }), candidates: [factCandidate()] })
    ).toEqual([])

    const expired = priorFact({ validFromTick: 0, validToTick: 120 })
    const issues = run({
      prior: priorSlice({ worldFacts: [expired] }),
      candidates: [factCandidate()]
    })
    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('blocker')
  })

  it('accepts a high-confidence same-chapter acquisition but ignores a low-confidence one', () => {
    const acquisition = factCandidate({ predicate: 'has_ability', validFromTick: 120 })
    expect(run({ candidates: [factCandidate(), acquisition] })).toEqual([])

    const weakAcquisition = factCandidate({ predicate: 'has_ability', confidence: 0.79 })
    const issues = run({ candidates: [factCandidate(), weakAcquisition] })
    expect(issues).toHaveLength(1)
    expect(issues[0].dedupKey).toBe('l0:ability:entity-hero')
  })

  it('checks acquisition at the use time, not the chapter start (production slice)', () => {
    const issues = run({
      prior: priorSlice({ storyTick: null }),
      candidates: [
        factCandidate({ validFromTick: 150, validToTick: 160 }),
        factCandidate({ predicate: 'has_ability', validFromTick: 120, validToTick: null })
      ]
    })

    expect(issues).toEqual([])
  })

  it('never hard-blocks an ability use whose own time is unknown', () => {
    const missing = run({
      prior: priorSlice({ storyTick: null }),
      candidates: [
        factCandidate({ validFromTick: null, validToTick: null, timePrecision: 'unknown' })
      ]
    })
    expect(missing).toHaveLength(1)
    expect(missing[0].severity).toBe('medium')
    expect(missing[0].title).toContain('待确认')

    const overlapping = run({
      prior: priorSlice({ storyTick: null }),
      candidates: [
        factCandidate({ validFromTick: null, validToTick: null, timePrecision: 'unknown' }),
        factCandidate({ predicate: 'has_ability', validFromTick: 120, validToTick: null })
      ]
    })
    expect(overlapping).toEqual([])
  })

  it('downgrades an ability use when the only acquisition evidence has unknown precision (R8)', () => {
    const unknownAcquisition = factCandidate({
      predicate: 'has_ability',
      timePrecision: 'unknown'
    })
    const issues = run({ candidates: [factCandidate(), unknownAcquisition] })
    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('medium')
    expect(issues[0].title).toContain('待确认')
    expect(issues[0].dedupKey).toBe('l0:ability:entity-hero')

    const priorUnknown = priorFact({ timePrecision: 'unknown' })
    const priorIssues = run({
      prior: priorSlice({ worldFacts: [priorUnknown] }),
      candidates: [factCandidate()]
    })
    expect(priorIssues).toHaveLength(1)
    expect(priorIssues[0].severity).toBe('medium')
  })

  it('matches the ability object/value key when both sides carry one', () => {
    const prior = priorFact({ predicate: 'has_ability', value: '影语' })
    const wrongAbility = run({
      prior: priorSlice({ worldFacts: [prior] }),
      candidates: [factCandidate({ value: '火焰' })]
    })
    expect(wrongAbility).toHaveLength(1)
    expect(wrongAbility[0].severity).toBe('blocker')

    const wrongUnknownKey = run({
      candidates: [
        factCandidate({ value: '火焰' }),
        factCandidate({ predicate: 'has_ability', value: '影语', timePrecision: 'unknown' })
      ]
    })
    expect(wrongUnknownKey).toHaveLength(1)
    expect(wrongUnknownKey[0].severity).toBe('blocker')

    const subjectOnlyUse = run({
      prior: priorSlice({ worldFacts: [prior] }),
      candidates: [factCandidate({ objectId: null, value: null })]
    })
    expect(subjectOnlyUse).toEqual([])
  })

  it('ignores pending low-confidence ability uses', () => {
    expect(run({ candidates: [factCandidate({ confidence: 0.79 })] })).toEqual([])
    expect(run({ candidates: [factCandidate({ confidence: 0.8 })] })).toHaveLength(1)
  })

  it('blocks an item use without an active owns fact matching object or value', () => {
    const issues = run({
      candidates: [factCandidate({ predicate: 'uses_item', objectId: 'item-amulet', value: null })]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('blocker')
    expect(issues[0].category).toBe('consistency')
    expect(issues[0].dedupKey).toBe('l0:item:entity-hero:item-amulet')

    const owned = run({
      prior: priorSlice({
        worldFacts: [priorFact({ predicate: 'owns', objectId: 'item-amulet', value: null })]
      }),
      candidates: [factCandidate({ predicate: 'uses_item', objectId: 'item-amulet', value: null })]
    })
    expect(owned).toEqual([])

    const valued = run({
      prior: priorSlice({
        worldFacts: [priorFact({ predicate: 'owns', objectId: null, value: '青铜钥匙' })]
      }),
      candidates: [factCandidate({ predicate: 'uses_item', objectId: null, value: '青铜钥匙' })]
    })
    expect(valued).toEqual([])
  })

  it('checks item ownership at the use time and never hard-blocks unknown use time', () => {
    const known = run({
      prior: priorSlice({ storyTick: null }),
      candidates: [
        factCandidate({
          predicate: 'uses_item',
          objectId: 'item-amulet',
          validFromTick: 150,
          validToTick: 160
        }),
        factCandidate({
          predicate: 'owns',
          objectId: 'item-amulet',
          validFromTick: 120,
          validToTick: null
        })
      ]
    })
    expect(known).toEqual([])

    const unknown = run({
      prior: priorSlice({ storyTick: null }),
      candidates: [
        factCandidate({
          predicate: 'uses_item',
          objectId: 'item-amulet',
          validFromTick: null,
          validToTick: null,
          timePrecision: 'unknown'
        })
      ]
    })
    expect(unknown).toHaveLength(1)
    expect(unknown[0].severity).toBe('medium')
    expect(unknown[0].title).toContain('待确认')
  })

  it('downgrades an item use when ownership evidence has unknown precision (R8)', () => {
    const candidateIssues = run({
      candidates: [
        factCandidate({ predicate: 'uses_item', objectId: 'item-amulet', value: null }),
        factCandidate({
          predicate: 'owns',
          objectId: 'item-amulet',
          value: null,
          timePrecision: 'unknown'
        })
      ]
    })
    expect(candidateIssues).toHaveLength(1)
    expect(candidateIssues[0].severity).toBe('medium')
    expect(candidateIssues[0].dedupKey).toBe('l0:item:entity-hero:item-amulet')

    const priorIssues = run({
      prior: priorSlice({
        worldFacts: [
          priorFact({
            predicate: 'owns',
            objectId: 'item-amulet',
            value: null,
            timePrecision: 'unknown'
          })
        ]
      }),
      candidates: [factCandidate({ predicate: 'uses_item', objectId: 'item-amulet', value: null })]
    })
    expect(priorIssues).toHaveLength(1)
    expect(priorIssues[0].severity).toBe('medium')
  })

  it('ignores an item use with no object or value to verify', () => {
    expect(
      run({ candidates: [factCandidate({ predicate: 'uses_item', objectId: null, value: null })] })
    ).toEqual([])
  })
})

describe('runL0 narrative mode and truth', () => {
  it('ignores claim and dream facts for physical checks', () => {
    const claimUse = factCandidate({ truthStatus: 'claim' })
    const dreamUse = factCandidate({ narrativeMode: 'dream' })
    expect(run({ candidates: [claimUse, dreamUse] })).toEqual([])
  })

  it('does not treat a claim-bucket fact as a satisfying has_ability', () => {
    const claimAbility = priorFact()
    const issues = run({
      prior: priorSlice({ claims: [claimAbility] }),
      candidates: [factCandidate()]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0].dedupKey).toBe('l0:ability:entity-hero')
  })
})

describe('runL0 dead participants', () => {
  it('blocks an event where a participant is already dead', () => {
    const issues = run({
      prior: priorSlice({
        worldFacts: [priorFact({ predicate: 'alive', value: 'false', validFromTick: 0 })]
      }),
      candidates: [eventCandidate()]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      severity: 'blocker',
      category: 'consistency',
      targetType: 'event',
      targetId: null,
      anchorQuote: '雨夜里，林昼追了出去。'
    })
    expect(issues[0].dedupKey).toBe('l0:dead:entity-hero')
    expect(issues[0].description).toContain('雨夜追击')
  })

  it('downgrades a dead-participant event with no story tick to medium (R11)', () => {
    const issues = run({
      prior: priorSlice({
        worldFacts: [
          priorFact({ predicate: 'alive', value: 'false', validFromTick: 0, validToTick: 120 })
        ]
      }),
      candidates: [eventCandidate({ storyTick: null })]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('medium')
    expect(issues[0].title).toContain('待确认')
    expect(issues[0].dedupKey).toBe('l0:dead:entity-hero')
  })

  it('downgrades a dead participant when the death fact has unknown precision (R8)', () => {
    const issues = run({
      prior: priorSlice({
        worldFacts: [priorFact({ predicate: 'alive', value: 'false', timePrecision: 'unknown' })]
      }),
      candidates: [eventCandidate()]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('medium')
    expect(issues[0].dedupKey).toBe('l0:dead:entity-hero')
  })

  it('does not block after the death fact expires, or for dream/flashback events', () => {
    const aliveUntil = priorFact({
      predicate: 'alive',
      value: 'false',
      validFromTick: 0,
      validToTick: 120
    })
    expect(
      run({ prior: priorSlice({ worldFacts: [aliveUntil] }), candidates: [eventCandidate()] })
    ).toEqual([])

    const dead = priorFact({ predicate: 'alive', value: 'false' })
    expect(
      run({
        prior: priorSlice({ worldFacts: [dead] }),
        candidates: [eventCandidate({ narrativeMode: 'dream' })]
      })
    ).toEqual([])
    expect(
      run({
        prior: priorSlice({ worldFacts: [dead] }),
        candidates: [eventCandidate({ narrativeMode: 'flashback' })]
      })
    ).toEqual([])
  })
})

describe('runL0 timeline', () => {
  it('blocks an event whose story tick is outside a fully known chapter range', () => {
    const issues = run({ candidates: [eventCandidate({ storyTick: 201 })] })

    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ severity: 'blocker', category: 'timeline' })
    expect(issues[0].dedupKey).toBe('l0:timeline:event:雨夜追击')
    expect(issues[0].description).toContain('201')
  })

  it('treats the chapter end as inclusive and ignores unknown bounds', () => {
    expect(run({ candidates: [eventCandidate({ storyTick: 200 })] })).toEqual([])
    expect(
      run({
        chapterTime: { label: null, startTick: 100, endTick: null },
        candidates: [eventCandidate({ storyTick: 999 })]
      })
    ).toEqual([])
    expect(
      run({
        chapterTime: { label: null, startTick: null, endTick: null },
        candidates: [eventCandidate({ storyTick: 999 })]
      })
    ).toEqual([])
  })

  it('does not apply the event range check to dream, claim, or flashback events (R10)', () => {
    expect(
      run({ candidates: [eventCandidate({ storyTick: 999, narrativeMode: 'dream' })] })
    ).toEqual([])
    expect(run({ candidates: [eventCandidate({ storyTick: 999, truthStatus: 'claim' })] })).toEqual(
      []
    )
    expect(
      run({ candidates: [eventCandidate({ storyTick: 999, narrativeMode: 'flashback' })] })
    ).toEqual([])
  })

  it('blocks an inverted world fact interval with exact or approximate precision', () => {
    const issues = run({
      candidates: [
        factCandidate({
          predicate: 'has_ability',
          validFromTick: 180,
          validToTick: 120,
          timePrecision: 'exact'
        })
      ]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ severity: 'blocker', category: 'timeline' })
    expect(issues[0].dedupKey).toBe('l0:timeline:fact:entity-hero:has_ability')
  })

  it('downgrades an inverted fact interval with unknown precision to medium (R8)', () => {
    const issues = run({
      candidates: [
        factCandidate({
          predicate: 'has_ability',
          validFromTick: 180,
          validToTick: 120,
          timePrecision: 'unknown'
        })
      ]
    })

    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('medium')
    expect(issues[0].title).toContain('待确认')
    expect(issues[0].dedupKey).toBe('l0:timeline:fact:entity-hero:has_ability')
  })

  it('does not hard-block an inverted claim or dream fact interval (R8)', () => {
    const claim = run({
      candidates: [
        factCandidate({
          predicate: 'has_ability',
          validFromTick: 180,
          validToTick: 120,
          truthStatus: 'claim'
        })
      ]
    })
    expect(claim).toHaveLength(1)
    expect(claim[0].severity).toBe('medium')

    const dream = run({
      candidates: [
        factCandidate({
          predicate: 'has_ability',
          validFromTick: 180,
          validToTick: 120,
          narrativeMode: 'dream'
        })
      ]
    })
    expect(dream).toHaveLength(1)
    expect(dream[0].severity).toBe('medium')
  })
})

describe('runL0 foreshadows', () => {
  it('blocks a payoff whose normalized title has no prior or candidate plant', () => {
    const issues = run({ candidates: [foreshadowCandidate({ title: '  断裂的剑  ' })] })

    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      severity: 'blocker',
      category: 'foreshadow',
      targetType: 'foreshadow',
      targetId: null,
      anchorQuote: '他重新拔出那柄断剑。'
    })
    expect(issues[0].dedupKey).toBe('l0:foreshadow:断裂的剑')
  })

  it('matches plants after trimming and lower-casing the title', () => {
    const issues = run({
      prior: priorSlice({
        foreshadows: [priorForeshadow({ title: 'The Broken Sword' })]
      }),
      candidates: [foreshadowCandidate({ title: '  the broken sword ' })]
    })

    expect(issues).toEqual([])
  })

  it('accepts a high-confidence plant from the same chapter and ignores a low-confidence plant', () => {
    const plant = foreshadowCandidate({ action: 'plant', title: '断裂的剑' })
    expect(run({ candidates: [foreshadowCandidate(), plant] })).toEqual([])

    const weakPlant = foreshadowCandidate({ action: 'plant', confidence: 0.7 })
    expect(run({ candidates: [foreshadowCandidate(), weakPlant] })).toHaveLength(1)
  })

  it('reports an overdue open prior foreshadow as a high warning, not a blocker', () => {
    const issues = run({
      prior: priorSlice({
        foreshadows: [priorForeshadow({ dueByOrder: 2 })]
      })
    })

    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      severity: 'high',
      category: 'foreshadow',
      targetType: 'foreshadow',
      targetId: 'foreshadow-1',
      anchorQuote: '断剑插在雨中。'
    })
    expect(issues[0].dedupKey).toBe('l0:foreshadow-overdue:foreshadow-1')
    expect(issues[0].title).toContain('逾期')
  })

  it('does not report foreshadows that are not due yet or have no due order', () => {
    expect(
      run({ prior: priorSlice({ foreshadows: [priorForeshadow({ dueByOrder: 3 })] }) })
    ).toEqual([])
    expect(run({ prior: priorSlice({ foreshadows: [priorForeshadow()] }) })).toEqual([])
  })

  it('suppresses the overdue warning when this chapter pays the foreshadow off', () => {
    const issues = run({
      prior: priorSlice({ foreshadows: [priorForeshadow({ dueByOrder: 1 })] }),
      candidates: [foreshadowCandidate({ title: '断裂的剑' })]
    })

    expect(issues).toEqual([])
  })
})

describe('runL0 dedup and ordering', () => {
  it('dedupes duplicate candidates by their stable keys', () => {
    const abilityIssues = run({
      candidates: [factCandidate(), factCandidate()]
    })
    expect(abilityIssues).toHaveLength(1)
    expect(abilityIssues[0].dedupKey).toBe('l0:ability:entity-hero')

    const payoffIssues = run({
      candidates: [foreshadowCandidate(), foreshadowCandidate()]
    })
    expect(payoffIssues).toHaveLength(1)
    expect(payoffIssues[0].dedupKey).toBe('l0:foreshadow:断裂的剑')
  })

  it('returns blockers first, then the remaining issues in rule order', () => {
    const issues = run({
      prior: priorSlice({
        worldFacts: [
          priorFact({
            predicate: 'located_at',
            objectId: 'entity-city-a',
            value: null,
            validFromTick: 120,
            validToTick: 180
          })
        ],
        foreshadows: [priorForeshadow({ dueByOrder: 1 })]
      }),
      candidates: [
        factCandidate({ predicate: 'located_at', objectId: 'entity-city-b', value: null }),
        eventCandidate({ storyTick: 300 })
      ]
    })

    expect(issues.map((issue) => issue.severity)).toEqual(['blocker', 'blocker', 'high'])
    expect(keys(issues)).toEqual([
      'l0:contradiction:entity-hero:located_at:entity-city-a|entity-city-b',
      'l0:timeline:event:雨夜追击',
      'l0:foreshadow-overdue:foreshadow-1'
    ])
    for (const issue of issues) {
      expect(issue.title.length).toBeGreaterThan(0)
      expect(issue.description.length).toBeGreaterThan(0)
      expect(issue.suggestion.length).toBeGreaterThan(0)
    }
  })

  it('is deterministic regardless of candidate order', () => {
    const candidates = [
      eventCandidate({ title: '乙事件', storyTick: 300 }),
      eventCandidate({ title: '甲事件', storyTick: 300 })
    ]

    const forward = run({ candidates })
    const backward = run({ candidates: [...candidates].reverse() })

    expect(keys(forward)).toEqual(['l0:timeline:event:乙事件', 'l0:timeline:event:甲事件'])
    expect(keys(backward)).toEqual(keys(forward))
  })
})
