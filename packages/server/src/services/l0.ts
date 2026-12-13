import type {
  ChapterTime,
  ExtractedEvent,
  ExtractedFact,
  ExtractedForeshadow,
  ExtractionCandidate,
  L0Issue,
  L0Severity
} from '@novel-studio/core'
import type { FactView, StateSlice } from './stateSlice'

/**
 * Pure deterministic L0 rule engine for one chapter revision.
 *
 * Input is the committed state slice at chapter N plus the current revision's
 * high-confidence extraction candidates. Nothing here reads the database or
 * calls AI: Task 5 persists the returned issues, Task 6 blocks commit on the
 * blockers.
 */

export interface L0Input {
  chapterId: string
  chapterOrder: number
  chapterTime: ChapterTime
  prior: StateSlice
  candidates: ExtractionCandidate[]
}

/** Only candidates at or above this confidence participate in any rule. */
export const L0_HIGH_CONFIDENCE = 0.8

const WORLD_NARRATIVE_MODES: ReadonlySet<ExtractedFact['narrativeMode']> = new Set([
  'reality',
  'flashback'
])
const ACTION_PREDICATES: ReadonlySet<ExtractedFact['predicate']> = new Set([
  'uses_ability',
  'uses_item'
])

const SEVERITY_RANK: Record<L0Severity, number> = {
  blocker: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4
}

const RULE = {
  contradiction: 1,
  ability: 2,
  item: 3,
  dead: 4,
  timeline: 5,
  foreshadowPayoff: 6,
  foreshadowOverdue: 7
} as const

interface RankedIssue {
  rule: number
  issue: L0Issue
}

interface TickInterval {
  validFromTick: number | null
  validToTick: number | null
}

interface TickRange {
  start: number
  end: number
}

interface ComparableFact extends TickInterval {
  subjectId: string | null
  predicate: ExtractedFact['predicate']
  objectId: string | null
  value: string | null
  timePrecision: ExtractedFact['timePrecision']
  quote: string | null
}

function isHighConfidence(confidence: number): boolean {
  return confidence >= L0_HIGH_CONFIDENCE
}

function highConfidenceFacts(candidates: readonly ExtractionCandidate[]): ExtractedFact[] {
  const facts: ExtractedFact[] = []
  for (const candidate of candidates) {
    if (candidate.kind === 'fact' && isHighConfidence(candidate.data.confidence)) {
      facts.push(candidate.data)
    }
  }
  return facts
}

function highConfidenceEvents(candidates: readonly ExtractionCandidate[]): ExtractedEvent[] {
  const events: ExtractedEvent[] = []
  for (const candidate of candidates) {
    if (candidate.kind === 'event' && isHighConfidence(candidate.data.confidence)) {
      events.push(candidate.data)
    }
  }
  return events
}

function highConfidenceForeshadows(
  candidates: readonly ExtractionCandidate[]
): ExtractedForeshadow[] {
  const foreshadows: ExtractedForeshadow[] = []
  for (const candidate of candidates) {
    if (candidate.kind === 'foreshadow' && isHighConfidence(candidate.data.confidence)) {
      foreshadows.push(candidate.data)
    }
  }
  return foreshadows
}

/** Only true facts narrated as reality/flashback enter the physical checks. */
function isWorldFact(fact: Pick<ExtractedFact, 'truthStatus' | 'narrativeMode'>): boolean {
  return fact.truthStatus === 'true' && WORLD_NARRATIVE_MODES.has(fact.narrativeMode)
}

/** Null object/value means "no comparable value"; otherwise compare text or ids. */
function objectKey(objectId: string | null, value: string | null): string {
  return objectId ?? value ?? ''
}

function normalizeTitle(title: string): string {
  return title.trim().toLocaleLowerCase('zh-CN')
}

/** Chapter bounds are usable only when both ends are known (Task 1 ruling). */
function knownChapterRange(chapterTime: ChapterTime): TickRange | null {
  const { startTick, endTick } = chapterTime
  if (startTick === null || endTick === null) {
    return null
  }
  return { start: startTick, end: endTick }
}

/** Single reference tick for state checks; prefers the state slice's tick. */
function chapterReferenceTick(input: L0Input): number | null {
  if (input.prior.storyTick !== null) {
    return input.prior.storyTick
  }
  const range = knownChapterRange(input.chapterTime)
  return range === null ? null : range.start
}

/** Chapter start for event checks: the known range start, else the slice tick. */
function chapterStartTick(input: L0Input): number | null {
  const range = knownChapterRange(input.chapterTime)
  if (range !== null) {
    return range.start
  }
  return input.prior.storyTick
}

function isValidAt(interval: TickInterval, tick: number | null): boolean {
  if (tick === null) {
    return true
  }
  if (interval.validFromTick !== null && interval.validFromTick > tick) {
    return false
  }
  if (interval.validToTick !== null && interval.validToTick <= tick) {
    return false
  }
  return true
}

function intervalsOverlap(left: TickInterval, right: TickInterval): boolean {
  const from = Math.max(
    left.validFromTick ?? Number.NEGATIVE_INFINITY,
    right.validFromTick ?? Number.NEGATIVE_INFINITY
  )
  const to = Math.min(
    left.validToTick ?? Number.POSITIVE_INFINITY,
    right.validToTick ?? Number.POSITIVE_INFINITY
  )
  return from < to
}

/** Both facts valid on at least one integer tick inside the inclusive range. */
function intervalsOverlapInRange(
  left: TickInterval,
  right: TickInterval,
  range: TickRange
): boolean {
  const from = Math.max(
    left.validFromTick ?? Number.NEGATIVE_INFINITY,
    right.validFromTick ?? Number.NEGATIVE_INFINITY,
    range.start
  )
  const toExclusive = Math.min(
    left.validToTick ?? Number.POSITIVE_INFINITY,
    right.validToTick ?? Number.POSITIVE_INFINITY,
    range.end + 1
  )
  return from < toExclusive
}

function toComparable(fact: FactView): ComparableFact {
  return {
    subjectId: fact.subjectId,
    predicate: fact.predicate,
    objectId: fact.objectId,
    value: fact.value,
    validFromTick: fact.validFromTick,
    validToTick: fact.validToTick,
    timePrecision: fact.timePrecision,
    quote: fact.sourceQuote
  }
}

function candidateToComparable(fact: ExtractedFact): ComparableFact {
  return {
    subjectId: fact.subjectId,
    predicate: fact.predicate,
    objectId: fact.objectId,
    value: fact.value,
    validFromTick: fact.validFromTick,
    validToTick: fact.validToTick,
    timePrecision: fact.timePrecision,
    quote: fact.quote
  }
}

interface ContradictionPair {
  left: ComparableFact
  right: ComparableFact
  /** True when either side's precision makes a hard block unsafe. */
  uncertainPrecision: boolean
  /** The newly asserted candidate quote; prior-only facts have no anchor. */
  quote: string | null
}

function contradictionPairs(input: L0Input, candidates: ExtractedFact[]): ContradictionPair[] {
  const pairs: ContradictionPair[] = []
  const priorFacts = input.prior.worldFacts.map(toComparable)
  const candidateFacts = candidates.map(candidateToComparable)

  for (const candidate of candidateFacts) {
    for (const prior of priorFacts) {
      pairs.push({
        left: candidate,
        right: prior,
        uncertainPrecision: candidate.timePrecision === 'unknown',
        quote: candidate.quote
      })
    }
  }

  for (let index = 0; index < candidateFacts.length; index += 1) {
    for (let other = index + 1; other < candidateFacts.length; other += 1) {
      const left = candidateFacts[index]
      const right = candidateFacts[other]
      pairs.push({
        left,
        right,
        uncertainPrecision: left.timePrecision === 'unknown' || right.timePrecision === 'unknown',
        quote: left.quote ?? right.quote
      })
    }
  }

  return pairs
}

function contradictionOverlap(
  left: TickInterval,
  right: TickInterval,
  input: L0Input
): { overlaps: boolean; timeKnown: boolean } {
  const range = knownChapterRange(input.chapterTime)
  if (range !== null) {
    return { overlaps: intervalsOverlapInRange(left, right, range), timeKnown: true }
  }
  if (input.prior.storyTick !== null) {
    const tick = input.prior.storyTick
    return {
      overlaps: isValidAt(left, tick) && isValidAt(right, tick),
      timeKnown: true
    }
  }
  return { overlaps: intervalsOverlap(left, right), timeKnown: false }
}

function isFalseAliveValue(value: string | null): boolean {
  return value !== null && value.trim().toLocaleLowerCase('zh-CN') === 'false'
}

function hasActiveStateFact(
  priorFacts: readonly FactView[],
  candidateFacts: readonly ExtractedFact[],
  predicate: ExtractedFact['predicate'],
  subjectId: string,
  tick: number | null,
  requiresObjectKey: string | null = null
): boolean {
  const matches = (fact: {
    subjectId: string | null
    predicate: ExtractedFact['predicate']
    objectId: string | null
    value: string | null
    validFromTick: number | null
    validToTick: number | null
  }): boolean => {
    if (fact.predicate !== predicate || fact.subjectId !== subjectId) {
      return false
    }
    if (requiresObjectKey !== null && objectKey(fact.objectId, fact.value) !== requiresObjectKey) {
      return false
    }
    return isValidAt(fact, tick)
  }
  return priorFacts.some(matches) || candidateFacts.some(matches)
}

/**
 * Runs every deterministic L0 rule and returns deduped issues: blockers first,
 * then remaining severities in rule order, with stable keys within each rule.
 */
export function runL0(input: L0Input): L0Issue[] {
  const collected: RankedIssue[] = []
  const add = (rule: number, issue: L0Issue): void => {
    collected.push({ rule, issue })
  }

  const facts = highConfidenceFacts(input.candidates)
  const worldFacts = facts.filter(isWorldFact)
  const events = highConfidenceEvents(input.candidates)
  const foreshadows = highConfidenceForeshadows(input.candidates)

  // Rule 1: contradictory active world facts with overlapping validity.
  for (const pair of contradictionPairs(input, worldFacts)) {
    const { left, right } = pair
    if (left.subjectId !== right.subjectId || left.predicate !== right.predicate) {
      continue
    }
    if (ACTION_PREDICATES.has(left.predicate)) {
      continue
    }
    const leftKey = objectKey(left.objectId, left.value)
    const rightKey = objectKey(right.objectId, right.value)
    if (leftKey === rightKey) {
      continue
    }

    const overlap = contradictionOverlap(left, right, input)
    if (!overlap.overlaps) {
      continue
    }

    const subject = left.subjectId ?? ''
    const [firstKey, secondKey] = leftKey <= rightKey ? [leftKey, rightKey] : [rightKey, leftKey]
    const uncertain = pair.uncertainPrecision || !overlap.timeKnown
    const severity: L0Severity = uncertain ? 'medium' : 'blocker'
    add(RULE.contradiction, {
      severity,
      category: 'consistency',
      title: uncertain ? '事实冲突待确认' : '事实冲突',
      description: uncertain
        ? `主体「${subject}」的「${left.predicate}」存在不同取值：「${firstKey}」与「${secondKey}」，但时间信息不足，无法确认是否同时成立。`
        : `主体「${subject}」的「${left.predicate}」同时存在互相矛盾的取值：「${firstKey}」与「${secondKey}」。`,
      suggestion: uncertain
        ? '补充精确的故事时间，或人工确认两条事实是否冲突。'
        : '确认哪一条事实为真，补充时间范围或修正正文与抽取结果。',
      anchorQuote: pair.quote,
      dedupKey: `l0:contradiction:${subject}:${left.predicate}:${firstKey}|${secondKey}`,
      targetType: 'fact',
      targetId: null
    })
  }

  // Rule 2: uses_ability without an active has_ability at the chapter tick.
  const abilityUses = worldFacts.filter((fact) => fact.predicate === 'uses_ability')
  if (abilityUses.length > 0) {
    const acquisitionFacts = worldFacts.filter((fact) => fact.predicate === 'has_ability')
    const tick = chapterReferenceTick(input)
    for (const use of abilityUses) {
      if (
        hasActiveStateFact(
          input.prior.worldFacts,
          acquisitionFacts,
          'has_ability',
          use.subjectId,
          tick
        )
      ) {
        continue
      }
      const ability = objectKey(use.objectId, use.value) || '未命名能力'
      add(RULE.ability, {
        severity: 'blocker',
        category: 'consistency',
        title: '使用了未掌握的能力',
        description: `角色「${use.subjectId}」使用了能力「${ability}」，但状态切片中没有在该章故事时间生效的「已习得」事实。`,
        suggestion: '补充能力的习得过程，或将本次使用改为已掌握的能力。',
        anchorQuote: use.quote,
        dedupKey: `l0:ability:${use.subjectId}`,
        targetType: 'fact',
        targetId: null
      })
    }
  }

  // Rule 3: uses_item without an active owns fact for the same item.
  const itemUses = worldFacts.filter((fact) => fact.predicate === 'uses_item')
  if (itemUses.length > 0) {
    const ownershipFacts = worldFacts.filter((fact) => fact.predicate === 'owns')
    const tick = chapterReferenceTick(input)
    for (const use of itemUses) {
      const itemKey = objectKey(use.objectId, use.value)
      if (itemKey === '') {
        continue
      }
      if (
        hasActiveStateFact(
          input.prior.worldFacts,
          ownershipFacts,
          'owns',
          use.subjectId,
          tick,
          itemKey
        )
      ) {
        continue
      }
      add(RULE.item, {
        severity: 'blocker',
        category: 'consistency',
        title: '使用了未持有的物品',
        description: `角色「${use.subjectId}」使用了物品「${itemKey}」，但状态切片中没有在该章故事时间生效的「持有」事实。`,
        suggestion: '补充获得物品的过程，或修正本章中的使用。',
        anchorQuote: use.quote,
        dedupKey: `l0:item:${use.subjectId}:${itemKey}`,
        targetType: 'fact',
        targetId: null
      })
    }
  }

  // Rule 4: a dead prior participant acting in a true/reality event.
  for (const event of events) {
    if (event.truthStatus !== 'true' || event.narrativeMode !== 'reality') {
      continue
    }
    const tick = event.storyTick ?? chapterStartTick(input)
    if (tick === null) {
      continue
    }
    const participants = new Set(event.participantIds)
    for (const participantId of participants) {
      const dead = input.prior.worldFacts.some(
        (fact) =>
          fact.predicate === 'alive' &&
          fact.subjectId === participantId &&
          isFalseAliveValue(fact.value) &&
          isValidAt(fact, tick)
      )
      if (!dead) {
        continue
      }
      add(RULE.dead, {
        severity: 'blocker',
        category: 'consistency',
        title: '已死亡角色参与事件',
        description: `角色「${participantId}」已被标记为死亡，却在事件「${event.title}」中行动。`,
        suggestion: '确认死亡设定、复活或闪回说明，或修改事件参与者。',
        anchorQuote: event.quote,
        dedupKey: `l0:dead:${participantId}`,
        targetType: 'event',
        targetId: null
      })
    }
  }

  // Rule 5a: world event story time outside a fully known chapter range.
  const chapterRange = knownChapterRange(input.chapterTime)
  if (chapterRange !== null) {
    for (const event of events) {
      if (!isWorldFact(event) || event.storyTick === null) {
        continue
      }
      if (event.storyTick >= chapterRange.start && event.storyTick <= chapterRange.end) {
        continue
      }
      add(RULE.timeline, {
        severity: 'blocker',
        category: 'timeline',
        title: '事件时间超出本章范围',
        description: `事件「${event.title}」的故事时间 ${event.storyTick} 不在本章范围 [${chapterRange.start}, ${chapterRange.end}] 内。`,
        suggestion: '修正事件的故事时间，或补充本章故事时间范围。',
        anchorQuote: event.quote,
        dedupKey: `l0:timeline:event:${normalizeTitle(event.title)}`,
        targetType: 'event',
        targetId: null
      })
    }
  }

  // Rule 5b: an inverted fact validity interval is always structurally wrong.
  for (const fact of facts) {
    if (
      fact.validFromTick === null ||
      fact.validToTick === null ||
      fact.validFromTick <= fact.validToTick
    ) {
      continue
    }
    add(RULE.timeline, {
      severity: 'blocker',
      category: 'timeline',
      title: '事实时间区间无效',
      description: `事实「${fact.subjectId}/${fact.predicate}」的起始时间 ${fact.validFromTick} 晚于结束时间 ${fact.validToTick}。`,
      suggestion: '修正事实的生效时间区间。',
      anchorQuote: fact.quote,
      dedupKey: `l0:timeline:fact:${fact.subjectId}:${fact.predicate}`,
      targetType: 'fact',
      targetId: null
    })
  }

  // Rule 6: a payoff without a prior/candidate plant of the same normalized title.
  const plantedTitles = new Set<string>()
  for (const foreshadow of input.prior.foreshadows) {
    plantedTitles.add(normalizeTitle(foreshadow.title))
  }
  for (const foreshadow of foreshadows) {
    if (foreshadow.action === 'plant') {
      plantedTitles.add(normalizeTitle(foreshadow.title))
    }
  }
  const payoffTitles = new Set<string>()
  for (const foreshadow of foreshadows) {
    if (foreshadow.action !== 'payoff') {
      continue
    }
    const title = normalizeTitle(foreshadow.title)
    payoffTitles.add(title)
    if (plantedTitles.has(title)) {
      continue
    }
    add(RULE.foreshadowPayoff, {
      severity: 'blocker',
      category: 'foreshadow',
      title: '伏笔回收缺少埋设',
      description: `本章回收了伏笔「${foreshadow.title}」，但状态切片和高置信度候选中都没有同名埋设。`,
      suggestion: '补充伏笔埋设，或修正回收标题。',
      anchorQuote: foreshadow.quote,
      dedupKey: `l0:foreshadow:${title}`,
      targetType: 'foreshadow',
      targetId: null
    })
  }

  // Rule 7: an open prior foreshadow already due at this chapter order.
  for (const foreshadow of input.prior.foreshadows) {
    if (foreshadow.dueByOrder === null || foreshadow.dueByOrder > input.chapterOrder) {
      continue
    }
    if (payoffTitles.has(normalizeTitle(foreshadow.title))) {
      continue
    }
    add(RULE.foreshadowOverdue, {
      severity: 'high',
      category: 'foreshadow',
      title: '伏笔逾期未回收',
      description: `伏笔「${foreshadow.title}」计划在第 ${foreshadow.dueByOrder} 章前回收，本章已是第 ${input.chapterOrder} 章，仍未回收。`,
      suggestion: '在本章回收该伏笔，或调整计划回收章节。',
      anchorQuote: foreshadow.setupQuote,
      dedupKey: `l0:foreshadow-overdue:${foreshadow.id}`,
      targetType: 'foreshadow',
      targetId: foreshadow.id
    })
  }

  const deduped = new Map<string, RankedIssue>()
  for (const entry of collected) {
    const existing = deduped.get(entry.issue.dedupKey)
    if (
      existing === undefined ||
      SEVERITY_RANK[entry.issue.severity] < SEVERITY_RANK[existing.issue.severity]
    ) {
      deduped.set(entry.issue.dedupKey, entry)
    }
  }

  return [...deduped.values()]
    .sort((left, right) => {
      const leftGroup = left.issue.severity === 'blocker' ? 0 : 1
      const rightGroup = right.issue.severity === 'blocker' ? 0 : 1
      if (leftGroup !== rightGroup) {
        return leftGroup - rightGroup
      }
      if (left.rule !== right.rule) {
        return left.rule - right.rule
      }
      if (left.issue.dedupKey === right.issue.dedupKey) {
        return 0
      }
      return left.issue.dedupKey < right.issue.dedupKey ? -1 : 1
    })
    .map((entry) => entry.issue)
}
