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
/** Only these state predicates are single-valued enough for contradiction checks (R9). */
const CONTRADICTION_PREDICATES: ReadonlySet<ExtractedFact['predicate']> = new Set([
  'located_at',
  'alive'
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

/**
 * The use fact's own reference tick (R14): the use's `validFromTick` (or
 * `validToTick` when only the end is known) with exact/approx precision. Null
 * means the use time is unknown and must never hard-block an acquisition check.
 */
function useReferenceTick(use: ExtractedFact): number | null {
  if (use.timePrecision === 'unknown') {
    return null
  }
  return use.validFromTick ?? use.validToTick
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
  /** Which side is a committed prior fact; null for candidate-vs-candidate. */
  priorSide: 'left' | 'right' | null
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
        // Both sides' precision matters: an exact candidate can still be
        // uncertain when the prior fact is a fuzzy claim about time.
        uncertainPrecision:
          candidate.timePrecision === 'unknown' || prior.timePrecision === 'unknown',
        priorSide: 'right',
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
        priorSide: null,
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

/**
 * Effective interval policy (R14): a candidate fact with a null bound takes the
 * chapter range for that bound, while a prior fact with a null bound stays
 * open-ended. A hard blocker needs every effective bound on both sides, so a
 * later state change against an open-ended prior fact is only 待确认.
 */
function hasBoundedEffectiveInterval(
  fact: ComparableFact,
  isPrior: boolean,
  range: TickRange | null
): boolean {
  const from = isPrior ? fact.validFromTick : (fact.validFromTick ?? range?.start ?? null)
  const to = isPrior ? fact.validToTick : (fact.validToTick ?? range?.end ?? null)
  return from !== null && to !== null
}

function isFalseAliveValue(value: string | null): boolean {
  return value !== null && value.trim().toLocaleLowerCase('zh-CN') === 'false'
}

type EvidenceStatus = 'active' | 'uncertain' | 'missing'

interface StateFactLike extends TickInterval {
  subjectId: string | null
  predicate: ExtractedFact['predicate']
  objectId: string | null
  value: string | null
  timePrecision: ExtractedFact['timePrecision']
}

/**
 * Resolves acquisition/ownership evidence for a use:
 * - `active`: a matching exact/approx fact is valid at the chapter tick;
 * - `uncertain`: the only matching evidence has `unknown` time precision (R8);
 * - `missing`: no matching fact exists, so the hard blocker stands.
 */
function stateFactStatus(
  priorFacts: readonly FactView[],
  candidateFacts: readonly ExtractedFact[],
  predicate: ExtractedFact['predicate'],
  subjectId: string,
  tick: number | null,
  requiresObjectKey: string | null
): EvidenceStatus {
  let active = false
  let uncertain = false
  const inspect = (fact: StateFactLike): void => {
    if (fact.predicate !== predicate || fact.subjectId !== subjectId) {
      return
    }
    if (requiresObjectKey !== null && objectKey(fact.objectId, fact.value) !== requiresObjectKey) {
      return
    }
    if (fact.timePrecision === 'unknown') {
      uncertain = true
      return
    }
    if (isValidAt(fact, tick)) {
      active = true
    }
  }
  for (const fact of priorFacts) {
    inspect(fact)
  }
  for (const fact of candidateFacts) {
    inspect(fact)
  }
  if (active) {
    return 'active'
  }
  return uncertain ? 'uncertain' : 'missing'
}

/**
 * Resolves acquisition/ownership evidence when the use's own time is unknown
 * (R14): a matching exact/approx fact that could be valid anywhere in the
 * chapter range counts as `active`; otherwise the result is `uncertain` at
 * most, never a blocker. With no known chapter range, any matching fact is
 * treated as possible rather than assumed missing.
 */
function stateFactStatusOverRange(
  priorFacts: readonly FactView[],
  candidateFacts: readonly ExtractedFact[],
  predicate: ExtractedFact['predicate'],
  subjectId: string,
  range: TickRange | null,
  requiresObjectKey: string | null
): EvidenceStatus {
  let active = false
  let uncertain = false
  const inspect = (fact: StateFactLike): void => {
    if (fact.predicate !== predicate || fact.subjectId !== subjectId) {
      return
    }
    if (requiresObjectKey !== null && objectKey(fact.objectId, fact.value) !== requiresObjectKey) {
      return
    }
    if (fact.timePrecision === 'unknown') {
      uncertain = true
      return
    }
    if (
      range === null ||
      intervalsOverlapInRange(fact, { validFromTick: null, validToTick: null }, range)
    ) {
      active = true
    }
  }
  for (const fact of priorFacts) {
    inspect(fact)
  }
  for (const fact of candidateFacts) {
    inspect(fact)
  }
  if (active) {
    return 'active'
  }
  return uncertain ? 'uncertain' : 'missing'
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
  const chapterRangeForContradictions = knownChapterRange(input.chapterTime)
  for (const pair of contradictionPairs(input, worldFacts)) {
    const { left, right } = pair
    if (left.subjectId !== right.subjectId || left.predicate !== right.predicate) {
      continue
    }
    if (!CONTRADICTION_PREDICATES.has(left.predicate)) {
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

    // A blocker needs bounded effective intervals on both sides; an
    // open-ended prior state followed by a later change is a state change
    // awaiting confirmation, not a permanent conflict.
    const bothBounded =
      hasBoundedEffectiveInterval(left, pair.priorSide === 'left', chapterRangeForContradictions) &&
      hasBoundedEffectiveInterval(
        right,
        pair.priorSide === 'right',
        chapterRangeForContradictions
      )

    const subject = left.subjectId ?? ''
    const [firstKey, secondKey] = leftKey <= rightKey ? [leftKey, rightKey] : [rightKey, leftKey]
    const uncertain = pair.uncertainPrecision || !overlap.timeKnown || !bothBounded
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

  // Rule 2: uses_ability must have an active has_ability at the use's own time
  // (R14). A mid-chapter acquisition therefore does not false-block a later
  // use, and an unknown use time is at most medium and never a blocker.
  const abilityUses = worldFacts.filter((fact) => fact.predicate === 'uses_ability')
  if (abilityUses.length > 0) {
    const acquisitionFacts = worldFacts.filter((fact) => fact.predicate === 'has_ability')
    const useRange = knownChapterRange(input.chapterTime)
    for (const use of abilityUses) {
      const abilityKey = objectKey(use.objectId, use.value)
      const requiresObjectKey = abilityKey === '' ? null : abilityKey
      const useTick = useReferenceTick(use)
      const status =
        useTick === null
          ? stateFactStatusOverRange(
              input.prior.worldFacts,
              acquisitionFacts,
              'has_ability',
              use.subjectId,
              useRange,
              requiresObjectKey
            )
          : stateFactStatus(
              input.prior.worldFacts,
              acquisitionFacts,
              'has_ability',
              use.subjectId,
              useTick,
              requiresObjectKey
            )
      if (status === 'active') {
        continue
      }
      const ability = abilityKey || '未命名能力'
      if (useTick === null) {
        add(RULE.ability, {
          severity: 'medium',
          category: 'consistency',
          title: '能力来源待确认',
          description:
            status === 'uncertain'
              ? `角色「${use.subjectId}」使用了能力「${ability}」，但现有「已习得」证据的时间精度不足，无法确认使用时已经掌握。`
              : `角色「${use.subjectId}」使用了能力「${ability}」，但本次使用的时间无法确定，状态切片中没有可确认的「已习得」证据，无法据此硬性阻断。`,
          suggestion: '补充精确的能力习得时间与使用时间，或人工确认该次使用是否成立。',
          anchorQuote: use.quote,
          dedupKey: `l0:ability:${use.subjectId}`,
          targetType: 'fact',
          targetId: null
        })
        continue
      }
      if (status === 'uncertain') {
        add(RULE.ability, {
          severity: 'medium',
          category: 'consistency',
          title: '能力来源待确认',
          description: `角色「${use.subjectId}」使用了能力「${ability}」，但现有「已习得」证据的时间精度不足，无法确认使用时已经掌握。`,
          suggestion: '补充精确的能力习得时间，或人工确认该次使用是否成立。',
          anchorQuote: use.quote,
          dedupKey: `l0:ability:${use.subjectId}`,
          targetType: 'fact',
          targetId: null
        })
        continue
      }
      add(RULE.ability, {
        severity: 'blocker',
        category: 'consistency',
        title: '使用了未掌握的能力',
        description: `角色「${use.subjectId}」使用了能力「${ability}」，但状态切片中没有在本次使用时间生效的「已习得」事实。`,
        suggestion: '补充能力的习得过程，或将本次使用改为已掌握的能力。',
        anchorQuote: use.quote,
        dedupKey: `l0:ability:${use.subjectId}`,
        targetType: 'fact',
        targetId: null
      })
    }
  }

  // Rule 3: uses_item must have an active owns fact at the use's own time
  // (R14), with the same unknown-time handling as ability uses.
  const itemUses = worldFacts.filter((fact) => fact.predicate === 'uses_item')
  if (itemUses.length > 0) {
    const ownershipFacts = worldFacts.filter((fact) => fact.predicate === 'owns')
    const useRange = knownChapterRange(input.chapterTime)
    for (const use of itemUses) {
      const itemKey = objectKey(use.objectId, use.value)
      if (itemKey === '') {
        continue
      }
      const useTick = useReferenceTick(use)
      const status =
        useTick === null
          ? stateFactStatusOverRange(
              input.prior.worldFacts,
              ownershipFacts,
              'owns',
              use.subjectId,
              useRange,
              itemKey
            )
          : stateFactStatus(
              input.prior.worldFacts,
              ownershipFacts,
              'owns',
              use.subjectId,
              useTick,
              itemKey
            )
      if (status === 'active') {
        continue
      }
      if (useTick === null) {
        add(RULE.item, {
          severity: 'medium',
          category: 'consistency',
          title: '物品来源待确认',
          description:
            status === 'uncertain'
              ? `角色「${use.subjectId}」使用了物品「${itemKey}」，但现有「持有」证据的时间精度不足，无法确认使用时已经持有。`
              : `角色「${use.subjectId}」使用了物品「${itemKey}」，但本次使用的时间无法确定，状态切片中没有可确认的「持有」证据，无法据此硬性阻断。`,
          suggestion: '补充精确的物品获得时间与使用时间，或人工确认该次使用是否成立。',
          anchorQuote: use.quote,
          dedupKey: `l0:item:${use.subjectId}:${itemKey}`,
          targetType: 'fact',
          targetId: null
        })
        continue
      }
      if (status === 'uncertain') {
        add(RULE.item, {
          severity: 'medium',
          category: 'consistency',
          title: '物品来源待确认',
          description: `角色「${use.subjectId}」使用了物品「${itemKey}」，但现有「持有」证据的时间精度不足，无法确认使用时已经持有。`,
          suggestion: '补充精确的物品获得时间，或人工确认该次使用是否成立。',
          anchorQuote: use.quote,
          dedupKey: `l0:item:${use.subjectId}:${itemKey}`,
          targetType: 'fact',
          targetId: null
        })
        continue
      }
      add(RULE.item, {
        severity: 'blocker',
        category: 'consistency',
        title: '使用了未持有的物品',
        description: `角色「${use.subjectId}」使用了物品「${itemKey}」，但状态切片中没有在本次使用时间生效的「持有」事实。`,
        suggestion: '补充获得物品的过程，或修正本章中的使用。',
        anchorQuote: use.quote,
        dedupKey: `l0:item:${use.subjectId}:${itemKey}`,
        targetType: 'fact',
        targetId: null
      })
    }
  }

  // Rule 4: a dead prior participant acting in a true/reality event. R11: the
  // event needs an explicit story tick; unknown time is medium at most.
  for (const event of events) {
    if (event.truthStatus !== 'true' || event.narrativeMode !== 'reality') {
      continue
    }
    const participants = new Set(event.participantIds)
    for (const participantId of participants) {
      const deathFacts = input.prior.worldFacts.filter(
        (fact) =>
          fact.predicate === 'alive' &&
          fact.subjectId === participantId &&
          isFalseAliveValue(fact.value)
      )
      if (deathFacts.length === 0) {
        continue
      }

      let confirmedDeath = false
      let uncertainDeath = event.storyTick === null
      if (event.storyTick !== null) {
        for (const fact of deathFacts) {
          if (fact.timePrecision === 'unknown') {
            uncertainDeath = true
            continue
          }
          if (isValidAt(fact, event.storyTick)) {
            confirmedDeath = true
          }
        }
      }
      if (!confirmedDeath && !uncertainDeath) {
        continue
      }

      if (confirmedDeath) {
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
        continue
      }

      add(RULE.dead, {
        severity: 'medium',
        category: 'consistency',
        title: '死亡状态待确认',
        description: `角色「${participantId}」已被标记为死亡，但事件「${event.title}」的时间或其死亡时间精度不足，无法确认事件发生时是否已经死亡。`,
        suggestion: '补充精确的事件时间或死亡时间，或人工确认该事件是否成立。',
        anchorQuote: event.quote,
        dedupKey: `l0:dead:${participantId}`,
        targetType: 'event',
        targetId: null
      })
    }
  }

  // Rule 5a: reality event story time outside a fully known chapter range (R10).
  const chapterRange = knownChapterRange(input.chapterTime)
  if (chapterRange !== null) {
    for (const event of events) {
      if (
        event.truthStatus !== 'true' ||
        event.narrativeMode !== 'reality' ||
        event.storyTick === null
      ) {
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

  // Rule 5b: an inverted fact validity interval. Unknown precision or a
  // claim/dream fact is uncertain time, so it is medium at most (R8).
  for (const fact of facts) {
    if (
      fact.validFromTick === null ||
      fact.validToTick === null ||
      fact.validFromTick <= fact.validToTick
    ) {
      continue
    }
    const hardBlock = isWorldFact(fact) && fact.timePrecision !== 'unknown'
    add(RULE.timeline, {
      severity: hardBlock ? 'blocker' : 'medium',
      category: 'timeline',
      title: hardBlock ? '事实时间区间无效' : '事实时间区间待确认',
      description: hardBlock
        ? `事实「${fact.subjectId}/${fact.predicate}」的起始时间 ${fact.validFromTick} 晚于结束时间 ${fact.validToTick}。`
        : `事实「${fact.subjectId}/${fact.predicate}」的起始时间 ${fact.validFromTick} 晚于结束时间 ${fact.validToTick}，但时间精度不足或该事实不属于世界状态，暂不阻断。`,
      suggestion: hardBlock
        ? '修正事实的生效时间区间。'
        : '补充精确的故事时间，或人工确认并修正该事实的时间区间。',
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
