import { AppError, type AiRoutingFeature, type JobRecord } from '@novel-studio/core'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import type { UsageRepository } from '../ai/usage'
import type { JobRunner } from '../jobs/jobRunner'
import type { ChapterAnalysisService } from './chapterAnalysisService'
import type { ChapterService } from './chapterService'

/** Request for retrying analysis on a chapter draft. */
export interface StartAnalyzeInput {
  chapterId: string
  /** Defaults to the chapter's current draft revision. */
  revisionId?: string
}

export interface ChapterAnalysisJobServiceDeps {
  /** Active project id; every usage row is attributed to it. */
  projectId: string
  analysis: ChapterAnalysisService
  chapters: ChapterService
  jobs: JobRunner
  usage: UsageRepository
  resolveAi: (feature: AiRoutingFeature) => Promise<{ provider: AiProvider; model: string; providerId: string }>
}

/**
 * Standalone analysis as a persisted `extraction` job, used to retry a chapter
 * whose draft was not analyzed (or whose analysis failed) after generation.
 * The chapter/revision is validated before the job row is written; the output
 * carries the revision id that was analyzed.
 */
export class ChapterAnalysisJobService {
  private readonly projectId: string
  private readonly analysis: ChapterAnalysisService
  private readonly chapters: ChapterService
  private readonly jobs: JobRunner
  private readonly usage: UsageRepository
  private readonly resolveAi: ChapterAnalysisJobServiceDeps['resolveAi']

  constructor(deps: ChapterAnalysisJobServiceDeps) {
    this.projectId = deps.projectId
    this.analysis = deps.analysis
    this.chapters = deps.chapters
    this.jobs = deps.jobs
    this.usage = deps.usage
    this.resolveAi = deps.resolveAi
  }

  startAnalyze(input: StartAnalyzeInput): JobRecord {
    const { chapterId } = input
    const view = this.chapters.get(chapterId)
    if (view.chapter.status === 'canon') {
      throw new AppError('INVALID_INPUT', '已定稿章节不能分析')
    }
    const revision = view.revision
    if (revision === null) {
      throw new AppError('NOT_FOUND', '版本不存在')
    }
    if (input.revisionId !== undefined && input.revisionId !== revision.id) {
      throw new AppError('INVALID_INPUT', '只能分析当前草稿版本')
    }
    const revisionId = revision.id
    const jobInput = { chapterId, revisionId }

    return this.jobs.start(
      'extraction',
      jobInput,
      async (ctx) => {
        ctx.progress(0.05)
        const resolved = await this.resolveAi('extraction')
        ctx.progress(0.15)

        await this.analysis.analyze({
          chapterId,
          revisionId,
          provider: resolved.provider,
          model: resolved.model,
          signal: ctx.signal,
          onUsage: (usage) => {
            this.recordUsage(resolved, usage)
            // The extraction provider call has returned; L0/persistence follow.
            ctx.progress(0.85)
          }
        })
        ctx.progress(0.95)

        return jobInput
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
      feature: 'extraction',
      providerId: resolved.providerId,
      model: resolved.model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      ...(usage.cachedTokens !== undefined ? { cachedTokens: usage.cachedTokens } : {})
    })
  }
}
