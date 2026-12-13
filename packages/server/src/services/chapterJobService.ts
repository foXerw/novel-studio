import { AppError, type ChapterGenerateInput, type JobRecord } from '@novel-studio/core'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import { UsageRepository } from '../ai/usage'
import { JobRunner } from '../jobs/jobRunner'
import { ChapterService } from './chapterService'

export interface ChapterJobServiceDeps {
  /** Active project id; every usage row is attributed to it. */
  projectId: string
  chapters: ChapterService
  jobs: JobRunner
  usage: UsageRepository
  resolveAi: () => Promise<{ provider: AiProvider; model: string; providerId: string }>
}

/**
 * Chapter generation as a persisted `generation` job: resolves the configured
 * AI provider, generates and saves a draft through `ChapterService`, and records
 * every provider call's usage with feature `generation`, attributed to the
 * active project. A canon chapter is
 * rejected before the job row is written; the service re-checks it when the
 * handler runs so a chapter committed while queued is also protected.
 */
export class ChapterJobService {
  private readonly projectId: string
  private readonly chapters: ChapterService
  private readonly jobs: JobRunner
  private readonly usage: UsageRepository
  private readonly resolveAi: ChapterJobServiceDeps['resolveAi']

  constructor(deps: ChapterJobServiceDeps) {
    this.projectId = deps.projectId
    this.chapters = deps.chapters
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

    const jobInput = instruction === undefined ? { chapterId } : { chapterId, instruction }

    return this.jobs.start(
      'generation',
      jobInput,
      async (ctx) => {
        ctx.progress(0.05)
        const resolved = await this.resolveAi()
        ctx.progress(0.15)

        const generated = await this.chapters.generateDraft({
          chapterId,
          ...(instruction === undefined ? {} : { instruction }),
          provider: resolved.provider,
          model: resolved.model,
          signal: ctx.signal,
          onUsage: (usage) => this.recordUsage(resolved, usage)
        })
        ctx.progress(0.95)

        if (generated.revision === null) {
          throw new AppError('INTERNAL', '章节草稿未保存')
        }
        return { chapterId, revisionId: generated.revision.id }
      },
      { targetType: 'chapter', targetId: chapterId }
    )
  }

  private recordUsage(
    resolved: { model: string; providerId: string },
    usage: AiGenerationUsage
  ): void {
    this.usage.record({
      projectId: this.projectId,
      feature: 'generation',
      providerId: resolved.providerId,
      model: resolved.model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      ...(usage.cachedTokens !== undefined ? { cachedTokens: usage.cachedTokens } : {})
    })
  }
}
