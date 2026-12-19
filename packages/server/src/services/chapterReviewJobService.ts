import { AppError, type AiRoutingFeature, type JobRecord } from '@novel-studio/core'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import type { UsageRepository } from '../ai/usage'
import type { JobRunner } from '../jobs/jobRunner'
import type { ChapterReviewService } from './chapterReviewService'
import type { ChapterService } from './chapterService'

/** Request for running chapter-level (L1) review on a chapter. */
export interface StartReviewInput {
  chapterId: string
  /** Defaults to the chapter's current revision (draft or canon). */
  revisionId?: string
}

export interface ChapterReviewJobServiceDeps {
  /** Active project id; every usage row is attributed to it. */
  projectId: string
  review: ChapterReviewService
  chapters: ChapterService
  jobs: JobRunner
  usage: UsageRepository
  resolveAi: (feature: AiRoutingFeature) => Promise<{ provider: AiProvider; model: string; providerId: string }>
}

/**
 * Chapter-level review as a persisted `review` job. The chapter/revision is
 * validated before the job row is written; the output carries the revision
 * reviewed and the newest L1 run id so the renderer can highlight it.
 */
export class ChapterReviewJobService {
  private readonly projectId: string
  private readonly review: ChapterReviewService
  private readonly chapters: ChapterService
  private readonly jobs: JobRunner
  private readonly usage: UsageRepository
  private readonly resolveAi: ChapterReviewJobServiceDeps['resolveAi']

  constructor(deps: ChapterReviewJobServiceDeps) {
    this.projectId = deps.projectId
    this.review = deps.review
    this.chapters = deps.chapters
    this.jobs = deps.jobs
    this.usage = deps.usage
    this.resolveAi = deps.resolveAi
  }

  startReview(input: StartReviewInput): JobRecord {
    const { chapterId } = input
    const revision = this.chapters.get(chapterId).revision
    if (revision === null) {
      throw new AppError('NOT_FOUND', '版本不存在')
    }
    // R7: canon is allowed; only the current revision may be reviewed.
    if (input.revisionId !== undefined && input.revisionId !== revision.id) {
      throw new AppError('INVALID_INPUT', '只能审阅当前版本')
    }
    const revisionId = revision.id
    const jobInput = { chapterId, revisionId }

    return this.jobs.start(
      'review',
      jobInput,
      async (ctx) => {
        ctx.progress(0.05)
        const resolved = await this.resolveAi('review_l1')
        ctx.progress(0.15)

        const reviewView = await this.review.run({
          chapterId,
          revisionId,
          provider: resolved.provider,
          model: resolved.model,
          signal: ctx.signal,
          onUsage: (usage) => {
            this.recordUsage(resolved, usage)
            // The provider call has returned; persistence follows.
            ctx.progress(0.85)
          }
        })
        ctx.progress(0.95)

        // Runs are newest first, so this is the run the review just completed.
        const runId = reviewView.runs.find(
          (run) => run.layer === 'L1' && run.status === 'done'
        )?.id
        if (runId === undefined) {
          throw new AppError('INTERNAL', '审阅结果未保存')
        }
        return { chapterId, revisionId, runId }
      },
      { targetType: 'chapter', targetId: chapterId }
    )
  }

  private recordUsage(
    resolved: { provider: AiProvider; model: string; providerId: string },
    usage: AiGenerationUsage
  ): void {
    if (resolved.provider.recordsUsage) return
    this.usage.record({
      projectId: this.projectId,
      feature: 'review_l1',
      providerId: resolved.providerId,
      model: resolved.model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      ...(usage.cachedTokens !== undefined ? { cachedTokens: usage.cachedTokens } : {})
    })
  }
}
