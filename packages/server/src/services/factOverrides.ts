import type {
  ExtractedFact,
  ExtractionCandidate,
  FactOverrideAction,
  FactOverridePayload,
  FactOverrideScope
} from '@novel-studio/core'
import { factSemanticKey } from './impactAnalysis'

/** Active override row in the shape needed to apply it to extraction candidates. */
export interface ActiveFactOverride {
  id: string
  chapterId: string | null
  action: FactOverrideAction
  matchKey: string
  payload: FactOverridePayload | null
  reason: string
  scope: FactOverrideScope
}

function applyReplacePayload(
  fact: ExtractedFact,
  payload: FactOverridePayload
): ExtractedFact {
  const next: ExtractedFact = { ...fact, confidence: 1 }
  if (payload.subjectId !== undefined) {
    next.subjectId = payload.subjectId
  }
  if (payload.predicate !== undefined) {
    next.predicate = payload.predicate
  }
  if (payload.objectId !== undefined) {
    next.objectId = payload.objectId
  }
  if (payload.value !== undefined) {
    next.value = payload.value
  }
  if (payload.validFromTick !== undefined) {
    next.validFromTick = payload.validFromTick
  }
  if (payload.validToTick !== undefined) {
    next.validToTick = payload.validToTick
  }
  if (payload.timePrecision !== undefined) {
    next.timePrecision = payload.timePrecision
  }
  if (payload.truthStatus !== undefined) {
    next.truthStatus = payload.truthStatus
  }
  if (payload.narrativeMode !== undefined) {
    next.narrativeMode = payload.narrativeMode
  }
  return next
}

function assertFactFromOverride(override: ActiveFactOverride): ExtractedFact | null {
  const payload = override.payload
  if (
    payload === null ||
    payload.subjectId === undefined ||
    payload.predicate === undefined
  ) {
    return null
  }
  return {
    subjectId: payload.subjectId,
    predicate: payload.predicate,
    objectId: payload.objectId ?? null,
    value: payload.value ?? null,
    validFromTick: payload.validFromTick ?? null,
    validToTick: payload.validToTick ?? null,
    timePrecision: payload.timePrecision ?? 'unknown',
    narrativeMode: payload.narrativeMode ?? 'reality',
    truthStatus: payload.truthStatus ?? 'true',
    quote: `作者修正：${override.reason}`,
    confidence: 1
  }
}

/**
 * Applies active fact overrides to one extraction batch before L0 and
 * persistence (docs/01-design.md §9.3, docs/02-data-model.md §4.7).
 *
 * Only fact candidates match; events, knowledge, and foreshadows pass through.
 * Matching uses `factSemanticKey`: a matching suppress drops the candidate, a
 * replace overlays the first matching replace payload and sets confidence 1,
 * and asserts append a synthetic author-quoted fact when no remaining candidate
 * fact has the asserted key. Output order is deterministic: transformed input
 * order followed by asserts in override creation order.
 */
export function applyFactOverridesToCandidates(
  candidates: readonly ExtractionCandidate[],
  overrides: readonly ActiveFactOverride[]
): ExtractionCandidate[] {
  const transformed: ExtractionCandidate[] = []
  const remainingFactKeys = new Set<string>()

  for (const candidate of candidates) {
    if (candidate.kind !== 'fact') {
      transformed.push(candidate)
      continue
    }
    const key = factSemanticKey(candidate.data)
    let suppressed = false
    let replacement: ActiveFactOverride | undefined
    for (const override of overrides) {
      if (override.matchKey !== key) {
        continue
      }
      if (override.action === 'suppress') {
        suppressed = true
        break
      }
      if (override.action === 'replace' && replacement === undefined) {
        replacement = override
      }
    }
    if (suppressed) {
      continue
    }
    const data =
      replacement === undefined
        ? candidate.data
        : applyReplacePayload(candidate.data, replacement.payload ?? {})
    transformed.push({ kind: 'fact', data })
    remainingFactKeys.add(factSemanticKey(data))
  }

  const result = [...transformed]
  for (const override of overrides) {
    if (override.action !== 'assert') {
      continue
    }
    const data = assertFactFromOverride(override)
    if (data === null) {
      continue
    }
    const key = factSemanticKey(data)
    if (remainingFactKeys.has(key)) {
      continue
    }
    result.push({ kind: 'fact', data })
    remainingFactKeys.add(key)
  }
  return result
}
