import {
  AppError,
  FactCorrectionRequestSchema,
  StoryDoctorAiResultSchema,
  type FactCorrectionRequest,
  type ImpactPreviewItem,
  type StoryDoctorAiCorrection,
  type StoryDoctorBatchInput,
  type StoryDoctorProposalView,
  type StoryDoctorRunDetailView,
  type StoryDoctorRunSummaryView
} from '@novel-studio/core'
import {
  STORY_DOCTOR_PROMPT_VERSION_ID,
  STORY_DOCTOR_SYSTEM,
  buildStoryDoctorPrompt
} from '../ai/prompts'
import { generateStructured } from '../ai/structured'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import type { ChapterRepository } from '../repositories/chapterRepository'
import type { FactOverrideRepository } from '../repositories/factOverrideRepository'
import type { StoryDoctorRepository } from '../repositories/storyDoctorRepository'
import { buildStoryDoctorContext } from './storyDoctorContext'

/** Dependencies for `StoryDoctorService`. */
export interface StoryDoctorServiceDeps {
  /** Active project id; accepted for runtime wiring parity. */
  projectId: string
  /** Chapter repository; accepted for runtime wiring parity (the doctor never edits chapters). */
  chapters: ChapterRepository
  doctor: StoryDoctorRepository
  facts: FactOverrideRepository
}

/** Request for generating one Story Doctor proposal run. */
export interface StoryDoctorProposeInput {
  message: string
  provider: AiProvider
  model: string
  signal?: AbortSignal
  /**
   * Called with usage for every provider call that reports it, including the
   * repair retry, so the job can ledger every consumed call.
   */
  onUsage?: (usage: AiGenerationUsage) => void
}

const EMPTY_MESSAGE = '请描述要修正的内容'
const MESSAGE_TOO_LONG = '描述不能超过 2000 字'
const MAX_MESSAGE_LENGTH = 2000
const NO_CANON_MESSAGE = '尚无已定稿章节，无法使用故事医生'
const NO_CORRECTIONS_MESSAGE =
  '未能从当前账本中定位到需要修正的事实，请补充实体或章节信息后重试'
const INVALID_PROPOSAL_MESSAGE = '故事医生返回的修正提案无效，请重试'
const CANCELLED_MESSAGE = 'AI 请求已取消'
const RUN_NOT_FOUND_MESSAGE = '提案不存在'

/** Trims and validates the author's correction description. */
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

/** Builds a validation request from one schema-validated model correction. */
function requestFromAiCorrection(correction: StoryDoctorAiCorrection): FactCorrectionRequest {
  return {
    chapterId: correction.chapterId,
    action: correction.action,
    ...(correction.factId !== undefined ? { factId: correction.factId } : {}),
    ...(correction.patch !== undefined ? { patch: correction.patch } : {}),
    ...(correction.assertion !== undefined ? { assertion: correction.assertion } : {}),
    reason: correction.reason
  }
}

/** Rebuilds a correction request from one persisted proposal view. */
function requestFromProposal(proposal: StoryDoctorProposalView): FactCorrectionRequest {
  const request: FactCorrectionRequest = {
    chapterId: proposal.chapterId,
    action: proposal.action,
    reason: proposal.reason
  }
  if (proposal.targetFactId !== null) {
    request.factId = proposal.targetFactId
  }
  if (proposal.patch !== null) {
    request.patch = proposal.patch
  }
  if (proposal.assertion !== null) {
    request.assertion = proposal.assertion
  }
  return request
}

/**
 * Story Doctor proposal orchestration: validates author input and canon
 * preconditions, builds the budgeted ledger context, runs one structured model
 * call (plus at most one repair retry), validates every proposed correction
 * against the shared fact-correction rules without writing, rejects batches
 * that target the same fact more than once with suppress/replace, and persists
 * an atomic proposal run. Reads compute impact previews on demand; apply,
 * reject, and undo delegate to the repository lifecycle.
 */
export class StoryDoctorService {
  private readonly doctor: StoryDoctorRepository
  private readonly facts: FactOverrideRepository

  constructor(deps: StoryDoctorServiceDeps) {
    this.doctor = deps.doctor
    this.facts = deps.facts
  }

  /** Requires at least one canon chapter before a proposal may be requested. */
  assertProposable(): void {
    if (this.doctor.loadSnapshot().chapters.length === 0) {
      throw new AppError('INVALID_INPUT', NO_CANON_MESSAGE)
    }
  }

  /** Generates one Story Doctor proposal run and returns its detail view. */
  async propose(input: StoryDoctorProposeInput): Promise<StoryDoctorRunDetailView> {
    const message = normalizeMessage(input.message)
    this.assertProposable()

    const snapshot = this.doctor.loadSnapshot()
    const context = buildStoryDoctorContext({
      message,
      entities: snapshot.entities,
      chapters: snapshot.chapters,
      facts: snapshot.facts
    })

    let inputTokens = 0
    let outputTokens = 0
    const result = await generateStructured({
      provider: input.provider,
      model: input.model,
      schema: StoryDoctorAiResultSchema,
      system: STORY_DOCTOR_SYSTEM,
      prompt: buildStoryDoctorPrompt({ context }),
      label: '故事医生',
      maxTokens: 3000,
      signal: input.signal,
      onUsage: (usage) => {
        inputTokens += usage.inputTokens
        outputTokens += usage.outputTokens
        input.onUsage?.(usage)
      }
    })

    // The provider may resolve just after a cancellation: never persist a
    // proposal run the author already cancelled.
    if (input.signal?.aborted === true) {
      throw new AppError('AI_CANCELLED', CANCELLED_MESSAGE)
    }

    if (result.corrections.length === 0) {
      throw new AppError('AI_INVALID_OUTPUT', NO_CORRECTIONS_MESSAGE)
    }

    const requests: FactCorrectionRequest[] = []
    for (const correction of result.corrections) {
      const parsed = FactCorrectionRequestSchema.safeParse(
        requestFromAiCorrection(correction)
      )
      if (!parsed.success) {
        throw new AppError('AI_INVALID_OUTPUT', INVALID_PROPOSAL_MESSAGE)
      }
      requests.push(parsed.data)
    }

    // A batch cannot target the same fact with suppress/replace more than once:
    // sequential apply would fail after the first correction.
    const targetedFactIds = new Set<string>()
    for (const request of requests) {
      if (request.action === 'assert' || request.factId === undefined) {
        continue
      }
      if (targetedFactIds.has(request.factId)) {
        throw new AppError('AI_INVALID_OUTPUT', INVALID_PROPOSAL_MESSAGE)
      }
      targetedFactIds.add(request.factId)
    }

    // Validate the batch sequentially against a rolled-back simulation so
    // preview validation matches the sequential apply path.
    try {
      this.facts.previewCorrections(requests)
    } catch {
      throw new AppError('AI_INVALID_OUTPUT', INVALID_PROPOSAL_MESSAGE)
    }

    const runId = this.doctor.createRun({
      message,
      interpretation: result.interpretation.trim(),
      model: input.model,
      promptVersionId: STORY_DOCTOR_PROMPT_VERSION_ID,
      inputTokens,
      outputTokens,
      proposals: result.corrections.map((correction) => ({
        chapterId: correction.chapterId,
        action: correction.action,
        factId: correction.factId ?? null,
        patch: correction.patch ?? null,
        assertion: correction.assertion ?? null,
        reason: correction.reason,
        explanation: correction.explanation,
        confidence: correction.confidence
      }))
    })
    return this.getRun(runId)
  }

  /** Lists run summaries newest first. */
  listRuns(): StoryDoctorRunSummaryView[] {
    return this.doctor.listRuns()
  }

  /**
   * Loads one run detail. Proposed runs carry live impact preview items from
   * one sequential, rolled-back batch simulation in proposal order, matching
   * `applyRun`'s ledger mutations and dependency rebuilds. If the sequential
   * preview fails (ledger drift, legacy conflicting rows, or invalid stored
   * payloads), the view returns no impacts rather than a misleading partial
   * preview. Non-proposed runs have no pending impacts.
   */
  getRun(runId: string): StoryDoctorRunDetailView {
    const run = this.doctor.getRun(runId)
    if (run === null) {
      throw new AppError('NOT_FOUND', RUN_NOT_FOUND_MESSAGE)
    }
    if (run.status !== 'proposed') {
      return run
    }

    let impacts: ImpactPreviewItem[] = []
    try {
      const previews = this.facts.previewCorrections(
        run.proposals.map((proposal) => requestFromProposal(proposal))
      )
      impacts = previews.flatMap((preview) => preview.items)
    } catch {
      impacts = []
    }
    return { ...run, impacts }
  }

  /** Applies every proposal of a proposed run and returns the refreshed detail. */
  applyRun(runId: string): StoryDoctorRunDetailView {
    this.doctor.applyRun(runId)
    return this.getRun(runId)
  }

  /** Rejects a proposed run and returns the refreshed detail. */
  rejectRun(runId: string): StoryDoctorRunDetailView {
    this.doctor.rejectRun(runId)
    return this.getRun(runId)
  }

  /** Undoes an applied run and returns the refreshed detail. */
  undoRun(runId: string): StoryDoctorRunDetailView {
    this.doctor.undoRun(runId)
    return this.getRun(runId)
  }

  /**
   * Batch-applies or batch-rejects pending runs atomically. Run ids are
   * deduplicated in order and every id is pre-validated (exists, still
   * proposed) before any write; the repository transaction then applies or
   * rejects them all-or-nothing. Returns the refreshed run summaries.
   */
  batch(input: StoryDoctorBatchInput): StoryDoctorRunSummaryView[] {
    const uniqueIds: string[] = []
    const seen = new Set<string>()
    for (const runId of input.runIds) {
      if (!seen.has(runId)) {
        seen.add(runId)
        uniqueIds.push(runId)
      }
    }
    if (uniqueIds.length === 0) {
      throw new AppError('INVALID_INPUT', '请选择要处理的提案')
    }

    for (const runId of uniqueIds) {
      const run = this.doctor.getRun(runId)
      if (run === null) {
        throw new AppError('NOT_FOUND', RUN_NOT_FOUND_MESSAGE)
      }
      if (run.status !== 'proposed') {
        throw new AppError('INVALID_INPUT', '只能处理待处理的提案')
      }
    }

    if (input.action === 'apply') {
      this.doctor.applyRuns(uniqueIds)
    } else {
      this.doctor.rejectRuns(uniqueIds)
    }
    return this.doctor.listRuns()
  }
}
