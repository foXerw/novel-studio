import { AppError, type AiRoutingFeature, type JobRecord } from '@novel-studio/core'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import type { UsageRepository } from '../ai/usage'
import type { JobRunner } from '../jobs/jobRunner'
import type { LongReviewService } from './longReviewService'

/** Dependencies for `LongReviewJobService`. */
export interface LongReviewJobServiceDeps {
  /** Active project id; every usage row is attributed to it. */
  projectId: string
  reviews: LongReviewService
  jobs: JobRunner
  usage: UsageRepository
  resolveAi: (feature: AiRoutingFeature) => Promise<{ provider: AiProvider; model: string; providerId: string }>
}

/** Request for running a volume-level (L2) review. */
export interface StartVolumeReviewInput {
  volumeId: string
}

/**
 * Long-form volume (L2) and book (L3) review as persisted `review` jobs.
 * Reviewability is validated before the job row is written so invalid requests
 * never queue. The output carries the newest completed run id for highlighting,
 * and every provider call is recorded in the usage ledger under the project.
 */
export class LongReviewJobService {
  private readonly projectId: string
  private readonly reviews: LongReviewService
  private readonly jobs: JobRunner
  private readonly usage: UsageRepository
  private readonly resolveAi: LongReviewJobServiceDeps['resolveAi']

  constructor(deps: LongReviewJobServiceDeps) {
    this.projectId = deps.projectId
    this.reviews = deps.reviews
    this.jobs = deps.jobs
    this.usage = deps.usage
    this.resolveAi = deps.resolveAi
  }

  startVolumeReview(input: StartVolumeReviewInput): JobRecord {
    const { volumeId } = input
    this.reviews.assertVolumeReviewable(volumeId)

    return this.jobs.start(
      'review',
      { volumeId },
      async (ctx) => {
        ctx.progress(0.05)
        const resolved = await this.resolveAi('review_l2')
        ctx.progress(0.15)

        const inbox = await this.reviews.runVolume({
          volumeId,
          provider: resolved.provider,
          model: resolved.model,
          signal: ctx.signal,
          onUsage: (usage) => {
            this.recordUsage(resolved, usage, 'review_l2')
            // The provider call has returned; persistence follows.
            ctx.progress(0.85)
          }
        })
        ctx.progress(0.95)

        // Runs are newest first, so this is the run the review just completed.
        const runId = inbox.runs.find(
          (run) =>
            run.layer === 'L2' &&
            run.scope === 'volume' &&
            run.targetId === volumeId &&
            run.status === 'done'
        )?.id
        if (runId === undefined) {
          throw new AppError('INTERNAL', '审阅结果未保存')
        }
        return { volumeId, runId }
      },
      { targetType: 'volume', targetId: volumeId }
    )
  }

  startBookReview(): JobRecord {
    this.reviews.assertBookReviewable()

    return this.jobs.start(
      'review',
      {},
      async (ctx) => {
        ctx.progress(0.05)
        const resolved = await this.resolveAi('review_l3')
        ctx.progress(0.15)

        const inbox = await this.reviews.runBook({
          provider: resolved.provider,
          model: resolved.model,
          signal: ctx.signal,
          onUsage: (usage) => {
            this.recordUsage(resolved, usage, 'review_l3')
            // The provider call has returned; persistence follows.
            ctx.progress(0.85)
          }
        })
        ctx.progress(0.95)

        // Runs are newest first, so this is the run the review just completed.
        const runId = inbox.runs.find(
          (run) =>
            run.layer === 'L3' &&
            run.scope === 'book' &&
            run.targetId === this.projectId &&
            run.status === 'done'
        )?.id
        if (runId === undefined) {
          throw new AppError('INTERNAL', '审阅结果未保存')
        }
        return { runId }
      },
      { targetType: 'project', targetId: this.projectId }
    )
  }

  private recordUsage(
    resolved: { provider: AiProvider; model: string; providerId: string },
    usage: AiGenerationUsage,
    feature: 'review_l2' | 'review_l3'
  ): void {
    if (resolved.provider.recordsUsage) return
    this.usage.record({
      projectId: this.projectId,
      feature,
      providerId: resolved.providerId,
      model: resolved.model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      ...(usage.cachedTokens !== undefined ? { cachedTokens: usage.cachedTokens } : {})
    })
  }
}
