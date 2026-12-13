import type {
  FactPredicate,
  KnowledgeStatus,
  NarrativeMode,
  TruthStatus
} from '@novel-studio/core'
import type {
  FactStatus,
  ForeshadowImportance,
  ForeshadowStatus,
  KnowledgeTargetType,
  TimePrecision
} from '../db/projectSchema'

/**
 * Pure state-slice selection for chapter N (docs/02-data-model.md §5.1,
 * docs/01-design.md §7.6).
 *
 * `ConsistencyRepository.stateSlice` loads the rows with Drizzle and delegates
 * here, so the selection rules can be tested without a database and reused by
 * the chapter-context service. Only committed ledger rows are passed in; draft
 * candidates never reach this helper.
 */

/** Raw `facts` row fields the slice selection needs. */
export interface FactSourceRow {
  id: string
  subjectId: string | null
  predicate: FactPredicate
  objectId: string | null
  valueJson: string | null
  validFromTick: number | null
  validToTick: number | null
  timePrecision: TimePrecision
  revealedInChapterId: string | null
  revealedInOrder: number | null
  assertedInChapterId: string | null
  sourceRevisionId: string | null
  sourceQuote: string | null
  narrativeMode: NarrativeMode
  truthStatus: TruthStatus
  confidence: number
  status: FactStatus
}

/** Raw `fact_reveals` row fields; the latest reveal at or before N wins. */
export interface FactRevealSourceRow {
  factId: string
  order: number
  truthStatus: TruthStatus
  narrativeMode: NarrativeMode
}

/** Raw `knowledge` row fields. */
export interface KnowledgeSourceRow {
  id: string
  characterId: string
  targetType: KnowledgeTargetType
  targetId: string | null
  propositionText: string | null
  learnedAtTick: number | null
  learnedInChapterId: string | null
  learnedInOrder: number | null
  status: KnowledgeStatus
  confidence: number
  sourceRevisionId: string | null
  sourceQuote: string | null
}

/** Raw `foreshadows` row plus the joined plant/due chapter orders. */
export interface ForeshadowSourceRow {
  id: string
  title: string
  description: string | null
  plantedChapterId: string | null
  plantedInOrder: number | null
  plannedPayoffChapterId: string | null
  dueByChapterId: string | null
  dueByOrder: number | null
  resolvedChapterId: string | null
  status: ForeshadowStatus
  importance: ForeshadowImportance
  relatedEntityIds: string[]
  setupQuote: string | null
}

export interface StateSliceSource {
  facts: readonly FactSourceRow[]
  factReveals: readonly FactRevealSourceRow[]
  knowledge: readonly KnowledgeSourceRow[]
  foreshadows: readonly ForeshadowSourceRow[]
}

/** A world fact evaluated at chapter N, with its effective truth and mode. */
export interface FactView {
  id: string
  subjectId: string | null
  predicate: FactPredicate
  objectId: string | null
  value: string | null
  validFromTick: number | null
  validToTick: number | null
  timePrecision: TimePrecision
  revealedInChapterId: string | null
  revealedInOrder: number | null
  assertedInChapterId: string | null
  sourceRevisionId: string | null
  sourceQuote: string | null
  truthStatus: TruthStatus
  narrativeMode: NarrativeMode
  confidence: number
}

/** Knowledge statuses that describe a live belief; `forgets` is excluded. */
export type ActiveKnowledgeStatus = 'knows' | 'suspects' | 'false_belief'

export interface KnowledgeView {
  id: string
  characterId: string
  targetType: KnowledgeTargetType
  targetId: string | null
  propositionText: string | null
  learnedAtTick: number | null
  learnedInChapterId: string | null
  learnedInOrder: number | null
  status: ActiveKnowledgeStatus
  confidence: number
  sourceRevisionId: string | null
  sourceQuote: string | null
}

export interface ForeshadowView {
  id: string
  title: string
  description: string | null
  plantedChapterId: string | null
  plantedInOrder: number | null
  plannedPayoffChapterId: string | null
  dueByChapterId: string | null
  dueByOrder: number | null
  status: ForeshadowStatus
  importance: ForeshadowImportance
  relatedEntityIds: string[]
  setupQuote: string | null
}

/** Everything a chapter-N generation/check may know, split into two buckets. */
export interface StateSlice {
  chapterOrder: number
  storyTick: number | null
  worldFacts: FactView[]
  claims: FactView[]
  knowledge: KnowledgeView[]
  foreshadows: ForeshadowView[]
}

const WORLD_NARRATIVE_MODES: ReadonlySet<NarrativeMode> = new Set(['reality', 'flashback'])
const CLAIM_TRUTH_STATUSES: ReadonlySet<TruthStatus> = new Set(['claim', 'belief', 'unknown'])

function isActiveKnowledgeStatus(status: KnowledgeStatus): status is ActiveKnowledgeStatus {
  return status === 'knows' || status === 'suspects' || status === 'false_belief'
}

/** Decodes a `value_json` payload; raw non-JSON text is kept verbatim. */
function decodeValue(valueJson: string | null): string | null {
  if (valueJson === null) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(valueJson)
    return typeof parsed === 'string' ? parsed : valueJson
  } catch {
    return valueJson
  }
}

/** Facts are valid on [valid_from_tick, valid_to_tick); null bounds are open. */
function isValidAtTick(fact: FactSourceRow, storyTick: number | null): boolean {
  if (storyTick === null) {
    return true
  }
  if (fact.validFromTick !== null && fact.validFromTick > storyTick) {
    return false
  }
  if (fact.validToTick !== null && fact.validToTick <= storyTick) {
    return false
  }
  return true
}

function toFactView(
  fact: FactSourceRow,
  truthStatus: TruthStatus,
  narrativeMode: NarrativeMode
): FactView {
  return {
    id: fact.id,
    subjectId: fact.subjectId,
    predicate: fact.predicate,
    objectId: fact.objectId,
    value: decodeValue(fact.valueJson),
    validFromTick: fact.validFromTick,
    validToTick: fact.validToTick,
    timePrecision: fact.timePrecision,
    revealedInChapterId: fact.revealedInChapterId,
    revealedInOrder: fact.revealedInOrder,
    assertedInChapterId: fact.assertedInChapterId,
    sourceRevisionId: fact.sourceRevisionId,
    sourceQuote: fact.sourceQuote,
    truthStatus,
    narrativeMode,
    confidence: fact.confidence
  }
}

function compareOrder(
  left: number | null,
  right: number | null,
  fallbackLeft: string,
  fallbackRight: string
): number {
  const leftOrder = left ?? Number.MAX_SAFE_INTEGER
  const rightOrder = right ?? Number.MAX_SAFE_INTEGER
  if (leftOrder !== rightOrder) {
    return leftOrder - rightOrder
  }
  if (fallbackLeft === fallbackRight) {
    return 0
  }
  return fallbackLeft < fallbackRight ? -1 : 1
}

/**
 * Selects the chapter-N state slice from committed rows:
 * - only `active` facts revealed at `order <= chapterOrder`;
 * - valid at `storyTick` (null means unbounded, the upper bound is exclusive);
 * - the latest `fact_reveals` row at `order <= chapterOrder` overrides the
 *   fact's default truth/mode;
 * - `true` + `reality`/`flashback` → `worldFacts`; `claim`/`belief`/`unknown`
 *   → `claims`; every other combination is excluded from both;
 * - knowledge learned at `order <= chapterOrder` with a live belief status;
 * - open foreshadows planted at `order <= chapterOrder`.
 */
export function selectStateSlice(
  source: StateSliceSource,
  chapterOrder: number,
  storyTick: number | null
): StateSlice {
  const latestReveal = new Map<string, FactRevealSourceRow>()
  for (const reveal of source.factReveals) {
    if (reveal.order > chapterOrder) {
      continue
    }
    const existing = latestReveal.get(reveal.factId)
    if (existing === undefined || reveal.order > existing.order) {
      latestReveal.set(reveal.factId, reveal)
    }
  }

  const worldFacts: FactView[] = []
  const claims: FactView[] = []
  for (const fact of source.facts) {
    if (fact.status !== 'active') {
      continue
    }
    if (fact.revealedInOrder === null || fact.revealedInOrder > chapterOrder) {
      continue
    }
    if (!isValidAtTick(fact, storyTick)) {
      continue
    }

    const reveal = latestReveal.get(fact.id)
    const truthStatus = reveal?.truthStatus ?? fact.truthStatus
    const narrativeMode = reveal?.narrativeMode ?? fact.narrativeMode
    if (truthStatus === 'true' && WORLD_NARRATIVE_MODES.has(narrativeMode)) {
      worldFacts.push(toFactView(fact, truthStatus, narrativeMode))
    } else if (CLAIM_TRUTH_STATUSES.has(truthStatus)) {
      claims.push(toFactView(fact, truthStatus, narrativeMode))
    }
  }

  const knowledge: KnowledgeView[] = []
  for (const row of source.knowledge) {
    if (row.learnedInOrder === null || row.learnedInOrder > chapterOrder) {
      continue
    }
    if (!isActiveKnowledgeStatus(row.status)) {
      continue
    }
    if (storyTick !== null && row.learnedAtTick !== null && row.learnedAtTick > storyTick) {
      continue
    }
    knowledge.push({
      id: row.id,
      characterId: row.characterId,
      targetType: row.targetType,
      targetId: row.targetId,
      propositionText: row.propositionText,
      learnedAtTick: row.learnedAtTick,
      learnedInChapterId: row.learnedInChapterId,
      learnedInOrder: row.learnedInOrder,
      status: row.status,
      confidence: row.confidence,
      sourceRevisionId: row.sourceRevisionId,
      sourceQuote: row.sourceQuote
    })
  }

  const foreshadows: ForeshadowView[] = []
  for (const row of source.foreshadows) {
    if (row.status !== 'open') {
      continue
    }
    if (row.plantedInOrder === null || row.plantedInOrder > chapterOrder) {
      continue
    }
    foreshadows.push({
      id: row.id,
      title: row.title,
      description: row.description,
      plantedChapterId: row.plantedChapterId,
      plantedInOrder: row.plantedInOrder,
      plannedPayoffChapterId: row.plannedPayoffChapterId,
      dueByChapterId: row.dueByChapterId,
      dueByOrder: row.dueByOrder,
      status: row.status,
      importance: row.importance,
      relatedEntityIds: [...row.relatedEntityIds],
      setupQuote: row.setupQuote
    })
  }

  worldFacts.sort((left, right) =>
    compareOrder(
      left.revealedInOrder,
      right.revealedInOrder,
      left.id,
      right.id
    )
  )
  claims.sort((left, right) =>
    compareOrder(left.revealedInOrder, right.revealedInOrder, left.id, right.id)
  )
  knowledge.sort((left, right) =>
    compareOrder(left.learnedInOrder, right.learnedInOrder, left.id, right.id)
  )
  foreshadows.sort((left, right) =>
    compareOrder(left.plantedInOrder, right.plantedInOrder, left.id, right.id)
  )

  return { chapterOrder, storyTick, worldFacts, claims, knowledge, foreshadows }
}
