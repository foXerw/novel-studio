import {
  AppError,
  ChapterDraftSchema,
  type AiRoutingFeature,
  type ImpactItemView,
  type JobRecord
} from '@novel-studio/core'
import {
  REPAIR_PROMPT_VERSION_ID,
  REPAIR_SYSTEM,
  buildChapterPrompt
} from '../ai/prompts'
import { generateStructured } from '../ai/structured'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import type { UsageRepository } from '../ai/usage'
import type { JobRunner } from '../jobs/jobRunner'
import type { ChapterRepository } from '../repositories/chapterRepository'
import type { ImpactRepository } from '../repositories/impactRepository'
import type { ChapterAnalysisService } from './chapterAnalysisService'
import type { ChapterContextService } from './chapterContext'

/** Dependencies for `ImpactRepairJobService`. */
export interface ImpactRepairJobServiceDeps {
  /** Active project id; every usage row is attributed to it. */
  projectId: string
  impact: ImpactRepository
  chapters: ChapterRepository
  context: ChapterContextService
  analysis: ChapterAnalysisService
  jobs: JobRunner
  usage: UsageRepository
  resolveAi: (feature: AiRoutingFeature) => Promise<{ provider: AiProvider; model: string; providerId: string }>
}

/**
 * Builds the compact repair instruction embedded in the chapter context's
 * `instruction` section: the impact reason, suggested fix, and evidence quotes,
 * capped so the prompt stays bounded.
 */
function buildRepairInstruction(item: ImpactItemView): string {
  const lines = [`修复目标：${item.reason.trim()}`]
  const suggestedFix = item.suggestedFix.trim()
  if (suggestedFix !== '') {
    lines.push(`建议：${suggestedFix}`)
  }
  for (const evidence of item.evidence) {
    const quote = evidence.quote?.trim() ?? ''
    if (quote !== '') {
      lines.push(`证据：「${quote}」`)
    }
  }
  return lines.join('\n').slice(0, 2000)
}

/**
 * Generates an impact repair draft as a persisted `impact` job: resolves the AI
 * provider, builds the target chapter's context with the impact instruction,
 * generates a minimal revision, branches a normal draft revision from canon,
 * and analyzes it. The draft is never auto-committed and the impact item stays
 * pending. Usage is recorded under `impact` for the repair call and `extraction`
 * for analysis; an analysis failure keeps the saved draft and fails the job.
 */
export class ImpactRepairJobService {
  private readonly projectId: string
  private readonly impact: ImpactRepository
  private readonly chapters: ChapterRepository
  private readonly context: ChapterContextService
  private readonly analysis: ChapterAnalysisService
  private readonly jobs: JobRunner
  private readonly usage: UsageRepository
  private readonly resolveAi: ImpactRepairJobServiceDeps['resolveAi']

  constructor(deps: ImpactRepairJobServiceDeps) {
    this.projectId = deps.projectId
    this.impact = deps.impact
    this.chapters = deps.chapters
    this.context = deps.context
    this.analysis = deps.analysis
    this.jobs = deps.jobs
    this.usage = deps.usage
    this.resolveAi = deps.resolveAi
  }

  startRepair(impactItemId: string): JobRecord {
    const { targetChapterId } = this.loadRepairableTarget(impactItemId)

    return this.jobs.start(
      'impact',
      { impactItemId },
      async (ctx) => {
        ctx.progress(0.05)
        const resolved = await this.resolveAi('impact')
        ctx.progress(0.15)

        // Re-check inside the handler: the item may have been resolved and the
        // chapter revised or committed while the job sat in the queue.
        const { item, targetChapterId: chapterId } =
          this.loadRepairableTarget(impactItemId)
        const instruction = buildRepairInstruction(item)
        const preview = this.context.previewForRepair(chapterId, instruction)
        if (preview.totalEstimatedTokens > preview.budgetTokens) {
          throw new AppError('INVALID_INPUT', '必要上下文超过预算，请缩短章指令或精简必留设定后再试')
        }
        const draft = await generateStructured({
          provider: resolved.provider,
          model: resolved.model,
          schema: ChapterDraftSchema,
          system: REPAIR_SYSTEM,
          prompt: buildChapterPrompt(preview),
          label: '修复草稿',
          maxTokens: 8000,
          signal: ctx.signal,
          onUsage: (usage) => {
            this.recordUsage(resolved, usage, 'impact')
            ctx.progress(0.6)
          }
        })

        // The provider may resolve just after a cancellation: never persist a
        // draft the author already cancelled.
        if (ctx.signal.aborted === true) {
          throw new AppError('AI_CANCELLED', 'AI 请求已取消')
        }

        // The item may have been resolved or the target chapter revised while
        // the provider call was in flight; re-check before branching a draft.
        const latest = this.loadRepairableTarget(impactItemId)
        if (latest.targetChapterId !== chapterId) {
          throw new AppError('INVALID_INPUT', '只能为待处理的影响项生成修复草稿')
        }

        const view = this.chapters.beginRevision(chapterId, draft, {
          model: resolved.model,
          promptVersionId: REPAIR_PROMPT_VERSION_ID,
          source: 'ai',
          contextJson: JSON.stringify(preview)
        })
        const revisionId = view.revision?.id
        if (revisionId === undefined) {
          throw new AppError('INTERNAL', '修复草稿未保存')
        }
        ctx.progress(0.7)

        // Analysis is routed separately from the repair draft itself.
        const extractResolved = await this.resolveAi('extraction')
        // Analyze the draft so Canon commit can require a ready revision. An
        // analysis failure keeps the saved draft and fails the job.
        await this.analysis.analyze({
          chapterId,
          revisionId,
          provider: extractResolved.provider,
          model: extractResolved.model,
          signal: ctx.signal,
          onUsage: (usage) => {
            this.recordUsage(extractResolved, usage, 'extraction')
            ctx.progress(0.9)
          }
        })
        ctx.progress(0.95)

        return { chapterId, revisionId, impactItemId }
      },
      { targetType: 'chapter', targetId: targetChapterId }
    )
  }

  /**
   * Validates the pending chapter-targeted item and its target chapter in the
   * order the UI relies on: item existence, pending status, chapter target,
   * target chapter existence, and canon (vs. drafting) status.
   */
  private loadRepairableTarget(impactItemId: string): {
    item: ImpactItemView
    targetChapterId: string
  } {
    const item = this.impact.getImpactItem(impactItemId)
    if (item === null) {
      throw new AppError('NOT_FOUND', '影响项不存在')
    }
    if (item.status !== 'pending') {
      throw new AppError('INVALID_INPUT', '只能为待处理的影响项生成修复草稿')
    }
    if (item.targetType !== 'chapter' || item.targetChapterId === null) {
      throw new AppError('INVALID_INPUT', '只有章节影响项可以生成修复草稿')
    }
    const targetChapterId = item.targetChapterId

    let chapter
    try {
      chapter = this.chapters.get(targetChapterId)
    } catch (error) {
      if (error instanceof AppError && error.code === 'NOT_FOUND') {
        throw new AppError('NOT_FOUND', '目标章节不存在')
      }
      throw error
    }
    if (chapter.chapter.status === 'drafting') {
      throw new AppError('INVALID_INPUT', '目标章节已有草稿，请直接处理该草稿')
    }
    if (chapter.chapter.status !== 'canon') {
      throw new AppError('INVALID_INPUT', '目标章节不是已定稿状态')
    }
    return { item, targetChapterId }
  }

  private recordUsage(
    resolved: { provider: AiProvider; model: string; providerId: string },
    usage: AiGenerationUsage,
    feature: 'impact' | 'extraction'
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
