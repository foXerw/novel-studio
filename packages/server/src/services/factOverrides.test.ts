import type {
  ExtractedFact,
  ExtractionCandidate,
  FactOverrideAction,
  FactOverridePayload,
  FactOverrideScope
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { factSemanticKey } from './impactAnalysis'
import {
  applyFactOverridesToCandidates,
  overrideQuote,
  type ActiveFactOverride
} from './factOverrides'

function makeFact(overrides: Partial<ExtractedFact> = {}): ExtractedFact {
  return {
    subjectId: 'hero',
    predicate: 'has_ability',
    objectId: null,
    value: '灵视',
    validFromTick: null,
    validToTick: null,
    timePrecision: 'unknown',
    narrativeMode: 'reality',
    truthStatus: 'true',
    quote: '林昼能看见别人看不见的东西。',
    confidence: 0.72,
    ...overrides
  }
}

function makeOverride(
  overrides: Partial<ActiveFactOverride> & {
    action: FactOverrideAction
    matchKey: string
    reason?: string
  }
): ActiveFactOverride {
  return {
    id: overrides.id ?? `override-${overrides.action}`,
    chapterId: overrides.chapterId ?? 'chapter-1',
    action: overrides.action,
    matchKey: overrides.matchKey,
    payload: overrides.payload ?? null,
    reason: overrides.reason ?? '作者说明',
    scope: overrides.scope ?? ('chapter' as FactOverrideScope)
  }
}

const factCandidate = (data: ExtractedFact): ExtractionCandidate => ({
  kind: 'fact',
  data
})

describe('overrideQuote', () => {
  it('prefixes short reasons unchanged', () => {
    expect(overrideQuote('补写位置')).toBe('作者修正：补写位置')
  })

  it('truncates long reasons to the 300-code-unit extraction quote cap', () => {
    const asciiReason = 'a'.repeat(800)
    const quote = overrideQuote(asciiReason)
    expect(quote).toBe(`作者修正：${'a'.repeat(295)}`)
    expect(quote).toHaveLength(300)
  })

  it('keeps a surrogate pair that fits exactly at the 300-code-unit boundary', () => {
    const reason = `${'甲'.repeat(293)}😀`
    const quote = overrideQuote(reason)
    expect(quote).toBe(`作者修正：${reason}`)
    expect(quote).toHaveLength(300)
    expect(Array.from(quote).at(-1)).toBe('😀')
  })

  it('never splits a surrogate pair that straddles the boundary', () => {
    const reason = `${'甲'.repeat(294)}😀${'乙'.repeat(500)}`
    expect(reason.length).toBeGreaterThan(300)
    const quote = overrideQuote(reason)
    expect(quote).toBe(`作者修正：${'甲'.repeat(294)}`)
    expect(quote).toHaveLength(299)
    expect(quote.length).toBeLessThanOrEqual(300)
    expect(quote.startsWith('作者修正：')).toBe(true)
  })
})

describe('applyFactOverridesToCandidates', () => {
  it('drops only matching fact candidates for suppress and leaves other kinds untouched', () => {
    const fact = makeFact()
    const otherFact = makeFact({ value: '听见影子说话' })
    const event: ExtractionCandidate = {
      kind: 'event',
      data: {
        title: '雨夜低语',
        description: '低语。',
        participantIds: ['hero'],
        locationId: null,
        storyTick: 1,
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '雨夜低语',
        confidence: 0.9
      }
    }
    const knowledge: ExtractionCandidate = {
      kind: 'knowledge',
      data: {
        characterId: 'hero',
        targetType: 'entity',
        targetId: 'city',
        propositionText: null,
        learnedAtTick: null,
        status: 'knows',
        quote: '他知道。',
        confidence: 0.8
      }
    }
    const foreshadow: ExtractionCandidate = {
      kind: 'foreshadow',
      data: {
        action: 'plant',
        title: '青铜钥匙的秘密',
        description: '伏笔。',
        relatedEntityIds: ['hero'],
        dueByChapterOrder: null,
        quote: '他握紧钥匙。',
        confidence: 0.8
      }
    }
    const suppress = makeOverride({
      action: 'suppress',
      matchKey: factSemanticKey(fact),
      payload: null
    })

    const result = applyFactOverridesToCandidates(
      [factCandidate(fact), event, factCandidate(otherFact), knowledge, foreshadow],
      [suppress]
    )

    expect(result).toEqual([event, factCandidate(otherFact), knowledge, foreshadow])
  })

  it('replaces matching facts, overlays provided fields, sets confidence 1, and keeps the quote', () => {
    const fact = makeFact()
    const key = factSemanticKey(fact)
    const payload: FactOverridePayload = {
      objectId: 'city',
      value: null,
      truthStatus: 'claim',
      narrativeMode: 'vision',
      timePrecision: 'exact',
      validFromTick: 4,
      validToTick: 9
    }

    const result = applyFactOverridesToCandidates(
      [factCandidate(fact)],
      [makeOverride({ id: 'replace-1', action: 'replace', matchKey: key, payload })]
    )

    expect(result).toHaveLength(1)
    expect(result[0]).toEqual(
      factCandidate({
        ...fact,
        objectId: 'city',
        value: null,
        truthStatus: 'claim',
        narrativeMode: 'vision',
        timePrecision: 'exact',
        validFromTick: 4,
        validToTick: 9,
        confidence: 1
      })
    )
  })

  it('matches semantic keys with normalization and leaves distinct keys untouched', () => {
    const fact = makeFact({ value: '   Ling  Shi ' })
    const override = makeOverride({
      action: 'replace',
      matchKey: factSemanticKey({ ...fact, value: 'ling shi' }),
      payload: { truthStatus: 'belief' }
    })

    const result = applyFactOverridesToCandidates([factCandidate(fact)], [override])

    expect(result).toEqual([
      factCandidate({ ...fact, truthStatus: 'belief', confidence: 1 })
    ])
  })

  it('appends asserts in override order after transformed candidates with defaults and author quote', () => {
    const fact = makeFact()
    const firstAssert = makeOverride({
      id: 'assert-1',
      action: 'assert',
      matchKey: factSemanticKey({
        subjectId: 'hero',
        predicate: 'uses_ability',
        objectId: null,
        value: '灵视'
      }),
      payload: {
        subjectId: 'hero',
        predicate: 'uses_ability',
        objectId: null,
        value: '灵视',
        truthStatus: 'true',
        narrativeMode: 'reality',
        timePrecision: 'unknown',
        validFromTick: null,
        validToTick: null
      },
      reason: '正文明确使用了能力'
    })
    const secondAssert = makeOverride({
      id: 'assert-2',
      action: 'assert',
      matchKey: factSemanticKey({
        subjectId: 'hero',
        predicate: 'owns',
        objectId: 'key',
        value: null
      }),
      payload: {
        subjectId: 'hero',
        predicate: 'owns',
        objectId: 'key',
        value: null
      },
      reason: '补上持有物'
    })

    const result = applyFactOverridesToCandidates([factCandidate(fact)], [firstAssert, secondAssert])

    expect(result).toHaveLength(3)
    expect(result[0]).toEqual(factCandidate(fact))
    expect(result[1]).toEqual(
      factCandidate({
        subjectId: 'hero',
        predicate: 'uses_ability',
        objectId: null,
        value: '灵视',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '作者修正：正文明确使用了能力',
        confidence: 1
      })
    )
    expect(result[2]).toEqual(
      factCandidate({
        subjectId: 'hero',
        predicate: 'owns',
        objectId: 'key',
        value: null,
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '作者修正：补上持有物',
        confidence: 1
      })
    )
  })

  it('truncates long assert reason quotes in synthetic candidates', () => {
    const longReason = `${'甲'.repeat(294)}😀${'乙'.repeat(500)}`
    const override = makeOverride({
      action: 'assert',
      matchKey: factSemanticKey({
        subjectId: 'hero',
        predicate: 'owns',
        objectId: 'key',
        value: null
      }),
      payload: {
        subjectId: 'hero',
        predicate: 'owns',
        objectId: 'key',
        value: null
      },
      reason: longReason
    })

    const result = applyFactOverridesToCandidates([], [override])

    expect(result).toHaveLength(1)
    expect(result[0]!.kind).toBe('fact')
    if (result[0]!.kind === 'fact') {
      expect(result[0]!.data.quote).toBe(`作者修正：${'甲'.repeat(294)}`)
      expect(result[0]!.data.quote.length).toBeLessThanOrEqual(300)
    }
  })

  it('does not append an assert when a remaining candidate or earlier assert already has the key', () => {
    const fact = makeFact({ subjectId: 'hero', predicate: 'has_ability', value: '灵视' })
    const key = factSemanticKey(fact)
    const existingAssert = makeOverride({
      id: 'assert-existing',
      action: 'assert',
      matchKey: key,
      payload: {
        subjectId: 'hero',
        predicate: 'has_ability',
        objectId: null,
        value: '灵视',
        truthStatus: 'true',
        narrativeMode: 'reality',
        timePrecision: 'unknown',
        validFromTick: null,
        validToTick: null
      },
      reason: '不应重复'
    })

    const withExisting = applyFactOverridesToCandidates(
      [factCandidate(fact)],
      [existingAssert]
    )
    expect(withExisting).toEqual([factCandidate(fact)])

    const duplicateA = makeOverride({
      id: 'assert-a',
      action: 'assert',
      matchKey: key,
      payload: {
        subjectId: 'hero',
        predicate: 'has_ability',
        objectId: null,
        value: '灵视'
      },
      reason: '第一次补充'
    })
    const duplicateB = makeOverride({
      id: 'assert-b',
      action: 'assert',
      matchKey: key,
      payload: {
        subjectId: 'hero',
        predicate: 'has_ability',
        objectId: null,
        value: '灵视'
      },
      reason: '第二次补充'
    })

    const noCandidates = applyFactOverridesToCandidates([], [duplicateA, duplicateB])
    expect(noCandidates).toHaveLength(1)
    expect(noCandidates[0]).toMatchObject({
      kind: 'fact',
      data: { quote: '作者修正：第一次补充', confidence: 1 }
    })
  })

  it('composes suppress then assert in order so the later assert wins', () => {
    const fact = makeFact()
    const key = factSemanticKey(fact)
    const suppress = makeOverride({
      id: 'suppress',
      action: 'suppress',
      matchKey: key,
      payload: null
    })
    const assert = makeOverride({
      id: 'assert',
      action: 'assert',
      matchKey: key,
      payload: {
        subjectId: 'hero',
        predicate: 'has_ability',
        objectId: null,
        value: '灵视'
      },
      reason: '重新补充'
    })

    expect(
      applyFactOverridesToCandidates([factCandidate(fact)], [suppress, assert])
    ).toEqual([
      factCandidate({
        ...fact,
        quote: '作者修正：重新补充',
        confidence: 1
      })
    ])
  })

  it('removes an asserted fact when a later suppress matches its key', () => {
    const key = factSemanticKey(makeFact())
    const assert = makeOverride({
      id: 'assert',
      action: 'assert',
      matchKey: key,
      payload: {
        subjectId: 'hero',
        predicate: 'has_ability',
        objectId: null,
        value: '灵视'
      },
      reason: '先补充'
    })
    const suppress = makeOverride({
      id: 'suppress',
      action: 'suppress',
      matchKey: key,
      payload: null
    })

    // With no candidate the assert appends, then the later suppress removes it.
    expect(applyFactOverridesToCandidates([], [assert, suppress])).toEqual([])
    // With the extracted candidate present the assert is a no-op, then suppress drops it.
    expect(
      applyFactOverridesToCandidates([factCandidate(makeFact())], [assert, suppress])
    ).toEqual([])
  })

  it('transforms replace chains in order and applies each replace to every matching candidate', () => {
    const fact = makeFact()
    const firstKey = factSemanticKey(fact)
    const secondKey = factSemanticKey({ ...fact, value: '预知' })
    const replaceOne = makeOverride({
      id: 'replace-1',
      action: 'replace',
      matchKey: firstKey,
      payload: { value: '预知' }
    })
    const replaceTwo = makeOverride({
      id: 'replace-2',
      action: 'replace',
      matchKey: secondKey,
      payload: { value: '幻视' }
    })

    const result = applyFactOverridesToCandidates(
      [factCandidate(fact), factCandidate(fact)],
      [replaceOne, replaceTwo]
    )

    expect(result).toEqual([
      factCandidate({ ...fact, value: '幻视', confidence: 1 }),
      factCandidate({ ...fact, value: '幻视', confidence: 1 })
    ])
  })

  it('drops the replaced key when a later suppress targets the new key', () => {
    const fact = makeFact()
    const factKey = factSemanticKey(fact)
    const replacedKey = factSemanticKey({ ...fact, value: '预知' })
    const event: ExtractionCandidate = {
      kind: 'event',
      data: {
        title: '雨夜低语',
        description: '低语。',
        participantIds: ['hero'],
        locationId: null,
        storyTick: 1,
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '雨夜低语',
        confidence: 0.9
      }
    }
    const replace = makeOverride({
      id: 'replace',
      action: 'replace',
      matchKey: factKey,
      payload: { value: '预知' }
    })
    const suppress = makeOverride({
      id: 'suppress',
      action: 'suppress',
      matchKey: replacedKey,
      payload: null
    })

    expect(
      applyFactOverridesToCandidates([factCandidate(fact), event], [replace, suppress])
    ).toEqual([event])
  })

  it('transforms an asserted fact through a later replace without leaving the original key behind', () => {
    const fact = makeFact()
    const factKey = factSemanticKey(fact)
    const assert = makeOverride({
      id: 'assert',
      action: 'assert',
      matchKey: factKey,
      payload: {
        subjectId: 'hero',
        predicate: 'has_ability',
        objectId: null,
        value: '灵视'
      },
      reason: '先补充'
    })
    const replace = makeOverride({
      id: 'replace',
      action: 'replace',
      matchKey: factKey,
      payload: { value: '预知' }
    })

    const result = applyFactOverridesToCandidates([], [assert, replace])

    expect(result).toEqual([
      factCandidate({
        ...fact,
        value: '预知',
        quote: '作者修正：先补充',
        confidence: 1
      })
    ])
  })
})
