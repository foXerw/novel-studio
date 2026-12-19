import {
  AppError,
  DRAFT_SAVED_PROGRESS,
  type AiRoutingFeature,
  type ChapterGenerateInput,
  type JobRecord
} from '@novel-studio/core'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import { UsageRepository } from '../ai/usage'
import { JobRunner } from '../jobs/jobRunner'
import type { ChapterAnalysisService } from './chapterAnalysisService'
import { ChapterService } from './chapterService'

export interface ChapterJobServiceDeps {
  /** Active project id; every usage row is attributed to it. */
  projectId: string
  chapters: ChapterService
  /** Runs extraction + L0 on the freshly saved draft before the job completes. */
  analysis: ChapterAnalysisService
  jobs: JobRunner
  usage: UsageRepository
  resolveAi: (feature: AiRoutingFeature) => Promise<{ provider: AiProvider; model: string; providerId: string }>
}

/**
 * Chapter generation as a persisted `generation` job: resolves the configured
 * AI provider, generates and saves a draft through `ChapterService`, analyzes
 * the draft revision, and records every provider call's usage (`generation` for
 * the draft, `extraction` for analysis), attributed to the active project. A
 * canon chapter is rejected before the job row is written; the service re-checks
 * it when the handler runs so a chapter committed while queued is also protected.
 * An analysis failure keeps the saved draft, marks its analysis `error`, and
 * fails the job.
 */
export class ChapterJobService {
  private readonly projectId: string
  private readonly chapters: ChapterService
  private readonly analysis: ChapterAnalysisService
  private readonly jobs: JobRunner
  private readonly usage: UsageRepository
  private readonly resolveAi: ChapterJobServiceDeps['resolveAi']

  constructor(deps: ChapterJobServiceDeps) {
    this.projectId = deps.projectId
    this.chapters = deps.chapters
    this.analysis = deps.analysis
    this.jobs = deps.jobs
    this.usage = deps.usage
    this.resolveAi = deps.resolveAi
  }

  startGenerate(input: ChapterGenerateInput): JobRecord {
    const { chapterId, instruction } = input

    // Read the chapter before queuing so a canon target never creates a job.
    const view = this.chapters.get(chapterId)
    if (view.chapter.status === 'canon') {
      throw new AppError('INVALID_INPUT', '已定稿章节不能重新生成')
    }

    // A stale studio or a lost job response must not generate over a saved draft.
    const draftId = view.revision?.status === 'draft' ? view.revision.id : undefined
    if (input.regenerateRevisionId !== draftId) {
      throw new AppError('INVALID_INPUT', '已有草稿，请打开草稿重新分析，无需再次生成正文')
    }
    if (this.jobs.hasLiveActive()) {
      throw new AppError('JOB_RUNNING', '请等待当前任务完成')
    }

    const jobInput = { chapterId, instruction, regenerateRevisionId: draftId }

    return this.jobs.start(
      'generation',
      jobInput,
      async (ctx) => {
        ctx.progress(0.05)
        const resolved = await this.resolveAi('generation')
        ctx.progress(0.15)

        const generated = await this.chapters.generateDraft({
          chapterId,
          ...(instruction === undefined ? {} : { instruction }),
          provider: resolved.provider,
          model: resolved.model,
          signal: ctx.signal,
          onUsage: (usage) => this.recordUsage(resolved, usage, 'generation')
        })

        if (generated.revision === null) {
          throw new AppError('INTERNAL', '章节草稿未保存')
        }
        const revisionId = generated.revision.id
        ctx.progress(DRAFT_SAVED_PROGRESS)

        // Extraction is routed separately from generation: a job may draft
        // with a strong model and analyze with a cheaper one.
        const extractResolved = await this.resolveAi('extraction')
        // Analyze in the same job so Canon commit can require a ready revision.
        // An analysis failure keeps the saved draft and fails the job.
        await this.analysis.analyze({
          chapterId,
          revisionId,
          provider: extractResolved.provider,
          model: extractResolved.model,
          signal: ctx.signal,
          onUsage: (usage) => {
            this.recordUsage(extractResolved, usage, 'extraction')
            // The extraction provider call has returned; L0/persistence follow.
            ctx.progress(0.85)
          }
        })
        ctx.progress(0.95)

        return { chapterId, revisionId }
      },
      { targetType: 'chapter', targetId: chapterId }
    )
  }

  private recordUsage(
    resolved: { provider: AiProvider; model: string; providerId: string },
    usage: AiGenerationUsage,
    feature: 'generation' | 'extraction'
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
