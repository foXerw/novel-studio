import { inWindow } from './disclosure'
import {
  AppError,
  CONSISTENCY_EXCEPTION_SCOPES,
  L1ReviewSchema,
  type ChapterReviewView,
  type ConsistencyExceptionScope,
  type L1ContextTrimView,
  type L1IssuePayload
} from '@novel-studio/core'
import {
  L1_REVIEW_PROMPT_VERSION_ID,
  L1_REVIEW_RUBRIC,
  L1_REVIEW_SYSTEM,
  buildBudgetedL1ReviewPrompt,
  type L1ReviewDroppedContext
} from '../ai/prompts'
import { generateStructured } from '../ai/structured'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import type { UsageRepository } from '../ai/usage'
import type { BlueprintRepository } from '../repositories/blueprintRepository'
import type { ChapterRepository } from '../repositories/chapterRepository'
import type {
  ConsistencyRepository,
  L1ReviewIssueInput
} from '../repositories/consistencyRepository'
import type { StyleProfileRepository } from '../repositories/styleProfileRepository'

/** One L1 review attempt against the chapter's current revision. */
export interface ChapterReviewRunInput {
  chapterId: string
  revisionId: string
  provider: AiProvider
  model: string
  signal?: AbortSignal
  /**
   * Called with usage for every provider call that reports it, including the
   * repair retry, so the job can ledger every consumed call.
   */
  onUsage?: (usage: AiGenerationUsage) => void
}

/** Dependencies for `ChapterReviewService`. */
export interface ChapterReviewServiceDeps {
  projectId: string
  chapters: ChapterRepository
  blueprints: BlueprintRepository
  consistency: ConsistencyRepository
  usage: UsageRepository
  /** Optional project style profile source for the L1 prompt. */
  styleProfiles?: StyleProfileRepository
  /** Optional L1 prompt token budget override (defaults to 16,000). */
  l1ContextBudgetTokens?: number
  /** Dynamic budget source (settings-backed) resolved on every run when present. */
  getL1ContextBudgetTokens?: () => number
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** R10 normalization: trim, collapse whitespace, lowercase. */
function normalizeDedupBasis(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** Dedup basis is the anchor quote when present, otherwise the title. */
function l1DedupKey(chapterId: string, issue: L1IssuePayload): string {
  const basis = issue.anchorQuote ?? issue.title
  return `l1:${chapterId}:${issue.category}:${normalizeDedupBasis(basis)}`
}

/**
 * Chapter-level (L1) advisory review over the M3/M4 repositories.
 *
 * L1 never mutates Canon and never blocks a commit: it reads the current
 * revision, the approved blueprint, the prior state slice, and recent canon
 * summaries, runs one structured model call, and persists the surviving issues
 * as advisory `open` findings. Each run is written `running` before the
 * provider call and completed transactionally with its accumulated tokens, so
 * failures stay attributable and the content CAS prevents stale quotes from
 * reaching the panel. Re-runs supersede prior open L1 issues and never
 * re-report a finding the author already dismissed.
 */
/** True when the budgeted L1 prompt dropped any optional context. */
function isL1ContextTrimmed(dropped: L1ReviewDroppedContext): boolean {
  return (
    dropped.styleProfile ||
    dropped.recentSummaries > 0 ||
    dropped.foreshadows > 0 ||
    dropped.claims > 0 ||
    dropped.knowledge > 0 ||
    dropped.worldFacts > 0 ||
    dropped.anchors > 0
  )
}

export class ChapterReviewService {
  private readonly projectId: string
  private readonly chapters: ChapterRepository
  private readonly blueprints: BlueprintRepository
  private readonly consistency: ConsistencyRepository
  private readonly usage: UsageRepository
  private readonly styleProfiles: StyleProfileRepository | undefined
  private readonly l1ContextBudgetTokens: number | undefined
  private readonly getL1ContextBudgetTokens: (() => number) | undefined

  constructor(deps: ChapterReviewServiceDeps) {
    this.projectId = deps.projectId
    this.chapters = deps.chapters
    this.blueprints = deps.blueprints
    this.consistency = deps.consistency
    this.usage = deps.usage
    this.styleProfiles = deps.styleProfiles
    this.l1ContextBudgetTokens = deps.l1ContextBudgetTokens
    this.getL1ContextBudgetTokens = deps.getL1ContextBudgetTokens
  }

  async run(input: ChapterReviewRunInput): Promise<ChapterReviewView> {
    const { chapterId, revisionId } = input
    const chapterView = this.chapters.get(chapterId)
    const revision = chapterView.revision
    // R7: only the chapter's current revision may be reviewed; canon is allowed
    // because L1 is advisory and never writes the ledger.
    if (revision === null) {
      throw new AppError('NOT_FOUND', '版本不存在')
    }
    if (revision.id !== revisionId) {
      throw new AppError('INVALID_INPUT', '只能审阅当前版本')
    }

    const blueprint = this.blueprints.get()
    if (blueprint === null) {
      throw new AppError('BLUEPRINT_NOT_READY', '尚未生成故事蓝图')
    }

    const content = revision.content
    // The prompt is bounded to the L1 context budget: optional context is
    // trimmed deterministically while the chapter body, plan, rubric, and
    // output rules always stay verbatim. The trimming outcome is persisted on
    // the run row so the review panel can show what was dropped.
    const budgeted = buildBudgetedL1ReviewPrompt(
      {
        chapter: {
          order: chapterView.chapter.order,
          title: chapterView.chapter.title,
          content
        },
        plan: chapterView.plan,
        // Only approved anchors inform the review.
        anchors: blueprint.anchors.filter((anchor) => anchor.approvedAt !== null && inWindow(anchor, chapterView.chapter.order)),
        entities: blueprint.entities,
        // R12/R15: the full prior state slice is evaluated strictly before the
        // review chapter (order - 1), so a revision's own old canon rows never
        // leak into its advisory review; the heading still uses chapter.order.
        stateSlice: this.consistency.stateSlice(chapterView.chapter.order - 1, null),
        recentSummaries: this.chapters.listRecentSummaries(3, chapterView.chapter.order),
        rubric: L1_REVIEW_RUBRIC,
        styleProfile: this.styleProfiles?.get() ?? null
      },
      this.getL1ContextBudgetTokens?.() ?? this.l1ContextBudgetTokens
    )
    const prompt = budgeted.prompt
    const contextTrim: L1ContextTrimView = {
      budgetTokens: budgeted.budgetTokens,
      estimatedTokens: budgeted.estimatedTokens,
      trimmed: isL1ContextTrimmed(budgeted.dropped),
      dropped: { ...budgeted.dropped },
      droppedItems: budgeted.droppedItems
    }

    let runId: string | null = null
    let inputTokens = 0
    let outputTokens = 0
    try {
      // R11: attribute every provider call to a run row created beforehand.
      runId = this.consistency.startL1Run({
        chapterId,
        revisionId,
        model: input.model,
        promptVersionId: L1_REVIEW_PROMPT_VERSION_ID,
        contextTrim
      })

      const review = await generateStructured({
        provider: input.provider,
        model: input.model,
        schema: L1ReviewSchema,
        system: L1_REVIEW_SYSTEM,
        prompt,
        label: '章级审阅',
        maxTokens: 4000,
        signal: input.signal,
        onUsage: (usage) => {
          inputTokens += usage.inputTokens
          outputTokens += usage.outputTokens
          input.onUsage?.(usage)
        }
      })

      // Read the dismissal history before completing: issues still open from a
      // previous run are about to be closed as replaced and must remain
      // reportable, while author-dismissed keys stay suppressed (R10).
      const dismissedKeys = new Set(this.consistency.listDismissedL1Keys(chapterId))
      const seenKeys = new Set<string>()
      const issues: L1ReviewIssueInput[] = []
      for (const issue of review.issues) {
        // R14: only non-null quotes must be verbatim; null quotes are kept.
        // Empty/whitespace quotes carry no anchor, so they are normalized to
        // null before validation/dedup (the title then becomes the basis) and
        // before persistence.
        const anchorQuote =
          issue.anchorQuote !== null && issue.anchorQuote.trim().length === 0
            ? null
            : issue.anchorQuote
        const normalizedIssue: L1IssuePayload = { ...issue, anchorQuote }
        if (anchorQuote !== null && !content.includes(anchorQuote)) {
          continue
        }
        const dedupKey = l1DedupKey(chapterId, normalizedIssue)
        if (seenKeys.has(dedupKey)) {
          continue
        }
        seenKeys.add(dedupKey)
        if (dismissedKeys.has(dedupKey)) {
          continue
        }
        issues.push({ ...normalizedIssue, dedupKey })
      }

      this.consistency.completeL1Review({
        runId,
        chapterId,
        revisionId,
        expectedContent: content,
        issues,
        inputTokens,
        outputTokens
      })

      return this.getView(chapterId)
    } catch (error) {
      const message = errorMessage(error)
      if (runId !== null) {
        try {
          this.consistency.failL1Run({
            runId,
            error: message,
            inputTokens,
            outputTokens,
            // Cancellation keeps its own terminal status; everything else is
            // an error. Accumulated tokens stay visible in either case.
            ...(error instanceof AppError && error.code === 'AI_CANCELLED'
              ? { status: 'cancelled' as const }
              : {})
          })
        } catch {
          // Preserve the original typed failure if error bookkeeping also fails.
        }
      }
      throw error
    }
  }

  /**
   * Combined review read model for the chapter's current revision. An explicit
   * `revisionId` must be that current revision; a chapter without revisions
   * yields the empty view with the project's usage summary.
   */
  getView(chapterId: string, revisionId?: string): ChapterReviewView {
    const chapterView = this.chapters.get(chapterId)
    const current = chapterView.revision
    if (revisionId !== undefined && (current === null || current.id !== revisionId)) {
      throw new AppError('INVALID_INPUT', '只能查看当前版本')
    }

    const usage = this.usage.summary(this.projectId)
    if (current === null) {
      return {
        chapterId,
        revisionId: null,
        runs: [],
        issues: [],
        candidates: [],
        context: null,
        usage
      }
    }

    return {
      chapterId,
      revisionId: current.id,
      runs: this.consistency.listReviewRuns(chapterId, current.id),
      issues: this.consistency.listReviewIssues(chapterId, current.id),
      entityNames: Object.fromEntries(
        (this.blueprints.get()?.entities ?? []).map((entity) => [entity.id, entity.name])
      ),
      candidates: this.consistency.listCandidates(chapterId, current.id),
      context: this.chapters.getContext(chapterId, current.id),
      usage
    }
  }

  /**
   * Dismisses one open issue with a required reason. L0 blockers stay gated
   * (M5 owns the exception flow); every L1 issue and every non-blocker L0
   * finding may be dismissed. Returns the chapter's current review view.
   */
  dismissIssue(issueId: string, reason: string): ChapterReviewView {
    const trimmed = reason.trim()
    if (trimmed === '') {
      throw new AppError('INVALID_INPUT', '驳回理由不能为空')
    }

    const issue = this.consistency.getReviewIssue(issueId)
    if (issue === null) {
      throw new AppError('NOT_FOUND', '问题不存在')
    }
    if (issue.status !== 'open') {
      throw new AppError('INVALID_INPUT', '只能驳回未处理的问题')
    }
    if (issue.layer === 'L0' && issue.severity === 'blocker') {
      throw new AppError('INVALID_INPUT', 'L0 硬冲突不能驳回，请修复或标为例外')
    }

    this.consistency.dismissReviewIssue(issueId, trimmed)
    return this.getView(issue.chapterId)
  }

  /**
   * Marks one open L0 blocker as an author-declared exception with a required
   * trimmed reason and scope. The exception unblocks Canon commit while active;
   * `revokeException` later reopens the issue and restores the gate.
   */
  addException(
    issueId: string,
    reason: string,
    scope: ConsistencyExceptionScope
  ): ChapterReviewView {
    const trimmed = reason.trim()
    if (trimmed === '') {
      throw new AppError('INVALID_INPUT', '例外理由不能为空')
    }
    if (!CONSISTENCY_EXCEPTION_SCOPES.includes(scope)) {
      throw new AppError('INVALID_INPUT', '无效的例外范围')
    }

    const issue = this.consistency.getReviewIssue(issueId)
    if (issue === null) {
      throw new AppError('NOT_FOUND', '问题不存在')
    }
    if (issue.status !== 'open') {
      throw new AppError('INVALID_INPUT', '只能处理未处理的问题')
    }
    if (!(issue.layer === 'L0' && issue.severity === 'blocker')) {
      throw new AppError('INVALID_INPUT', '只有阻断定稿的 L0 硬冲突可以标为例外')
    }

    this.consistency.createExceptionForIssue({ issueId, reason: trimmed, scope })
    return this.getView(issue.chapterId)
  }

  /**
   * Revokes a previously created exception, reopening the linked issue(s) in
   * the same transaction, and returns the updated chapter review view.
   */
  revokeException(exceptionId: string): ChapterReviewView {
    const { chapterId } = this.consistency.revokeException(exceptionId)
    return this.getView(chapterId)
  }
}
