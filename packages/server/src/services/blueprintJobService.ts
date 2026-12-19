import {
  AppError,
  type AiRoutingFeature,
  type BlueprintDirection,
  type BlueprintIntake,
  type JobRecord
} from '@novel-studio/core'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import { UsageRepository } from '../ai/usage'
import { JobRunner } from '../jobs/jobRunner'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { BlueprintService } from './blueprintService'

export interface BlueprintJobServiceDeps {
  repo: BlueprintRepository
  jobs: JobRunner
  usage: UsageRepository
  resolveAi: (feature: AiRoutingFeature) => Promise<{ provider: AiProvider; model: string; providerId: string }>
}

export interface StartBlueprintIntakeInput {
  seed: string
  projectId?: string
}

export interface StartBlueprintGenerateInput {
  intake: BlueprintIntake
  direction: BlueprintDirection
  projectId?: string
}

/**
 * Blueprint AI work as persisted jobs: seed -> intake, and intake + direction
 * -> saved blueprint draft. Every provider call's usage (including validation
 * retries) is written to the library `usage_ledger` with feature `blueprint`.
 */
export class BlueprintJobService {
  private readonly repo: BlueprintRepository
  private readonly jobs: JobRunner
  private readonly usage: UsageRepository
  private readonly resolveAi: BlueprintJobServiceDeps['resolveAi']
  private readonly blueprint = new BlueprintService()

  constructor(deps: BlueprintJobServiceDeps) {
    this.repo = deps.repo
    this.jobs = deps.jobs
    this.usage = deps.usage
    this.resolveAi = deps.resolveAi
  }

  startIntake(input: StartBlueprintIntakeInput): JobRecord {
    const { seed, projectId } = input
    const jobInput = projectId === undefined ? { seed } : { seed, projectId }

    // Persist the seed before the job starts so the author's original words
    // survive a failed, cancelled, or interrupted intake.
    this.repo.saveSeed(seed)

    return this.jobs.start(
      'blueprint',
      jobInput,
      async (ctx) => {
        ctx.progress(0.05)
        const resolved = await this.resolveAi('blueprint')
        ctx.progress(0.2)

        const intake = await this.blueprint.intake({
          seed,
          provider: resolved.provider,
          model: resolved.model,
          signal: ctx.signal,
          onUsage: (usage) => this.recordUsage(projectId, resolved, usage)
        })
        ctx.progress(0.95)
        return intake
      },
      { targetType: 'intake', targetId: projectId ?? null }
    )
  }

  startGenerate(input: StartBlueprintGenerateInput): JobRecord {
    const { intake, direction, projectId } = input
    const jobInput =
      projectId === undefined ? { intake, direction } : { intake, direction, projectId }

    return this.jobs.start(
      'blueprint',
      jobInput,
      async (ctx) => {
        ctx.progress(0.05)
        const resolved = await this.resolveAi('blueprint')
        ctx.progress(0.2)

        const draft = await this.blueprint.generate({
          seed: this.repo.seed(),
          intake,
          direction,
          provider: resolved.provider,
          model: resolved.model,
          signal: ctx.signal,
          onUsage: (usage) => this.recordUsage(projectId, resolved, usage)
        })
        ctx.progress(0.75)

        // A cancel that lands after the AI call must not leave a blueprint.
        if (ctx.signal.aborted) {
          throw new AppError('AI_CANCELLED', 'AI 请求已取消')
        }

        const view = this.repo.saveDraft(draft)
        ctx.progress(0.98)
        return view
      },
      { targetType: 'generate', targetId: projectId ?? null }
    )
  }

  private recordUsage(
    projectId: string | undefined,
    resolved: { provider: AiProvider; model: string; providerId: string },
    usage: AiGenerationUsage
  ): void {
    if (resolved.provider.recordsUsage) return
    this.usage.record({
      projectId: projectId ?? null,
      feature: 'blueprint',
      providerId: resolved.providerId,
      model: resolved.model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      ...(usage.cachedTokens !== undefined ? { cachedTokens: usage.cachedTokens } : {})
    })
  }
}
