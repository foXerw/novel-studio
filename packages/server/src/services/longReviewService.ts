import {
  AppError,
  L2ReviewSchema,
  L3ReviewSchema,
  type BlueprintView,
  type EntityRow,
  type LongReviewIssuePayload,
  type ReviewInboxView
} from '@novel-studio/core'
import {
  L2_REVIEW_PROMPT_VERSION_ID,
  L2_REVIEW_SYSTEM,
  L3_REVIEW_PROMPT_VERSION_ID,
  L3_REVIEW_SYSTEM,
  buildL2ReviewPrompt,
  buildL3ReviewPrompt
} from '../ai/prompts'
import { generateStructured } from '../ai/structured'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import type { BlueprintRepository } from '../repositories/blueprintRepository'
import type { ChapterRepository } from '../repositories/chapterRepository'
import type { ConsistencyRepository } from '../repositories/consistencyRepository'
import type {
  BookReviewScope,
  LongReviewIssueInput,
  LongReviewLayer,
  ReviewInboxRepository,
  VolumeReviewScope
} from '../repositories/reviewInboxRepository'
import type { StyleProfileRepository } from '../repositories/styleProfileRepository'
import {
  buildBookReviewContext,
  buildVolumeReviewContext,
  type LongReviewChapterInfo,
  type LongReviewEntityInfo,
  type LongReviewFactInfo,
  type LongReviewForeshadowInfo
} from './longReviewContext'
import type { FactView, ForeshadowView } from './stateSlice'

/** Dependencies for `LongReviewService`. */
export interface LongReviewServiceDeps {
  projectId: string
  chapters: ChapterRepository
  blueprints: BlueprintRepository
  consistency: ConsistencyRepository
  inbox: ReviewInboxRepository
  /** Optional style profile source; long-form reviews do not consume it. */
  styleProfiles?: StyleProfileRepository
}

/** One volume-level (L2) review request. */
export interface RunVolumeReviewInput {
  volumeId: string
  provider: AiProvider
  model: string
  signal?: AbortSignal
  /**
   * Called with usage for every provider call that reports it, including the
   * repair retry, so the job can ledger every consumed call.
   */
  onUsage?: (usage: AiGenerationUsage) => void
}

/** One book-level (L3) review request. */
export interface RunBookReviewInput {
  provider: AiProvider
  model: string
  signal?: AbortSignal
  /**
   * Called with usage for every provider call that reports it, including the
   * repair retry, so the job can ledger every consumed call.
   */
  onUsage?: (usage: AiGenerationUsage) => void
}

interface VolumeReviewTarget {
  scope: VolumeReviewScope
  canonChapters: LongReviewChapterInfo[]
  lastOrder: number
  blueprint: BlueprintView
}

interface BookReviewTarget {
  scope: BookReviewScope
  canonChapters: LongReviewChapterInfo[]
  lastOrder: number
  blueprint: BlueprintView
}

interface ExecuteReviewInput<T> {
  layer: LongReviewLayer
  scope: 'volume' | 'book'
  targetId: string
  promptVersionId: string
  model: string
  signal?: AbortSignal
  onUsage?: (usage: AiGenerationUsage) => void
  canonChapters: readonly LongReviewChapterInfo[]
  generate: (onUsage: (usage: AiGenerationUsage) => void) => Promise<T>
}

interface MapIssuesInput {
  issues: readonly LongReviewIssuePayload[]
  layer: LongReviewLayer
  targetId: string
  canonChapterIdByOrder: ReadonlyMap<number, string>
  dismissedKeys: ReadonlySet<string>
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== '') {
    return error.message
  }
  if (typeof error === 'string' && error.trim() !== '') {
    return error
  }
  return '审阅失败'
}

/** R10 normalization: trim, collapse internal whitespace to one space, lowercase. */
function normalizeDedupTitle(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

function toFactInfo(fact: FactView): LongReviewFactInfo {
  return {
    subjectId: fact.subjectId,
    predicate: fact.predicate,
    objectId: fact.objectId,
    value: fact.value,
    truthStatus: fact.truthStatus,
    narrativeMode: fact.narrativeMode,
    validFromTick: fact.validFromTick,
    validToTick: fact.validToTick,
    quote: fact.sourceQuote,
    revealedInOrder: fact.revealedInOrder
  }
}

function toForeshadowInfo(row: ForeshadowView): LongReviewForeshadowInfo {
  return {
    title: row.title,
    description: row.description,
    status: row.status,
    plantedInOrder: row.plantedInOrder,
    dueByOrder: row.dueByOrder,
    importance: row.importance
  }
}

function toEntityInfos(entities: readonly EntityRow[]): LongReviewEntityInfo[] {
  return entities.map((entity) => ({
    id: entity.id,
    name: entity.name,
    type: entity.type,
    summary: entity.summary
  }))
}

/**
 * Applies dedup suppression and chapter mapping to one model response: keys
 * the author already dismissed are skipped, duplicate keys within the same
 * response keep the first occurrence, and `chapterId` resolves the payload's
 * `chapterOrder` to a canon chapter in scope (or null).
 */
function mapLongReviewIssues(input: MapIssuesInput): LongReviewIssueInput[] {
  const prefix = input.layer === 'L2' ? 'l2' : 'l3'
  const seenKeys = new Set<string>()
  const issues: LongReviewIssueInput[] = []
  for (const issue of input.issues) {
    const dedupKey = `${prefix}:${input.targetId}:${issue.category}:${normalizeDedupTitle(issue.title)}`
    if (seenKeys.has(dedupKey)) {
      continue
    }
    seenKeys.add(dedupKey)
    if (input.dismissedKeys.has(dedupKey)) {
      continue
    }
    const chapterId =
      issue.chapterOrder === null
        ? null
        : (input.canonChapterIdByOrder.get(issue.chapterOrder) ?? null)
    issues.push({ ...issue, dedupKey, chapterId })
  }
  return issues
}

/**
 * Volume-level (L2) and book-level (L3) advisory review over the M6 review
 * inbox repository.
 *
 * L2/L3 never mutate Canon or the fact ledger: they read the ordered scope
 * built from canon summaries and approved plans, the volume-end/book-end state
 * slice, and the approved blueprint's entities, run one structured model call
 * (plus at most one repair retry), and persist only review runs/issues. Failed
 * or cancelled attempts remain attributable with their spent tokens, and
 * re-runs replace prior open issues while suppressing author-dismissed keys.
 */
export class LongReviewService {
  private readonly projectId: string
  private readonly blueprints: BlueprintRepository
  private readonly consistency: ConsistencyRepository
  private readonly inbox: ReviewInboxRepository

  constructor(deps: LongReviewServiceDeps) {
    this.projectId = deps.projectId
    this.blueprints = deps.blueprints
    this.consistency = deps.consistency
    this.inbox = deps.inbox
  }

  /** Throws the volume review preconditions in scope, canon, blueprint order. */
  assertVolumeReviewable(volumeId: string): void {
    this.loadVolumeTarget(volumeId)
  }

  /** Throws the book review preconditions in canon, blueprint order. */
  assertBookReviewable(): void {
    this.loadBookTarget()
  }

  async runVolume(input: RunVolumeReviewInput): Promise<ReviewInboxView> {
    const target = this.loadVolumeTarget(input.volumeId)
    const slice = this.consistency.stateSlice(target.lastOrder, null)
    const facts = [...slice.worldFacts, ...slice.claims].map(toFactInfo)
    const foreshadows = slice.foreshadows.map(toForeshadowInfo)
    const entities = toEntityInfos(target.blueprint.entities)
    const context = buildVolumeReviewContext({
      projectTitle: target.scope.projectTitle,
      volume: target.scope.volume,
      facts,
      foreshadows,
      entities
    })
    const prompt = buildL2ReviewPrompt({
      volumeTitle: target.scope.volume.title,
      volumeOrder: target.scope.volume.order,
      context
    })

    return this.executeReview({
      layer: 'L2',
      scope: 'volume',
      targetId: input.volumeId,
      promptVersionId: L2_REVIEW_PROMPT_VERSION_ID,
      model: input.model,
      signal: input.signal,
      onUsage: input.onUsage,
      canonChapters: target.canonChapters,
      generate: (onUsage) =>
        generateStructured({
          provider: input.provider,
          model: input.model,
          schema: L2ReviewSchema,
          system: L2_REVIEW_SYSTEM,
          prompt,
          label: '卷级审阅',
          maxTokens: 4000,
          signal: input.signal,
          onUsage
        })
    })
  }

  async runBook(input: RunBookReviewInput): Promise<ReviewInboxView> {
    const target = this.loadBookTarget()
    const slice = this.consistency.stateSlice(target.lastOrder, null)
    const facts = [...slice.worldFacts, ...slice.claims].map(toFactInfo)
    // L3 reviews the whole book, so resolved and abandoned foreshadows stay
    // visible; L2 keeps the open-only state slice.
    const foreshadows = this.inbox.listAllForeshadows()
    // R11: entity names resolve fact subjects/objects identically to L2.
    const entities = toEntityInfos(target.blueprint.entities)
    const context = buildBookReviewContext({
      projectTitle: target.scope.projectTitle,
      premise: target.scope.premise ?? '',
      storyContract: target.scope.storyContract,
      volumes: target.scope.volumes,
      facts,
      foreshadows,
      entities
    })
    const prompt = buildL3ReviewPrompt({
      bookTitle: target.scope.projectTitle,
      context
    })

    return this.executeReview({
      layer: 'L3',
      scope: 'book',
      targetId: this.projectId,
      promptVersionId: L3_REVIEW_PROMPT_VERSION_ID,
      model: input.model,
      signal: input.signal,
      onUsage: input.onUsage,
      canonChapters: target.canonChapters,
      generate: (onUsage) =>
        generateStructured({
          provider: input.provider,
          model: input.model,
          schema: L3ReviewSchema,
          system: L3_REVIEW_SYSTEM,
          prompt,
          label: '全书审阅',
          maxTokens: 4000,
          signal: input.signal,
          onUsage
        })
    })
  }

  /** Project-wide review inbox read model. */
  getInbox(): ReviewInboxView {
    return this.inbox.getInbox()
  }

  /**
   * Dismisses one open issue with a required reason. L0 blockers stay gated
   * (M5 owns the exception flow); every L2/L3 issue and every non-blocker L0
   * finding may be dismissed.
   */
  dismissIssue(issueId: string, reason: string): ReviewInboxView {
    const trimmed = reason.trim()
    if (trimmed === '') {
      throw new AppError('INVALID_INPUT', '驳回理由不能为空')
    }

    const issue = this.inbox.getIssue(issueId)
    if (issue === null) {
      throw new AppError('NOT_FOUND', '问题不存在')
    }
    if (issue.status !== 'open') {
      throw new AppError('INVALID_INPUT', '只能驳回未处理的问题')
    }
    if (issue.layer === 'L0' && issue.severity === 'blocker') {
      throw new AppError('INVALID_INPUT', 'L0 硬冲突不能驳回，请修复或标为例外')
    }

    this.inbox.dismissIssue(issueId, trimmed)
    return this.getInbox()
  }

  /**
   * Dismisses many open issues with one shared reason. The selection is
   * deduplicated (first-seen order) and every target is validated before any
   * row changes, so one invalid id leaves the whole batch untouched.
   */
  dismissIssues(issueIds: readonly string[], reason: string): ReviewInboxView {
    const trimmed = reason.trim()
    if (trimmed === '') {
      throw new AppError('INVALID_INPUT', '驳回理由不能为空')
    }

    const uniqueIds: string[] = []
    const seen = new Set<string>()
    for (const issueId of issueIds) {
      if (!seen.has(issueId)) {
        seen.add(issueId)
        uniqueIds.push(issueId)
      }
    }
    if (uniqueIds.length === 0) {
      throw new AppError('INVALID_INPUT', '请选择要驳回的问题')
    }

    for (const issueId of uniqueIds) {
      const issue = this.inbox.getIssue(issueId)
      if (issue === null) {
        throw new AppError('NOT_FOUND', '问题不存在')
      }
      if (issue.status !== 'open') {
        throw new AppError('INVALID_INPUT', '只能驳回未处理的问题')
      }
      if (issue.layer === 'L0' && issue.severity === 'blocker') {
        throw new AppError('INVALID_INPUT', 'L0 硬冲突不能驳回，请修复或标为例外')
      }
    }

    this.inbox.dismissIssues(uniqueIds, trimmed)
    return this.getInbox()
  }

  private requireApprovedBlueprint(): BlueprintView {
    const blueprint = this.blueprints.get()
    if (blueprint === null) {
      throw new AppError('BLUEPRINT_NOT_READY', '尚未生成故事蓝图')
    }
    if (!blueprint.approved) {
      throw new AppError('BLUEPRINT_NOT_READY', '蓝图尚未批准')
    }
    return blueprint
  }

  private loadVolumeTarget(volumeId: string): VolumeReviewTarget {
    const scope = this.inbox.getVolumeReviewScope(volumeId)
    if (scope === null) {
      throw new AppError('NOT_FOUND', '卷不存在')
    }
    const canonChapters = scope.chapters.filter((chapter) => chapter.status === 'canon')
    if (canonChapters.length === 0) {
      throw new AppError('INVALID_INPUT', '本卷尚无已定稿章节，无法进行卷级审阅')
    }
    const blueprint = this.requireApprovedBlueprint()
    return {
      scope,
      canonChapters,
      lastOrder: Math.max(...canonChapters.map((chapter) => chapter.order)),
      blueprint
    }
  }

  private loadBookTarget(): BookReviewTarget {
    const scope = this.inbox.getBookReviewScope()
    const canonChapters = scope.volumes
      .flatMap((volume) => volume.chapters)
      .filter((chapter) => chapter.status === 'canon')
    if (canonChapters.length === 0) {
      throw new AppError('INVALID_INPUT', '尚无已定稿章节，无法进行全书审阅')
    }
    const blueprint = this.requireApprovedBlueprint()
    return {
      scope,
      canonChapters,
      lastOrder: Math.max(...canonChapters.map((chapter) => chapter.order)),
      blueprint
    }
  }

  /**
   * Shared run lifecycle for L2/L3: starts the run row, calls the model while
   * accumulating tokens across every usage callback, aborts before persistence
   * when cancelled, completes with filtered/deduped issues, and marks the run
   * cancelled/error with spent tokens on any failure after run creation.
   */
  private async executeReview<T extends { issues: LongReviewIssuePayload[] }>(
    input: ExecuteReviewInput<T>
  ): Promise<ReviewInboxView> {
    let runId: string | null = null
    let inputTokens = 0
    let outputTokens = 0
    const canonChapterIdByOrder = new Map(
      input.canonChapters.map((chapter) => [chapter.order, chapter.id])
    )

    try {
      runId = this.inbox.startLongReviewRun({
        layer: input.layer,
        scope: input.scope,
        targetId: input.targetId,
        model: input.model,
        promptVersionId: input.promptVersionId
      })

      const result = await input.generate((usage) => {
        inputTokens += usage.inputTokens
        outputTokens += usage.outputTokens
        input.onUsage?.(usage)
      })

      // The provider may resolve just after a cancellation: never persist a
      // review the author already cancelled.
      if (input.signal?.aborted === true) {
        throw new AppError('AI_CANCELLED', 'AI 请求已取消')
      }

      // Read dismissal history before completing: issues still open from a
      // previous run are about to be closed as replaced and must remain
      // reportable, while author-dismissed keys stay suppressed (R10).
      const dismissedKeys = new Set(this.inbox.listDismissedKeys(input.layer, input.targetId))
      const issues = mapLongReviewIssues({
        issues: result.issues,
        layer: input.layer,
        targetId: input.targetId,
        canonChapterIdByOrder,
        dismissedKeys
      })

      this.inbox.completeLongReview({
        runId,
        layer: input.layer,
        scope: input.scope,
        targetId: input.targetId,
        issues,
        inputTokens,
        outputTokens
      })

      return this.getInbox()
    } catch (error) {
      if (runId !== null) {
        try {
          this.inbox.failLongReviewRun({
            runId,
            status: input.signal?.aborted === true ? 'cancelled' : 'error',
            error: errorMessage(error),
            inputTokens,
            outputTokens
          })
        } catch {
          // Preserve the original failure if error bookkeeping also fails.
        }
      }
      throw error
    }
  }
}
