import type {
  ExtractedFact,
  ExtractionCandidate,
  FactOverrideAction,
  FactOverridePayload,
  FactOverrideScope
} from '@novel-studio/core'
import { factSemanticKey } from './impactAnalysis'

/** Prefix used for synthetic author-correction quotes (5 UTF-16 code units). */
const OVERRIDE_QUOTE_PREFIX = '作者修正：'

/** Matches the core extraction quote cap (`ExtractionQuoteSchema` max 300). */
const OVERRIDE_QUOTE_MAX_LENGTH = 300

/**
 * Builds the synthetic author quote for an immediate or re-applied `assert`
 * override. The full reason is stored on the override, but quotes persisted
 * into facts/candidates must satisfy the 300 UTF-16 code-unit extraction cap
 * without splitting a surrogate pair (so validation never breaks later).
 */
export function overrideQuote(reason: string): string {
  let quote = OVERRIDE_QUOTE_PREFIX
  for (const codePoint of Array.from(reason)) {
    if (quote.length + codePoint.length > OVERRIDE_QUOTE_MAX_LENGTH) {
      break
    }
    quote += codePoint
  }
  return quote
}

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
    quote: overrideQuote(override.reason),
    confidence: 1
  }
}

/**
 * Applies active fact overrides to one extraction batch before L0 and
 * persistence (docs/01-design.md §9.3, docs/02-data-model.md §4.7).
 *
 * Overrides are sequential operations in creation (`rowid`) order so later
 * corrections compose with and supersede earlier ones:
 * - `suppress` removes every fact candidate whose **current** semantic key
 *   matches `matchKey`.
 * - `replace` overlays payload fields on every fact candidate whose current
 *   key matches `matchKey`, sets confidence 1, and changes its current key for
 *   subsequent overrides; the original quote is kept.
 * - `assert` supersedes matching unconfirmed model claims, then appends
 *   the author-quoted fact unless a remaining candidate has the same key.
 *
 * Non-fact candidates pass through untouched at their positions. Output order
 * is deterministic: surviving candidates in order, followed by appended
 * asserts in override order.
 */
export function applyFactOverridesToCandidates(
  candidates: readonly ExtractionCandidate[],
  overrides: readonly ActiveFactOverride[],
  needsConfirmation: ReadonlySet<ExtractionCandidate> = new Set()
): ExtractionCandidate[] {
  let current: ExtractionCandidate[] = [...candidates]

  for (const override of overrides) {
    if (override.action === 'suppress') {
      current = current.filter(
        (candidate) =>
          candidate.kind !== 'fact' ||
          factSemanticKey(candidate.data) !== override.matchKey
      )
      continue
    }

    if (override.action === 'replace') {
      current = current.map((candidate) => {
        if (candidate.kind !== 'fact') {
          return candidate
        }
        if (factSemanticKey(candidate.data) !== override.matchKey) {
          return candidate
        }
        return {
          kind: 'fact',
          data: applyReplacePayload(candidate.data, override.payload ?? {})
        }
      })
      continue
    }

    const data = assertFactFromOverride(override)
    if (data === null) {
      continue
    }
    const key = factSemanticKey(data)
    // A matching model claim can be skipped on commit. Keep the author's
    // original evidence and timing instead of letting it mask an assertion.
    current = current.filter((candidate) =>
      !needsConfirmation.has(candidate) || candidate.kind !== 'fact' ||
      factSemanticKey(candidate.data) !== key
    )
    const exists = current.some(
      (candidate) =>
        candidate.kind === 'fact' && factSemanticKey(candidate.data) === key
    )
    if (!exists) {
      current.push({ kind: 'fact', data })
    }
  }

  return current
}
