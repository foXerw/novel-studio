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
  return content.includes(quote)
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
  entityIds: ReadonlySet<string>
): ExtractionResult {
  const context: ValidationContext = { content, entityIds }
  const facts = raw.facts.filter((fact) => isFactValid(fact, context))
  const events = raw.events.filter((event) => isEventValid(event, context))
  const knowledge = raw.knowledge.filter((item) => isKnowledgeValid(item, context))
  const foreshadows = raw.foreshadows.filter((item) => isForeshadowValid(item, context))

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
    const prompt = buildExtractionPrompt({
      chapterTitle: input.chapter.chapter.title,
      content: input.content,
      entities: blueprint.entities,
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

    const entityIds = new Set(blueprint.entities.map((entity) => entity.id))
    const result = validateExtraction(raw, input.content, entityIds)
    if (raw.summary) result.summary = raw.summary
    return result
  }
}
