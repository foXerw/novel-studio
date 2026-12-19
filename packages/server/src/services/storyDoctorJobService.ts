import { AppError, type AiRoutingFeature, type JobRecord } from '@novel-studio/core'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import type { UsageRepository } from '../ai/usage'
import type { JobRunner } from '../jobs/jobRunner'
import type { StoryDoctorService } from './storyDoctorService'

/** Dependencies for `StoryDoctorJobService`. */
export interface StoryDoctorJobServiceDeps {
  /** Active project id; every usage row is attributed to it. */
  projectId: string
  doctorService: StoryDoctorService
  jobs: JobRunner
  usage: UsageRepository
  resolveAi: (feature: AiRoutingFeature) => Promise<{ provider: AiProvider; model: string; providerId: string }>
}

/** Request for starting a Story Doctor proposal job. */
export interface StartStoryDoctorProposalInput {
  message: string
}

const EMPTY_MESSAGE = '请描述要修正的内容'
const MESSAGE_TOO_LONG = '描述不能超过 2000 字'
const MAX_MESSAGE_LENGTH = 2000

/** Trims and validates the author's correction description before queuing. */
function normalizeMessage(raw: string): string {
  const message = raw.trim()
  if (message === '') {
    throw new AppError('INVALID_INPUT', EMPTY_MESSAGE)
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    throw new AppError('INVALID_INPUT', MESSAGE_TOO_LONG)
  }
  return message
}

/**
 * Story Doctor proposals as persisted `story_doctor` jobs. The message and
 * canon preconditions are validated before the job row is written so invalid
 * requests never queue. The output carries the created run id, and every
 * provider call is recorded in the usage ledger under the project.
 */
export class StoryDoctorJobService {
  private readonly projectId: string
  private readonly doctorService: StoryDoctorService
  private readonly jobs: JobRunner
  private readonly usage: UsageRepository
  private readonly resolveAi: StoryDoctorJobServiceDeps['resolveAi']

  constructor(deps: StoryDoctorJobServiceDeps) {
    this.projectId = deps.projectId
    this.doctorService = deps.doctorService
    this.jobs = deps.jobs
    this.usage = deps.usage
    this.resolveAi = deps.resolveAi
  }

  /** Validates and queues one Story Doctor proposal run. */
  startProposal(input: StartStoryDoctorProposalInput): JobRecord {
    const message = normalizeMessage(input.message)
    this.doctorService.assertProposable()

    return this.jobs.start(
      'story_doctor',
      { message },
      async (ctx) => {
        ctx.progress(0.05)
        const resolved = await this.resolveAi('story_doctor')
        ctx.progress(0.15)

        const view = await this.doctorService.propose({
          message,
          provider: resolved.provider,
          model: resolved.model,
          signal: ctx.signal,
          onUsage: (usage) => {
            this.recordUsage(resolved, usage, 'story_doctor')
            // The provider call has returned; persistence follows.
            ctx.progress(0.85)
          }
        })
        ctx.progress(0.95)

        return { runId: view.id }
      },
      { targetType: 'project', targetId: this.projectId }
    )
  }

  private recordUsage(
    resolved: { provider: AiProvider; model: string; providerId: string },
    usage: AiGenerationUsage,
    feature: 'story_doctor'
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
