import { inWindow } from './disclosure'
import {
  AppError,
  ChapterExtractionSchema,
  type ChapterExtraction,
  type ChapterView,
  type ExtractedEvent,
  type ExtractedFact,
  type ExtractedForeshadow,
  type ExtractedKnowledge,
  type ExtractionQuality,
  type EntityRow,
  type ExtractionCandidate
} from '@novel-studio/core'
import { z } from 'zod'
import { EXTRACTION_SYSTEM, SUMMARY_EXTRACTION_SYSTEM, buildExtractionPrompt } from '../ai/prompts'
import { generateStructured } from '../ai/structured'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import type { BlueprintRepository } from '../repositories/blueprintRepository'

/** `total` counts every extracted item before validation; `dropped` is invalid. */
export interface ExtractionStats {
  total: number
  dropped: number
}

/** Validated extraction plus the candidate wrappers Task 5 persists. */
export interface ExtractionResult {
  indexed: Set<ExtractionCandidate>
  quality: ExtractionQuality
  summary?: string
  extraction: ChapterExtraction
  candidates: ExtractionCandidate[]
  stats: ExtractionStats
}

export interface ExtractionServiceDeps {
  blueprints: BlueprintRepository
}

/** Story-time baseline of the nearest earlier canon chapter. */
export interface PriorStoryTime {
  label: string | null
  endTick: number | null
}

export interface ExtractionInput {
  refreshSummary?: boolean
  chapter: ChapterView
  /** The exact revision text the extraction must quote from. */
  content: string
  provider: AiProvider
  model: string
  /** Anchors the chapter's ticks to prior canon; null when none is committed. */
  priorStoryTime?: PriorStoryTime | null
  signal?: AbortSignal
  onUsage?: (usage: AiGenerationUsage) => void
}

// Every reference points to one contiguous, bounded span in this exact revision.
// Split oversized paragraphs without splitting UTF-16 surrogate pairs.
function indexEvidence(content: string) {
  const lines = new Map<string, string>()
  const numbered = content.split(/\r?\n/).flatMap((line) =>
    (line.match(/.{1,150}/gsu) ?? []).filter((part) => part.trim()).map((part) => {
      const id = 'L' + (lines.size + 1)
      lines.set(id, part)
      return '[' + id + '] ' + part
    }))
  return { lines, text: numbered.join('\n') }
}

// Keep the mapping local to this call. Persist only resolved project IDs.
function resolveReferences(raw: ChapterExtraction, ids: ReadonlyMap<string, string>): ChapterExtraction {
  const resolve = (id: string) => ids.get(id) ?? id
  const optional = (id: string | null) => id === null ? null : resolve(id)
  return {
    ...raw,
    facts: raw.facts.map((row) => ({
      ...row, subjectId: resolve(row.subjectId), objectId: optional(row.objectId)
    })),
    events: raw.events.map((row) => ({
      ...row, participantIds: row.participantIds.map(resolve), locationId: optional(row.locationId)
    })),
    knowledge: raw.knowledge.map((row) => ({
      ...row, characterId: resolve(row.characterId), targetId: optional(row.targetId)
    })),
    foreshadows: raw.foreshadows.map((row) => ({
      ...row, relatedEntityIds: row.relatedEntityIds.map(resolve)
    }))
  }
}

interface ValidationContext {
  content: string
  entityIds: ReadonlySet<string>
}

/** Kept as a call so both cancellation checks see the signal's current state. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

/** Every item must quote the revision text verbatim (`content.includes`). */
function hasValidQuote(quote: string, content: string): boolean {
  return quote.trim().length > 0 && content.includes(quote)
}

/** Null is allowed for optional references; non-null ids must be known. */
function isKnownEntity(id: string | null, entityIds: ReadonlySet<string>): boolean {
  return id === null || entityIds.has(id)
}

function isFactValid(fact: ExtractedFact, context: ValidationContext): boolean {
  return (
    hasValidQuote(fact.quote, context.content) &&
    isKnownEntity(fact.subjectId, context.entityIds) &&
    isKnownEntity(fact.objectId, context.entityIds)
  )
}

function isEventValid(event: ExtractedEvent, context: ValidationContext): boolean {
  return (
    hasValidQuote(event.quote, context.content) &&
    event.participantIds.every((id) => context.entityIds.has(id)) &&
    isKnownEntity(event.locationId, context.entityIds)
  )
}

function isKnowledgeValid(knowledge: ExtractedKnowledge, context: ValidationContext): boolean {
  if (!hasValidQuote(knowledge.quote, context.content)) {
    return false
  }
  if (!context.entityIds.has(knowledge.characterId)) {
    return false
  }
  // `secret`/`other` targets are described by propositionText and must not
  // carry an entity id; only an `entity` target references a known entity.
  if (knowledge.targetType !== 'entity') {
    return knowledge.targetId === null && knowledge.propositionText !== null
      ? knowledge.propositionText.trim().length > 0
      : false
  }
  return knowledge.targetId !== null && context.entityIds.has(knowledge.targetId)
}

/**
 * The extraction contract plus per-call tick invariants. Keeping these as
 * schema refinements means the shared runner's one repair retry applies; a
 * still-invalid result becomes a typed `AI_INVALID_OUTPUT`, never a silent
 * clamp or a provider-scale mismatch.
 */
function chapterExtractionSchema(
  priorEndTick: number | null,
  refreshSummary: boolean
): z.ZodType<ChapterExtraction & { summary?: string }> {
  const schema = refreshSummary
    ? ChapterExtractionSchema.extend({ summary: z.string().trim().min(1).max(1000) })
    : ChapterExtractionSchema
  return schema.superRefine((value, ctx) => {
    const { startTick, endTick } = value.chapterTime
    if (startTick !== null && endTick !== null && startTick > endTick) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['chapterTime', 'startTick'],
        message: 'chapterTime.startTick 不能晚于 endTick'
      })
    }
    if (priorEndTick !== null && startTick !== null && startTick < priorEndTick) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['chapterTime', 'startTick'],
        message: `chapterTime.startTick 必须大于或等于上一已定稿章节的结束刻 ${priorEndTick}`
      })
    }
  })
}

function isForeshadowValid(foreshadow: ExtractedForeshadow, context: ValidationContext): boolean {
  return (
    hasValidQuote(foreshadow.quote, context.content) &&
    foreshadow.relatedEntityIds.every((id) => context.entityIds.has(id))
  )
}

/**
 * Drops every item with a hallucinated quote or an unknown entity reference.
 * Invalid items never throw: they are counted in `stats.dropped` so a chapter
 * with one bad quote still produces the rest of its candidates.
 */
function validateExtraction(
  raw: ChapterExtraction,
  content: string,
  entities: readonly EntityRow[],
  lines: ReadonlyMap<string, string>
): ExtractionResult {
  const indexedData = new Set<ExtractionCandidate['data']>()
  for (const row of [...raw.facts, ...raw.events, ...raw.knowledge, ...raw.foreshadows]) {
    if (!/^L[0-9]+$/.test(row.quote)) continue
    const evidence = lines.get(row.quote)
    if (evidence === undefined) {
      row.quote = ''
    } else {
      row.quote = evidence
      indexedData.add(row)
    }
  }
  const types = new Map(entities.map((entity) => [entity.id, entity.type]))
  const context: ValidationContext = { content, entityIds: new Set(types.keys()) }
  const quality: ExtractionQuality = { extracted: 0, badQuote: 0, badReference: 0, badRole: 0 }
  // One primary rejection per item so the displayed totals reconcile.
  function keep(quote: string, valid: boolean, role = true): boolean {
    quality.extracted++
    if (!hasValidQuote(quote, content)) quality.badQuote++
    else if (!valid) quality.badReference++
    else if (!role) quality.badRole++
    else return true
    return false
  }
  const facts = raw.facts.filter((fact) => {
    const holding = fact.predicate === 'owns'
    const validRole = !holding || (types.get(fact.subjectId) === 'character' &&
      fact.objectId !== null && types.get(fact.objectId) === 'item' && fact.value === null)
    if (!keep(fact.quote, isFactValid(fact, context), validRole)) return false
    // A valid line number alone is not evidence that a specific item is present.
    if (holding || fact.predicate === 'uses_item') {
      const item = entities.find((entity) => entity.id === fact.objectId)
      if (item && ![item.name, ...item.aliases].some((name) => name.trim() && fact.quote.includes(name))) {
        quality.unrelatedItem = (quality.unrelatedItem ?? 0) + 1
        return false
      }
    }
    return true
  })
  const events = raw.events.filter((event) => keep(event.quote, isEventValid(event, context)))
  const knowledge = raw.knowledge.filter((item) => keep(item.quote, isKnowledgeValid(item, context),
    types.get(item.characterId) === 'character'))
  const foreshadows = raw.foreshadows.filter((item) => keep(item.quote, isForeshadowValid(item, context)))

  const candidates: ExtractionCandidate[] = [
    ...facts.map((data): ExtractionCandidate => ({ kind: 'fact', data })),
    ...events.map((data): ExtractionCandidate => ({ kind: 'event', data })),
    ...knowledge.map((data): ExtractionCandidate => ({ kind: 'knowledge', data })),
    ...foreshadows.map((data): ExtractionCandidate => ({ kind: 'foreshadow', data }))
  ]

  const total = raw.facts.length + raw.events.length + raw.knowledge.length + raw.foreshadows.length
  const valid = facts.length + events.length + knowledge.length + foreshadows.length

  return {
    extraction: {
      facts,
      events,
      knowledge,
      foreshadows,
      chapterTime: raw.chapterTime
    },
    candidates,
    quality,
    indexed: new Set(candidates.filter((candidate) => indexedData.has(candidate.data))),
    stats: { total, dropped: total - valid }
  }
}

/**
 * Extracts one chapter revision's facts/events/knowledge/foreshadows through
 * the shared structured runner, then validates every quote and entity id
 * against the revision text and the BlueprintView. It never writes: Task 5
 * owns extraction-run and candidate persistence.
 */
export class ExtractionService {
  private readonly blueprints: BlueprintRepository

  constructor(deps: ExtractionServiceDeps) {
    this.blueprints = deps.blueprints
  }

  async extract(input: ExtractionInput): Promise<ExtractionResult> {
    if (isAborted(input.signal)) {
      throw new AppError('AI_CANCELLED', 'AI 请求已取消')
    }

    const blueprint = this.blueprints.get()
    if (blueprint === null) {
      throw new AppError('BLUEPRINT_NOT_READY', '尚未生成故事蓝图')
    }

    const priorStoryTime = input.priorStoryTime ?? null
    const ids = new Map<string, string>()
    const entities = blueprint.entities.map((entity, index) => {
      const id = 'E' + (index + 1)
      ids.set(id, entity.id)
      return { ...entity, id }
    })
    const evidence = indexEvidence(input.content)
    const prompt = buildExtractionPrompt({
      chapterTitle: input.chapter.chapter.title,
      content: evidence.text,
      entities,
      anchors: blueprint.anchors.filter((anchor) => anchor.approvedAt !== null && inWindow(anchor, input.chapter.chapter.order)),
      chapterOrder: input.chapter.chapter.order,
      priorStoryTime
    })

    const raw = await generateStructured({
      provider: input.provider,
      model: input.model,
      schema: chapterExtractionSchema(priorStoryTime?.endTick ?? null, !!input.refreshSummary),
      system: input.refreshSummary ? SUMMARY_EXTRACTION_SYSTEM : EXTRACTION_SYSTEM,
      prompt,
      label: '章节抽取',
      maxTokens: 6000,
      signal: input.signal,
      onUsage: input.onUsage
    })

    // The provider may resolve just after a cancellation: never hand back
    // candidates the author already cancelled.
    if (isAborted(input.signal)) {
      throw new AppError('AI_CANCELLED', 'AI 请求已取消')
    }

    const result = validateExtraction(resolveReferences(raw, ids), input.content, blueprint.entities, evidence.lines)
    if (raw.summary) result.summary = raw.summary
    return result
  }
}
