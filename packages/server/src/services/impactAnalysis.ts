import type {
  FactDependencyRelation,
  FactDependencyStatus,
  FactPredicate,
  ImpactEvidenceType,
  ImpactSeverity,
  ImpactTargetType,
  NarrativeMode,
  TruthStatus
} from '@novel-studio/core'

/**
 * Pure deterministic fact dependency, diff, and impact engine for M5
 * (docs/01-design.md §10, docs/02-data-model.md §4.4 and §4.7).
 *
 * Nothing here reads the database or calls AI. Repository/service callers load
 * fact snapshots, dependency edges, chapter/entity lookups, and foreshadow
 * payoff losses, then persist the returned drafts inside the commit or fact
 * correction transaction.
 */

/** Immutable view of one active ledger fact used for diffing and impact analysis. */
export interface FactSnapshot {
  id: string
  subjectId: string | null
  predicate: FactPredicate
  objectId: string | null
  value: string | null
  validFromTick: number | null
  validToTick: number | null
  timePrecision: 'exact' | 'approx' | 'unknown'
  truthStatus: TruthStatus
  narrativeMode: NarrativeMode
  assertedInChapterId: string | null
  sourceQuote: string | null
  sourceRevisionId: string | null
}

/**
 * One stored dependency edge. Direction convention: `toFactId` changing makes
 * `fromFactId` (the dependent) affected.
 */
export interface FactDependencyEdge {
  fromFactId: string
  toFactId: string
  relation: FactDependencyRelation
  confidence: number
  status: FactDependencyStatus
}

/** Rule-derived edge shape persisted by `rebuildRuleDependenciesInTx`. */
export interface DerivedDependency {
  fromFactId: string
  toFactId: string
  relation: 'requires'
  confidence: 1
  source: 'rule'
  status: 'active'
}

/** Result of diffing one chapter's old and new fact snapshots. */
export interface FactChangeDiff {
  unchanged: FactSnapshot[]
  removed: FactSnapshot[]
  added: FactSnapshot[]
  changed: { before: FactSnapshot; after: FactSnapshot }[]
}

/** A foreshadow plant removed by a revision whose payoff sits in a later chapter. */
export interface LostForeshadowPayoff {
  foreshadowId: string
  title: string
  payoffChapterId: string
  payoffChapterTitle: string
  payoffChapterOrder: number
  payoffQuote: string | null
}

/** Evidence draft attached to an impact item before persistence. */
export interface ImpactEvidenceDraft {
  evidenceType: ImpactEvidenceType
  evidenceId: string | null
  quote: string | null
}

/** Impact item draft produced by the engine, one per affected downstream chapter. */
export interface ImpactItemDraft {
  targetType: ImpactTargetType
  targetId: string
  targetChapterId: string
  targetChapterOrder: number
  targetChapterTitle: string
  severity: ImpactSeverity
  reason: string
  suggestedFix: string
  autoFixable: boolean
  evidence: ImpactEvidenceDraft[]
}

/** Summary and grouped impact items for one chapter revision or fact correction. */
export interface ImpactAnalysisResult {
  summary: string
  items: ImpactItemDraft[]
}

/** Inputs for analyzing one changed chapter against the current ledger snapshot. */
export interface ChapterImpactInput {
  chapterId: string
  chapterOrder: number
  oldFacts: readonly FactSnapshot[]
  newFacts: readonly FactSnapshot[]
  dependencies: readonly FactDependencyEdge[]
  factsById: ReadonlyMap<string, FactSnapshot>
  chaptersById: ReadonlyMap<string, { order: number; title: string }>
  entityNames: ReadonlyMap<string, string>
  lostForeshadowPayoffs: readonly LostForeshadowPayoff[]
}

const WORLD_NARRATIVE_MODES: ReadonlySet<NarrativeMode> = new Set(['reality', 'flashback'])

/** Human-readable labels mirroring `chapterContext.ts` predicate wording. */
const PREDICATE_LABELS: Record<FactPredicate, string> = {
  has_ability: '拥有能力',
  owns: '持有',
  located_at: '位于',
  alive: '存活状态',
  status: '身份/状态',
  relation: '关系',
  knows: '知晓',
  member_of: '隶属于',
  goal: '目标',
  condition: '状况',
  uses_ability: '使用能力',
  uses_item: '使用物品'
}

const DERIVED_TARGET_PREDICATES: Record<'uses_ability' | 'uses_item', FactPredicate> = {
  uses_ability: 'has_ability',
  uses_item: 'owns'
}

const SEVERITY_RANK: Record<ImpactSeverity, number> = {
  blocker: 0,
  high: 1,
  medium: 2,
  low: 3
}

const EDGE_LOW_CONFIDENCE = 0.8

function normalizeSemanticValue(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('zh-CN')
}

/**
 * Stable semantic identity of a fact within a chapter: subject, predicate,
 * object id, and whitespace/case-normalized value.
 */
export function factSemanticKey(
  fact: Pick<FactSnapshot, 'subjectId' | 'predicate' | 'objectId' | 'value'>
): string {
  return `${fact.subjectId ?? ''}|${fact.predicate}|${fact.objectId ?? ''}|${normalizeSemanticValue(fact.value ?? '')}`
}

/** Only true facts narrated as reality or flashback enter world state. */
export function isWorldFact(
  fact: Pick<FactSnapshot, 'truthStatus' | 'narrativeMode'>
): boolean {
  return fact.truthStatus === 'true' && WORLD_NARRATIVE_MODES.has(fact.narrativeMode)
}

function usageKey(fact: Pick<FactSnapshot, 'objectId' | 'value'>): string {
  return fact.objectId ?? fact.value ?? ''
}

function intervalsOverlap(
  left: Pick<FactSnapshot, 'validFromTick' | 'validToTick'>,
  right: Pick<FactSnapshot, 'validFromTick' | 'validToTick'>
): boolean {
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

function compareIds(left: string, right: string): number {
  if (left === right) {
    return 0
  }
  return left < right ? -1 : 1
}

/**
 * Observable dependent fields used to order trigger traversal. Excludes the
 * fact id so preview-generated synthetic ids and applied UUIDs traverse the
 * same order.
 */
function dependentFactSortKey(fact: FactSnapshot): string {
  return [
    fact.assertedInChapterId ?? '',
    fact.subjectId ?? '',
    fact.predicate,
    fact.objectId ?? '',
    fact.value ?? '',
    fact.validFromTick === null ? '' : String(fact.validFromTick),
    fact.validToTick === null ? '' : String(fact.validToTick),
    fact.timePrecision,
    fact.truthStatus,
    fact.narrativeMode,
    fact.sourceRevisionId ?? '',
    fact.sourceQuote ?? ''
  ].join('\u0000')
}

function compareTriggerEdges(
  left: FactDependencyEdge,
  right: FactDependencyEdge,
  factsById: ReadonlyMap<string, FactSnapshot>,
  factOrder: ReadonlyMap<string, number>
): number {
  const leftFact = factsById.get(left.fromFactId)
  const rightFact = factsById.get(right.fromFactId)
  if (leftFact !== undefined && rightFact !== undefined) {
    const semanticCompare = compareIds(
      dependentFactSortKey(leftFact),
      dependentFactSortKey(rightFact)
    )
    if (semanticCompare !== 0) {
      return semanticCompare
    }
    const orderCompare =
      (factOrder.get(left.fromFactId) ?? Number.MAX_SAFE_INTEGER) -
      (factOrder.get(right.fromFactId) ?? Number.MAX_SAFE_INTEGER)
    if (orderCompare !== 0) {
      return orderCompare
    }
  } else if (leftFact !== undefined || rightFact !== undefined) {
    return leftFact !== undefined ? -1 : 1
  }
  return compareIds(left.fromFactId, right.fromFactId)
}

/**
 * Derives deterministic rule edges over world facts only:
 * - `uses_ability` requires every matching `has_ability`;
 * - `uses_item` requires every matching `owns`;
 * matching needs the same non-null subject and the same non-empty
 * `objectId ?? value ?? ''` key, with overlapping `[from, to)` validity.
 *
 * Target facts are indexed once by `(predicate, subject, usage key)` so the
 * derivation is linear in facts plus emitted edges rather than quadratic in
 * `uses × facts`. Output order is deterministic: source fact id, then target
 * fact id.
 */
export function deriveFactDependencyEdges(
  facts: readonly FactSnapshot[]
): DerivedDependency[] {
  const worldFacts = facts.filter(isWorldFact)

  // predicate -> subject id -> usage key -> matching target facts
  const targetBuckets = new Map<string, Map<string, Map<string, FactSnapshot[]>>>()
  const addTarget = (fact: FactSnapshot): void => {
    if (fact.subjectId === null) {
      return
    }
    let bySubject = targetBuckets.get(fact.predicate)
    if (bySubject === undefined) {
      bySubject = new Map()
      targetBuckets.set(fact.predicate, bySubject)
    }
    let byKey = bySubject.get(fact.subjectId)
    if (byKey === undefined) {
      byKey = new Map()
      bySubject.set(fact.subjectId, byKey)
    }
    const key = usageKey(fact)
    const bucket = byKey.get(key)
    if (bucket === undefined) {
      byKey.set(key, [fact])
    } else {
      bucket.push(fact)
    }
  }

  for (const target of worldFacts) {
    if (target.predicate === 'has_ability' || target.predicate === 'owns') {
      addTarget(target)
    }
  }

  const edges: DerivedDependency[] = []
  const seen = new Set<string>()

  for (const source of worldFacts) {
    if (source.predicate !== 'uses_ability' && source.predicate !== 'uses_item') {
      continue
    }
    if (source.subjectId === null) {
      continue
    }
    const key = usageKey(source)
    if (key.trim() === '') {
      continue
    }
    const targetPredicate = DERIVED_TARGET_PREDICATES[source.predicate]
    const targets = targetBuckets
      .get(targetPredicate)
      ?.get(source.subjectId)
      ?.get(key)
    if (targets === undefined) {
      continue
    }
    for (const target of targets) {
      if (source.id === target.id) {
        continue
      }
      if (!intervalsOverlap(source, target)) {
        continue
      }
      const dedupeKey = `${source.id}\u0000${target.id}`
      if (seen.has(dedupeKey)) {
        continue
      }
      seen.add(dedupeKey)
      edges.push({
        fromFactId: source.id,
        toFactId: target.id,
        relation: 'requires',
        confidence: 1,
        source: 'rule',
        status: 'active'
      })
    }
  }

  edges.sort(
    (left, right) =>
      compareIds(left.fromFactId, right.fromFactId) ||
      compareIds(left.toFactId, right.toFactId)
  )
  return edges
}

function sameFactState(left: FactSnapshot, right: FactSnapshot): boolean {
  return (
    left.truthStatus === right.truthStatus &&
    left.narrativeMode === right.narrativeMode &&
    left.validFromTick === right.validFromTick &&
    left.validToTick === right.validToTick &&
    left.timePrecision === right.timePrecision
  )
}

/**
 * Pairs old and new facts by `factSemanticKey`. Facts may share a semantic key
 * while differing in tracked state (there is no uniqueness constraint on the
 * key), so within each key bucket exact-state matches pair first as `unchanged`;
 * remaining old/new pairs become `changed`, and leftovers become
 * `removed`/`added`. Output order is deterministic: unchanged/removed/changed
 * follow old order, added follows new order.
 */
export function diffChapterFacts(
  oldFacts: readonly FactSnapshot[],
  newFacts: readonly FactSnapshot[]
): FactChangeDiff {
  const oldBuckets = new Map<string, { fact: FactSnapshot; index: number }[]>()
  oldFacts.forEach((oldFact, index) => {
    const key = factSemanticKey(oldFact)
    const bucket = oldBuckets.get(key)
    if (bucket === undefined) {
      oldBuckets.set(key, [{ fact: oldFact, index }])
    } else {
      bucket.push({ fact: oldFact, index })
    }
  })

  const newBuckets = new Map<string, { fact: FactSnapshot; index: number }[]>()
  newFacts.forEach((newFact, index) => {
    const key = factSemanticKey(newFact)
    const bucket = newBuckets.get(key)
    if (bucket === undefined) {
      newBuckets.set(key, [{ fact: newFact, index }])
    } else {
      bucket.push({ fact: newFact, index })
    }
  })

  const unchangedOld = new Set<number>()
  const changedOld = new Map<number, FactSnapshot>()
  const matchedNew = new Set<number>()

  for (const [key, oldBucket] of oldBuckets) {
    const newBucket = newBuckets.get(key)
    if (newBucket === undefined) {
      continue
    }

    const oldMatched = new Array<boolean>(oldBucket.length).fill(false)
    const newMatched = new Array<boolean>(newBucket.length).fill(false)

    // Pair exact-state matches first so duplicate semantic keys never pair
    // positionally across reordering or unequal counts.
    for (let oldPosition = 0; oldPosition < oldBucket.length; oldPosition += 1) {
      const oldEntry = oldBucket[oldPosition]
      const matchPosition = newBucket.findIndex(
        (newEntry, newPosition) =>
          !newMatched[newPosition] && sameFactState(oldEntry.fact, newEntry.fact)
      )
      if (matchPosition === -1) {
        continue
      }
      oldMatched[oldPosition] = true
      newMatched[matchPosition] = true
      matchedNew.add(newBucket[matchPosition].index)
      unchangedOld.add(oldEntry.index)
    }

    // Pair remaining old/new facts in this bucket as changed, deterministically.
    let newCursor = 0
    for (let oldPosition = 0; oldPosition < oldBucket.length; oldPosition += 1) {
      if (oldMatched[oldPosition]) {
        continue
      }
      while (newCursor < newBucket.length && newMatched[newCursor]) {
        newCursor += 1
      }
      if (newCursor >= newBucket.length) {
        continue
      }
      const oldEntry = oldBucket[oldPosition]
      oldMatched[oldPosition] = true
      newMatched[newCursor] = true
      matchedNew.add(newBucket[newCursor].index)
      changedOld.set(oldEntry.index, newBucket[newCursor].fact)
      newCursor += 1
    }
  }

  const unchanged: FactSnapshot[] = []
  const removed: FactSnapshot[] = []
  const added: FactSnapshot[] = []
  const changed: { before: FactSnapshot; after: FactSnapshot }[] = []

  oldFacts.forEach((oldFact, index) => {
    if (unchangedOld.has(index)) {
      unchanged.push(oldFact)
      return
    }
    const after = changedOld.get(index)
    if (after !== undefined) {
      changed.push({ before: oldFact, after })
      return
    }
    removed.push(oldFact)
  })

  newFacts.forEach((newFact, index) => {
    if (!matchedNew.has(index)) {
      added.push(newFact)
    }
  })

  return { unchanged, removed, added, changed }
}

function factLabel(
  fact: Pick<FactSnapshot, 'subjectId' | 'predicate' | 'objectId' | 'value'>,
  entityNames: ReadonlyMap<string, string>
): string {
  const subject =
    fact.subjectId === null
      ? '世界'
      : (entityNames.get(fact.subjectId) ?? fact.subjectId)
  const target =
    fact.objectId !== null
      ? (entityNames.get(fact.objectId) ?? fact.objectId)
      : (fact.value ?? '')
  const base = `${subject} ${PREDICATE_LABELS[fact.predicate]}`
  return target === '' ? base : `${base}：${target}`
}

function chapterPhrase(order: number, title: string | undefined): string {
  return title === undefined ? `第${order}章` : `第${order}章《${title}》`
}

interface ImpactTrigger {
  targetChapterId: string
  targetChapterOrder: number
  targetChapterTitle: string
  severity: ImpactSeverity
  reason: string
  suggestedFix: string
  autoFixable: boolean
  evidence: ImpactEvidenceDraft[]
}

interface ImpactGroup {
  targetChapterId: string
  targetChapterOrder: number
  targetChapterTitle: string
  severity: ImpactSeverity
  reasons: string[]
  suggestedFix: string
  autoFixable: boolean
  evidence: ImpactEvidenceDraft[]
}

function dedupeEvidence(evidence: readonly ImpactEvidenceDraft[]): ImpactEvidenceDraft[] {
  const seen = new Set<string>()
  const result: ImpactEvidenceDraft[] = []
  for (const entry of evidence) {
    const key = JSON.stringify([entry.evidenceType, entry.evidenceId, entry.quote])
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    result.push(entry)
  }
  return result
}

function groupTriggers(triggers: readonly ImpactTrigger[]): ImpactItemDraft[] {
  const groups = new Map<string, ImpactGroup>()
  for (const trigger of triggers) {
    const existing = groups.get(trigger.targetChapterId)
    if (existing === undefined) {
      groups.set(trigger.targetChapterId, {
        targetChapterId: trigger.targetChapterId,
        targetChapterOrder: trigger.targetChapterOrder,
        targetChapterTitle: trigger.targetChapterTitle,
        severity: trigger.severity,
        reasons: [trigger.reason],
        suggestedFix: trigger.suggestedFix,
        autoFixable: trigger.autoFixable,
        evidence: [...trigger.evidence]
      })
      continue
    }
    existing.reasons.push(trigger.reason)
    existing.evidence.push(...trigger.evidence)
    if (SEVERITY_RANK[trigger.severity] < SEVERITY_RANK[existing.severity]) {
      existing.severity = trigger.severity
      existing.suggestedFix = trigger.suggestedFix
      existing.autoFixable = trigger.autoFixable
    }
  }

  return [...groups.values()]
    .map(
      (group): ImpactItemDraft => ({
        targetType: 'chapter',
        targetId: group.targetChapterId,
        targetChapterId: group.targetChapterId,
        targetChapterOrder: group.targetChapterOrder,
        targetChapterTitle: group.targetChapterTitle,
        severity: group.severity,
        reason: group.reasons.join('；'),
        suggestedFix: group.suggestedFix,
        autoFixable: group.autoFixable,
        evidence: dedupeEvidence(group.evidence)
      })
    )
    .sort(
      (left, right) =>
        SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity] ||
        left.targetChapterOrder - right.targetChapterOrder ||
        compareIds(left.targetChapterId, right.targetChapterId)
    )
}

/**
 * Analyzes the downstream impact of one chapter revision or fact correction:
 * diffs old/new facts, walks active/uncertain dependency edges whose `toFactId`
 * is a removed or changed old fact, converts lost foreshadow payoffs to impacts,
 * then groups by target downstream chapter.
 */
export function analyzeChapterImpact(input: ChapterImpactInput): ImpactAnalysisResult {
  const diff = diffChapterFacts(input.oldFacts, input.newFacts)
  const changedOldFacts = [...diff.removed, ...diff.changed.map((change) => change.before)]
  const changedChapterPhrase = chapterPhrase(
    input.chapterOrder,
    input.chaptersById.get(input.chapterId)?.title
  )

  const edgesByTargetFact = new Map<string, FactDependencyEdge[]>()
  for (const edge of input.dependencies) {
    // Impact traversal covers active + uncertain edges only; stale edges are ignored.
    if (edge.status === 'stale') {
      continue
    }
    const list = edgesByTargetFact.get(edge.toFactId)
    if (list === undefined) {
      edgesByTargetFact.set(edge.toFactId, [edge])
    } else {
      list.push(edge)
    }
  }
  const factOrder = new Map<string, number>()
  let factIndex = 0
  for (const factId of input.factsById.keys()) {
    factOrder.set(factId, factIndex)
    factIndex += 1
  }
  for (const edges of edgesByTargetFact.values()) {
    edges.sort(
      (left, right) =>
        compareTriggerEdges(left, right, input.factsById, factOrder) ||
        compareIds(left.toFactId, right.toFactId) ||
        compareIds(left.relation, right.relation)
    )
  }

  const triggers: ImpactTrigger[] = []

  for (const oldFact of changedOldFacts) {
    const edges = edgesByTargetFact.get(oldFact.id) ?? []
    for (const edge of edges) {
      const dependent = input.factsById.get(edge.fromFactId)
      if (dependent === undefined) {
        continue
      }
      const dependentChapterId = dependent.assertedInChapterId
      if (dependentChapterId === null || dependentChapterId === input.chapterId) {
        continue
      }
      const dependentChapter = input.chaptersById.get(dependentChapterId)
      if (dependentChapter === undefined) {
        continue
      }
      if (dependentChapter.order <= input.chapterOrder) {
        continue
      }

      const uncertain =
        edge.status === 'uncertain' || edge.confidence < EDGE_LOW_CONFIDENCE
      let severity: ImpactSeverity
      if (uncertain) {
        severity = 'medium'
      } else if (
        edge.relation === 'requires' &&
        (dependent.predicate === 'uses_ability' || dependent.predicate === 'uses_item')
      ) {
        severity = 'blocker'
      } else {
        severity = 'high'
      }

      const dependentPhrase = chapterPhrase(dependentChapter.order, dependentChapter.title)
      triggers.push({
        targetChapterId: dependentChapterId,
        targetChapterOrder: dependentChapter.order,
        targetChapterTitle: dependentChapter.title,
        severity,
        reason: `${changedChapterPhrase}的修订使事实「${factLabel(oldFact, input.entityNames)}」不再成立；${dependentPhrase}仍依赖它（${factLabel(dependent, input.entityNames)}）。`,
        suggestedFix: `修订${dependentPhrase}以消除对该事实的依赖，或驳回该影响项、标为例外。`,
        autoFixable: true,
        evidence: [
          { evidenceType: 'fact', evidenceId: oldFact.id, quote: oldFact.sourceQuote },
          { evidenceType: 'fact', evidenceId: dependent.id, quote: dependent.sourceQuote },
          { evidenceType: 'chapter', evidenceId: dependentChapterId, quote: null }
        ]
      })
    }
  }

  for (const payoff of input.lostForeshadowPayoffs) {
    const payoffPhrase = chapterPhrase(payoff.payoffChapterOrder, payoff.payoffChapterTitle)
    triggers.push({
      targetChapterId: payoff.payoffChapterId,
      targetChapterOrder: payoff.payoffChapterOrder,
      targetChapterTitle: payoff.payoffChapterTitle,
      severity: 'high',
      reason: `${changedChapterPhrase}的修订移除了伏笔「${payoff.title}」的埋设；${payoffPhrase}的伏笔回收仍依赖它。`,
      suggestedFix: `修订${payoffPhrase}以移除或改写伏笔「${payoff.title}」的回收，或驳回该影响项、标为例外。`,
      autoFixable: true,
      evidence: [
        { evidenceType: 'chapter', evidenceId: payoff.payoffChapterId, quote: null },
        { evidenceType: 'quote', evidenceId: null, quote: payoff.payoffQuote },
        { evidenceType: 'chapter', evidenceId: input.chapterId, quote: null }
      ]
    })
  }

  const items = groupTriggers(triggers)
  const counts = `移除 ${diff.removed.length} 条、变更 ${diff.changed.length} 条、新增 ${diff.added.length} 条事实`
  const summary =
    items.length === 0
      ? `第${input.chapterOrder}章修订：${counts}，未影响下游章节`
      : `第${input.chapterOrder}章修订：${counts}，影响 ${items.length} 个下游章节`

  return { summary, items }
}
