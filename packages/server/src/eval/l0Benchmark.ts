import type {
  ChapterTime,
  ExtractedEvent,
  ExtractedFact,
  ExtractedForeshadow,
  ExtractionCandidate,
  L0Issue
} from '@novel-studio/core'
import { runL0, type L0Input } from '../services/l0'
import type { FactView, ForeshadowView, StateSlice } from '../services/stateSlice'

/**
 * Deterministic synthetic benchmark for the pure L0 consistency engine
 * (design §13.7). Each L0 rule contributes six injected-defect cases with the
 * exact dedup keys they must produce and four clean control variants that must
 * produce no issues. The harness is DB/AI-free so it can run as a regression
 * gate whenever L0 rules or extraction prompts change.
 */

export const L0_BENCHMARK_RULES = [
  'contradiction',
  'ability',
  'item',
  'dead',
  'timeline',
  'foreshadow_payoff',
  'foreshadow_overdue'
] as const

export type L0BenchmarkRule = (typeof L0_BENCHMARK_RULES)[number]

export interface L0BenchmarkCase {
  id: string
  rule: L0BenchmarkRule
  description: string
  /** Dedup keys the injected defect must produce; empty for clean controls. */
  expectedKeys: string[]
  input: L0Input
}

export interface L0BenchmarkRuleMetrics {
  rule: L0BenchmarkRule
  defectCases: number
  detected: number
  recall: number
  controlCases: number
  falsePositives: number
  falsePositiveRate: number
  exactMatches: number
  exactRate: number
}

export interface L0BenchmarkReport {
  totalCases: number
  defectCases: number
  detected: number
  recall: number
  controlCases: number
  falsePositives: number
  falsePositiveRate: number
  predictedPositives: number
  precision: number
  exactMatches: number
  exactRate: number
  rules: L0BenchmarkRuleMetrics[]
}

const DEFECT_VARIANTS = 6
const CONTROL_VARIANTS = 4

function chapterRange(index: number): { start: number; end: number; time: ChapterTime } {
  const start = 100 + index * 20
  const end = start + 100
  return { start, end, time: { label: `基准章${index + 1}`, startTick: start, endTick: end } }
}

function priorSlice(overrides: Partial<StateSlice> = {}): StateSlice {
  return {
    chapterOrder: 5,
    storyTick: 150,
    worldFacts: [],
    claims: [],
    knowledge: [],
    foreshadows: [],
    ...overrides
  }
}

function priorFact(overrides: Partial<FactView> = {}): FactView {
  return {
    id: 'prior-fact',
    subjectId: 'hero-0',
    predicate: 'has_ability',
    objectId: null,
    value: '影语',
    validFromTick: null,
    validToTick: null,
    timePrecision: 'approx',
    revealedInChapterId: 'baseline-chapter-1',
    revealedInOrder: 1,
    assertedInChapterId: 'baseline-chapter-1',
    sourceRevisionId: null,
    sourceQuote: '基准先验事实。',
    truthStatus: 'true',
    narrativeMode: 'reality',
    confidence: 0.92,
    ...overrides
  }
}

function priorForeshadow(overrides: Partial<ForeshadowView> = {}): ForeshadowView {
  return {
    id: 'baseline-foreshadow',
    title: '基准伏笔',
    description: '基准伏笔说明。',
    plantedChapterId: 'baseline-chapter-1',
    plantedInOrder: 1,
    plannedPayoffChapterId: null,
    dueByChapterId: null,
    dueByOrder: null,
    status: 'open',
    importance: 'high',
    relatedEntityIds: [],
    setupQuote: '基准伏笔引文。',
    ...overrides
  }
}

function factData(overrides: Partial<ExtractedFact> = {}): ExtractedFact {
  return {
    subjectId: 'hero-0',
    predicate: 'uses_ability',
    objectId: null,
    value: '影语',
    validFromTick: 150,
    validToTick: null,
    timePrecision: 'exact',
    narrativeMode: 'reality',
    truthStatus: 'true',
    quote: '基准候选引文。',
    confidence: 0.9,
    ...overrides
  }
}

function factCandidate(overrides: Partial<ExtractedFact> = {}): ExtractionCandidate {
  return { kind: 'fact', data: factData(overrides) }
}

function eventData(overrides: Partial<ExtractedEvent> = {}): ExtractedEvent {
  return {
    title: '基准事件',
    description: '基准事件说明。',
    participantIds: [],
    locationId: null,
    storyTick: 150,
    narrativeMode: 'reality',
    truthStatus: 'true',
    quote: '基准事件引文。',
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
    title: '基准伏笔',
    description: '基准伏笔说明。',
    relatedEntityIds: [],
    dueByChapterOrder: null,
    quote: '基准伏笔引文。',
    confidence: 0.9,
    ...overrides
  }
}

function foreshadowCandidate(overrides: Partial<ExtractedForeshadow> = {}): ExtractionCandidate {
  return { kind: 'foreshadow', data: foreshadowData(overrides) }
}

function normalizeTitle(title: string): string {
  return title.trim().toLocaleLowerCase('zh-CN')
}

function baseInput(
  index: number,
  options: {
    chapterOrder?: number
    prior?: Partial<StateSlice>
    candidates?: ExtractionCandidate[]
  } = {}
): L0Input {
  const range = chapterRange(index)
  return {
    chapterId: `benchmark-chapter-${index}`,
    chapterOrder: options.chapterOrder ?? 5,
    chapterTime: range.time,
    prior: priorSlice({ storyTick: range.start + 50, ...options.prior }),
    candidates: options.candidates ?? []
  }
}

// ---------------------------------------------------------------------------
// Rule 1: contradictory world facts
// ---------------------------------------------------------------------------

function contradictionCases(): L0BenchmarkCase[] {
  const cases: L0BenchmarkCase[] = []
  for (let index = 0; index < DEFECT_VARIANTS; index += 1) {
    const range = chapterRange(index)
    const subject = `hero-contradiction-${index}`
    const start = range.start + 10 + index
    const end = range.end - 10 - index
    if (index % 2 === 1) {
      cases.push({
        id: `contradiction-defect-${index}`,
        rule: 'contradiction',
        description: '同一角色在同一有界时间区间内既死亡又存活。',
        expectedKeys: [`l0:contradiction:${subject}:alive:false|true`],
        input: baseInput(index, {
          prior: {
            worldFacts: [
              priorFact({
                id: `prior-alive-${index}`,
                subjectId: subject,
                predicate: 'alive',
                value: 'false',
                validFromTick: start,
                validToTick: end,
                timePrecision: 'exact'
              })
            ]
          },
          candidates: [
            factCandidate({
              subjectId: subject,
              predicate: 'alive',
              value: 'true',
              validFromTick: start,
              validToTick: end,
              timePrecision: 'exact',
              quote: `候选断言角色${index}仍然存活。`
            })
          ]
        })
      })
      continue
    }
    const priorCity = `city-a-${index}`
    const candidateCity = `city-b-${index}`
    cases.push({
      id: `contradiction-defect-${index}`,
      rule: 'contradiction',
      description: '同一角色在同一时间位于两座不同的城市。',
      expectedKeys: [`l0:contradiction:${subject}:located_at:${priorCity}|${candidateCity}`],
      input: baseInput(index, {
        prior: {
          worldFacts: [
            priorFact({
              id: `prior-location-${index}`,
              subjectId: subject,
              predicate: 'located_at',
              value: null,
              objectId: priorCity,
              validFromTick: start,
              validToTick: end,
              timePrecision: 'exact'
            })
          ]
        },
        candidates: [
          factCandidate({
            subjectId: subject,
            predicate: 'located_at',
            value: null,
            objectId: candidateCity,
            validFromTick: start,
            validToTick: end,
            timePrecision: 'exact',
            quote: `候选称角色${index}出现在另一座城市。`
          })
        ]
      })
    })
  }

  for (let index = 0; index < CONTROL_VARIANTS; index += 1) {
    const range = chapterRange(index)
    const subject = `hero-contradiction-control-${index}`
    const city = `city-${index}`
    const otherCity = `city-other-${index}`
    const start = range.start + 10
    const end = range.end - 10
    const priorLocated = priorFact({
      subjectId: subject,
      predicate: 'located_at',
      objectId: city,
      validFromTick: start,
      validToTick: end,
      timePrecision: 'exact'
    })
    if (index === 0) {
      cases.push({
        id: `contradiction-control-${index}`,
        rule: 'contradiction',
        description: '前后事实取值一致。',
        expectedKeys: [],
        input: baseInput(index, {
          prior: { worldFacts: [priorLocated] },
          candidates: [
            factCandidate({
              subjectId: subject,
              predicate: 'located_at',
              objectId: city,
              validFromTick: start,
              validToTick: end,
              timePrecision: 'exact'
            })
          ]
        })
      })
    } else if (index === 1) {
      cases.push({
        id: `contradiction-control-${index}`,
        rule: 'contradiction',
        description: '取值不同但有效期不重叠。',
        expectedKeys: [],
        input: baseInput(index, {
          prior: {
            worldFacts: [
              priorFact({
                subjectId: subject,
                predicate: 'located_at',
                objectId: city,
                validFromTick: start,
                validToTick: start + 20,
                timePrecision: 'exact'
              })
            ]
          },
          candidates: [
            factCandidate({
              subjectId: subject,
              predicate: 'located_at',
              objectId: otherCity,
              validFromTick: start + 30,
              validToTick: end,
              timePrecision: 'exact'
            })
          ]
        })
      })
    } else if (index === 2) {
      cases.push({
        id: `contradiction-control-${index}`,
        rule: 'contradiction',
        description: '候选是传闻/不确定信息，不进入世界状态冲突检查。',
        expectedKeys: [],
        input: baseInput(index, {
          prior: { worldFacts: [priorLocated] },
          candidates: [
            factCandidate({
              subjectId: subject,
              predicate: 'located_at',
              objectId: otherCity,
              validFromTick: start,
              validToTick: end,
              timePrecision: 'exact',
              truthStatus: 'claim'
            })
          ]
        })
      })
    } else {
      cases.push({
        id: `contradiction-control-${index}`,
        rule: 'contradiction',
        description: '低置信度候选不参与 L0 规则。',
        expectedKeys: [],
        input: baseInput(index, {
          prior: { worldFacts: [priorLocated] },
          candidates: [
            factCandidate({
              subjectId: subject,
              predicate: 'located_at',
              objectId: otherCity,
              validFromTick: start,
              validToTick: end,
              timePrecision: 'exact',
              confidence: 0.5
            })
          ]
        })
      })
    }
  }
  return cases
}

// ---------------------------------------------------------------------------
// Rule 2: uses_ability without an active has_ability
// ---------------------------------------------------------------------------

function abilityCases(): L0BenchmarkCase[] {
  const cases: L0BenchmarkCase[] = []
  for (let index = 0; index < DEFECT_VARIANTS; index += 1) {
    const range = chapterRange(index)
    const subject = `hero-ability-${index}`
    const ability = `影语-${index}`
    cases.push({
      id: `ability-defect-${index}`,
      rule: 'ability',
      description: '角色使用了从未习得的能力。',
      expectedKeys: [`l0:ability:${subject}`],
      input: baseInput(index, {
        candidates: [
          factCandidate({
            subjectId: subject,
            predicate: 'uses_ability',
            value: ability,
            validFromTick: range.start + 20 + index,
            timePrecision: 'exact',
            quote: `角色${index}凭空使用了能力。`
          })
        ]
      })
    })
  }

  for (let index = 0; index < CONTROL_VARIANTS; index += 1) {
    const range = chapterRange(index)
    const subject = `hero-ability-control-${index}`
    const ability = `影语-${index}`
    const useTick = range.start + 30
    const useCandidate = factCandidate({
      subjectId: subject,
      predicate: 'uses_ability',
      value: ability,
      validFromTick: useTick,
      timePrecision: 'exact',
      ...(index === 2 ? { confidence: 0.5 } : {}),
      ...(index === 3 ? { narrativeMode: 'dream' as const } : {})
    })
    if (index <= 1) {
      cases.push({
        id: `ability-control-${index}`,
        rule: 'ability',
        description:
          index === 0
            ? '使用前已习得且时间范围覆盖使用时刻。'
            : '已习得事实为开放区间近似精度。',
        expectedKeys: [],
        input: baseInput(index, {
          prior: {
            worldFacts: [
              priorFact({
                subjectId: subject,
                predicate: 'has_ability',
                value: ability,
                validFromTick: index === 0 ? range.start - 10 : null,
                validToTick: null,
                timePrecision: index === 0 ? 'exact' : 'approx'
              })
            ]
          },
          candidates: [useCandidate]
        })
      })
    } else {
      cases.push({
        id: `ability-control-${index}`,
        rule: 'ability',
        description:
          index === 2 ? '低置信度使用候选被忽略。' : '梦境叙述中的使用不进入世界状态检查。',
        expectedKeys: [],
        input: baseInput(index, { candidates: [useCandidate] })
      })
    }
  }
  return cases
}

// ---------------------------------------------------------------------------
// Rule 3: uses_item without an active owns fact
// ---------------------------------------------------------------------------

function itemCases(): L0BenchmarkCase[] {
  const cases: L0BenchmarkCase[] = []
  for (let index = 0; index < DEFECT_VARIANTS; index += 1) {
    const range = chapterRange(index)
    const subject = `hero-item-${index}`
    const item = `item-${index}`
    cases.push({
      id: `item-defect-${index}`,
      rule: 'item',
      description: '角色使用了从未持有的物品。',
      expectedKeys: [`l0:item:${subject}:${item}`],
      input: baseInput(index, {
        candidates: [
          factCandidate({
            subjectId: subject,
            predicate: 'uses_item',
            objectId: item,
            value: null,
            validFromTick: range.start + 20 + index,
            timePrecision: 'exact',
            quote: `角色${index}凭空使用了物品。`
          })
        ]
      })
    })
  }

  for (let index = 0; index < CONTROL_VARIANTS; index += 1) {
    const range = chapterRange(index)
    const subject = `hero-item-control-${index}`
    const item = `item-${index}`
    const useTick = range.start + 30
    const useCandidate = factCandidate({
      subjectId: subject,
      predicate: 'uses_item',
      objectId: item,
      value: null,
      validFromTick: useTick,
      timePrecision: 'exact',
      ...(index === 2 ? { confidence: 0.4 } : {}),
      ...(index === 3 ? { narrativeMode: 'dream' as const } : {})
    })
    if (index <= 1) {
      cases.push({
        id: `item-control-${index}`,
        rule: 'item',
        description:
          index === 0
            ? '使用前已持有且时间范围覆盖使用时刻。'
            : '持有事实为开放区间近似精度。',
        expectedKeys: [],
        input: baseInput(index, {
          prior: {
            worldFacts: [
              priorFact({
                subjectId: subject,
                predicate: 'owns',
                objectId: item,
                value: null,
                validFromTick: index === 0 ? range.start - 10 : null,
                validToTick: null,
                timePrecision: index === 0 ? 'exact' : 'approx'
              })
            ]
          },
          candidates: [useCandidate]
        })
      })
    } else {
      cases.push({
        id: `item-control-${index}`,
        rule: 'item',
        description:
          index === 2 ? '低置信度使用候选被忽略。' : '梦境叙述中的使用不进入世界状态检查。',
        expectedKeys: [],
        input: baseInput(index, { candidates: [useCandidate] })
      })
    }
  }
  return cases
}

// ---------------------------------------------------------------------------
// Rule 4: dead participant acting in a true/reality event
// ---------------------------------------------------------------------------

function deadCases(): L0BenchmarkCase[] {
  const cases: L0BenchmarkCase[] = []
  for (let index = 0; index < DEFECT_VARIANTS; index += 1) {
    const range = chapterRange(index)
    const subject = `hero-dead-${index}`
    cases.push({
      id: `dead-defect-${index}`,
      rule: 'dead',
      description: '已确认死亡的角色参与了真实事件。',
      expectedKeys: [`l0:dead:${subject}`],
      input: baseInput(index, {
        prior: {
          worldFacts: [
            priorFact({
              subjectId: subject,
              predicate: 'alive',
              value: 'false',
              validFromTick: range.start - 10,
              validToTick: range.end + 10,
              timePrecision: 'exact'
            })
          ]
        },
        candidates: [
          eventCandidate({
            title: `死亡后行动${index}`,
            participantIds: [subject],
            storyTick: range.start + 30,
            quote: `已死亡的角色${index}再次出现。`
          })
        ]
      })
    })
  }

  for (let index = 0; index < CONTROL_VARIANTS; index += 1) {
    const range = chapterRange(index)
    const subject = `hero-dead-control-${index}`
    const deadFact = (validFromTick: number, validToTick: number): FactView =>
      priorFact({
        subjectId: subject,
        predicate: 'alive',
        value: 'false',
        validFromTick,
        validToTick,
        timePrecision: 'exact'
      })
    if (index === 0) {
      cases.push({
        id: `dead-control-${index}`,
        rule: 'dead',
        description: '回忆（flashback）事件中的已死亡角色不触发死亡规则。',
        expectedKeys: [],
        input: baseInput(index, {
          prior: { worldFacts: [deadFact(range.start - 10, range.end + 10)] },
          candidates: [
            eventCandidate({
              title: `回忆中的角色${index}`,
              participantIds: [subject],
              storyTick: range.start + 30,
              narrativeMode: 'flashback'
            })
          ]
        })
      })
    } else if (index === 1) {
      cases.push({
        id: `dead-control-${index}`,
        rule: 'dead',
        description: '角色存活时参与事件。',
        expectedKeys: [],
        input: baseInput(index, {
          prior: {
            worldFacts: [
              priorFact({
                subjectId: subject,
                predicate: 'alive',
                value: 'true',
                validFromTick: range.start - 10,
                validToTick: range.end + 10,
                timePrecision: 'exact'
              })
            ]
          },
          candidates: [
            eventCandidate({
              title: `存活角色行动${index}`,
              participantIds: [subject],
              storyTick: range.start + 30
            })
          ]
        })
      })
    } else if (index === 2) {
      cases.push({
        id: `dead-control-${index}`,
        rule: 'dead',
        description: '死亡状态的有效区间不覆盖事件时间。',
        expectedKeys: [],
        input: baseInput(index, {
          prior: { worldFacts: [deadFact(range.start - 30, range.start - 5)] },
          candidates: [
            eventCandidate({
              title: `死亡区间外行动${index}`,
              participantIds: [subject],
              storyTick: range.start + 30
            })
          ]
        })
      })
    } else {
      cases.push({
        id: `dead-control-${index}`,
        rule: 'dead',
        description: '事件参与者不是已死亡的角色。',
        expectedKeys: [],
        input: baseInput(index, {
          prior: { worldFacts: [deadFact(range.start - 10, range.end + 10)] },
          candidates: [
            eventCandidate({
              title: `其他角色行动${index}`,
              participantIds: [`other-${index}`],
              storyTick: range.start + 30
            })
          ]
        })
      })
    }
  }
  return cases
}

// ---------------------------------------------------------------------------
// Rule 5: timeline (event outside chapter range, inverted fact interval)
// ---------------------------------------------------------------------------

function timelineCases(): L0BenchmarkCase[] {
  const cases: L0BenchmarkCase[] = []
  for (let index = 0; index < DEFECT_VARIANTS; index += 1) {
    const range = chapterRange(index)
    if (index % 2 === 0) {
      const title = `超界事件${index}`
      cases.push({
        id: `timeline-defect-${index}`,
        rule: 'timeline',
        description: '真实事件的故事时间超出本章范围。',
        expectedKeys: [`l0:timeline:event:${normalizeTitle(title)}`],
        input: baseInput(index, {
          candidates: [
            eventCandidate({
              title,
              storyTick: range.end + 5 + index,
              quote: `事件${index}发生在章节范围之外。`
            })
          ]
        })
      })
    } else {
      const subject = `hero-timeline-${index}`
      cases.push({
        id: `timeline-defect-${index}`,
        rule: 'timeline',
        description: '候选事实的生效区间起点晚于终点。',
        expectedKeys: [`l0:timeline:fact:${subject}:has_ability`],
        input: baseInput(index, {
          candidates: [
            factCandidate({
              subjectId: subject,
              predicate: 'has_ability',
              value: `倒置能力-${index}`,
              validFromTick: range.start + 80,
              validToTick: range.start + 40,
              timePrecision: 'exact',
              quote: `事实${index}的时间区间倒置。`
            })
          ]
        })
      })
    }
  }

  for (let index = 0; index < CONTROL_VARIANTS; index += 1) {
    const range = chapterRange(index)
    if (index === 0) {
      cases.push({
        id: `timeline-control-${index}`,
        rule: 'timeline',
        description: '事件时间位于本章范围内。',
        expectedKeys: [],
        input: baseInput(index, {
          candidates: [
            eventCandidate({ title: `正常事件${index}`, storyTick: range.start + 50 })
          ]
        })
      })
    } else if (index === 1) {
      cases.push({
        id: `timeline-control-${index}`,
        rule: 'timeline',
        description: '事实生效区间起点不晚于终点。',
        expectedKeys: [],
        input: baseInput(index, {
          candidates: [
            factCandidate({
              subjectId: `hero-timeline-control-${index}`,
              predicate: 'has_ability',
              value: `正常能力-${index}`,
              validFromTick: range.start + 10,
              validToTick: range.start + 60,
              timePrecision: 'exact'
            })
          ]
        })
      })
    } else if (index === 2) {
      cases.push({
        id: `timeline-control-${index}`,
        rule: 'timeline',
        description: '事件时间未知时不触发超范围规则。',
        expectedKeys: [],
        input: baseInput(index, {
          candidates: [eventCandidate({ title: `时间未知事件${index}`, storyTick: null })]
        })
      })
    } else {
      cases.push({
        id: `timeline-control-${index}`,
        rule: 'timeline',
        description: '低置信度的倒置区间候选被忽略。',
        expectedKeys: [],
        input: baseInput(index, {
          candidates: [
            factCandidate({
              subjectId: `hero-timeline-control-${index}`,
              predicate: 'has_ability',
              value: `低置信能力-${index}`,
              validFromTick: range.start + 80,
              validToTick: range.start + 40,
              timePrecision: 'exact',
              confidence: 0.5
            })
          ]
        })
      })
    }
  }
  return cases
}

// ---------------------------------------------------------------------------
// Rule 6: foreshadow payoff without a plant
// ---------------------------------------------------------------------------

function foreshadowPayoffCases(): L0BenchmarkCase[] {
  const cases: L0BenchmarkCase[] = []
  for (let index = 0; index < DEFECT_VARIANTS; index += 1) {
    const title = `断剑伏笔${index}`
    cases.push({
      id: `foreshadow-payoff-defect-${index}`,
      rule: 'foreshadow_payoff',
      description: '本章回收了一个从未埋设的伏笔。',
      expectedKeys: [`l0:foreshadow:${normalizeTitle(title)}`],
      input: baseInput(index, {
        candidates: [
          foreshadowCandidate({
            action: 'payoff',
            title,
            quote: `他拔出了那把${title}。`
          })
        ]
      })
    })
  }

  for (let index = 0; index < CONTROL_VARIANTS; index += 1) {
    if (index === 0) {
      const title = `先验伏笔${index}`
      cases.push({
        id: `foreshadow-payoff-control-${index}`,
        rule: 'foreshadow_payoff',
        description: '回收的伏笔在先验状态中已有埋设。',
        expectedKeys: [],
        input: baseInput(index, {
          prior: { foreshadows: [priorForeshadow({ title, dueByOrder: null })] },
          candidates: [foreshadowCandidate({ action: 'payoff', title })]
        })
      })
    } else if (index === 1) {
      const title = `先埋后收${index}`
      cases.push({
        id: `foreshadow-payoff-control-${index}`,
        rule: 'foreshadow_payoff',
        description: '同一章内先埋设再回收。',
        expectedKeys: [],
        input: baseInput(index, {
          candidates: [
            foreshadowCandidate({ action: 'plant', title }),
            foreshadowCandidate({ action: 'payoff', title })
          ]
        })
      })
    } else if (index === 2) {
      const title = `低置信回收${index}`
      cases.push({
        id: `foreshadow-payoff-control-${index}`,
        rule: 'foreshadow_payoff',
        description: '低置信度的回收候选被忽略。',
        expectedKeys: [],
        input: baseInput(index, {
          candidates: [foreshadowCandidate({ action: 'payoff', title, confidence: 0.5 })]
        })
      })
    } else {
      const title = `只埋不收${index}`
      cases.push({
        id: `foreshadow-payoff-control-${index}`,
        rule: 'foreshadow_payoff',
        description: '仅埋设伏笔不触发回收规则。',
        expectedKeys: [],
        input: baseInput(index, {
          candidates: [foreshadowCandidate({ action: 'plant', title })]
        })
      })
    }
  }
  return cases
}

// ---------------------------------------------------------------------------
// Rule 7: overdue open foreshadow
// ---------------------------------------------------------------------------

function foreshadowOverdueCases(): L0BenchmarkCase[] {
  const cases: L0BenchmarkCase[] = []
  for (let index = 0; index < DEFECT_VARIANTS; index += 1) {
    const chapterOrder = 5 + index
    const foreshadowId = `foreshadow-overdue-${index}`
    cases.push({
      id: `foreshadow-overdue-defect-${index}`,
      rule: 'foreshadow_overdue',
      description: '未回收的伏笔已超过计划回收章节。',
      expectedKeys: [`l0:foreshadow-overdue:${foreshadowId}`],
      input: baseInput(index, {
        chapterOrder,
        prior: {
          foreshadows: [
            priorForeshadow({
              id: foreshadowId,
              title: `逾期伏笔${index}`,
              dueByOrder: chapterOrder - 1
            })
          ]
        }
      })
    })
  }

  for (let index = 0; index < CONTROL_VARIANTS; index += 1) {
    const chapterOrder = 5 + index
    if (index === 0) {
      cases.push({
        id: `foreshadow-overdue-control-${index}`,
        rule: 'foreshadow_overdue',
        description: '伏笔回收期限尚未到达。',
        expectedKeys: [],
        input: baseInput(index, {
          chapterOrder,
          prior: {
            foreshadows: [
              priorForeshadow({ id: `due-later-${index}`, dueByOrder: chapterOrder + 1 })
            ]
          }
        })
      })
    } else if (index === 1) {
      cases.push({
        id: `foreshadow-overdue-control-${index}`,
        rule: 'foreshadow_overdue',
        description: '未设置计划回收章节的伏笔不会逾期。',
        expectedKeys: [],
        input: baseInput(index, {
          chapterOrder,
          prior: {
            foreshadows: [priorForeshadow({ id: `due-none-${index}`, dueByOrder: null })]
          }
        })
      })
    } else if (index === 2) {
      const title = `本章回收${index}`
      cases.push({
        id: `foreshadow-overdue-control-${index}`,
        rule: 'foreshadow_overdue',
        description: '到期伏笔在本章被回收。',
        expectedKeys: [],
        input: baseInput(index, {
          chapterOrder,
          prior: {
            foreshadows: [
              priorForeshadow({
                id: `due-paid-${index}`,
                title,
                dueByOrder: chapterOrder - 1
              })
            ]
          },
          candidates: [foreshadowCandidate({ action: 'payoff', title })]
        })
      })
    } else {
      const title = `旧案伏笔${index}`
      cases.push({
        id: `foreshadow-overdue-control-${index}`,
        rule: 'foreshadow_overdue',
        description: '到期伏笔被带去首尾空白差异的标题回收。',
        expectedKeys: [],
        input: baseInput(index, {
          chapterOrder,
          prior: {
            foreshadows: [
              priorForeshadow({
                id: `due-normalized-${index}`,
                title,
                dueByOrder: chapterOrder
              })
            ]
          },
          candidates: [foreshadowCandidate({ action: 'payoff', title: `  ${title}  ` })]
        })
      })
    }
  }
  return cases
}

/** Builds the deterministic L0 benchmark cases (70 total: 6 defects + 4 controls per rule). */
export function buildL0BenchmarkCases(): L0BenchmarkCase[] {
  return [
    ...contradictionCases(),
    ...abilityCases(),
    ...itemCases(),
    ...deadCases(),
    ...timelineCases(),
    ...foreshadowPayoffCases(),
    ...foreshadowOverdueCases()
  ]
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 1 : round4(numerator / denominator)
}

function sameKeys(actual: readonly string[], expected: readonly string[]): boolean {
  if (actual.length !== expected.length) {
    return false
  }
  const left = [...actual].sort()
  const right = [...expected].sort()
  return left.every((key, index) => key === right[index])
}

interface RuleAccumulator {
  defectCases: number
  detected: number
  controlCases: number
  falsePositives: number
  exactMatches: number
}

function emptyAccumulator(): RuleAccumulator {
  return { defectCases: 0, detected: 0, controlCases: 0, falsePositives: 0, exactMatches: 0 }
}

/**
 * Runs `runL0` over the benchmark cases and aggregates recall, false-positive
 * rate, prediction precision, and exact-match rate overall and per rule.
 */
export function runL0Benchmark(
  cases: readonly L0BenchmarkCase[] = buildL0BenchmarkCases()
): L0BenchmarkReport {
  const accumulators = new Map<L0BenchmarkRule, RuleAccumulator>()
  for (const rule of L0_BENCHMARK_RULES) {
    accumulators.set(rule, emptyAccumulator())
  }
  let predictedPositives = 0

  for (const testCase of cases) {
    const bucket = accumulators.get(testCase.rule)
    if (bucket === undefined) {
      throw new Error(`未知的 L0 评测规则：${String(testCase.rule)}`)
    }
    const issues: L0Issue[] = runL0(testCase.input)
    const actualKeys = issues.map((issue) => issue.dedupKey)
    predictedPositives += actualKeys.length

    if (testCase.expectedKeys.length > 0) {
      bucket.defectCases += 1
      if (testCase.expectedKeys.every((key) => actualKeys.includes(key))) {
        bucket.detected += 1
      }
    } else {
      bucket.controlCases += 1
      if (actualKeys.length > 0) {
        bucket.falsePositives += 1
      }
    }
    if (sameKeys(actualKeys, testCase.expectedKeys)) {
      bucket.exactMatches += 1
    }
  }

  const rules: L0BenchmarkRuleMetrics[] = L0_BENCHMARK_RULES.map((rule) => {
    const bucket = accumulators.get(rule) ?? emptyAccumulator()
    const total = bucket.defectCases + bucket.controlCases
    return {
      rule,
      defectCases: bucket.defectCases,
      detected: bucket.detected,
      recall: ratio(bucket.detected, bucket.defectCases),
      controlCases: bucket.controlCases,
      falsePositives: bucket.falsePositives,
      falsePositiveRate: ratio(bucket.falsePositives, bucket.controlCases),
      exactMatches: bucket.exactMatches,
      exactRate: ratio(bucket.exactMatches, total)
    }
  })

  const defectCases = rules.reduce((sum, entry) => sum + entry.defectCases, 0)
  const detected = rules.reduce((sum, entry) => sum + entry.detected, 0)
  const controlCases = rules.reduce((sum, entry) => sum + entry.controlCases, 0)
  const falsePositives = rules.reduce((sum, entry) => sum + entry.falsePositives, 0)
  const exactMatches = rules.reduce((sum, entry) => sum + entry.exactMatches, 0)
  const totalCases = defectCases + controlCases

  return {
    totalCases,
    defectCases,
    detected,
    recall: ratio(detected, defectCases),
    controlCases,
    falsePositives,
    falsePositiveRate: ratio(falsePositives, controlCases),
    predictedPositives,
    precision: predictedPositives === 0 ? 1 : round4(detected / predictedPositives),
    exactMatches,
    exactRate: ratio(exactMatches, totalCases),
    rules
  }
}
