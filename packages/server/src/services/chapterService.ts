import {
  AppError,
  ChapterDraftSchema,
  type CandidateView,
  type ChapterCommitInput,
  type ChapterContextPreview,
  type ChapterListItem,
  type ChapterRevisionView,
  type ChapterUpdateSummaryInput,
  type ChapterUpdateDraftInput,
  type ChapterView
} from '@novel-studio/core'
import { CHAPTER_PROMPT_VERSION_ID, CHAPTER_SYSTEM, buildChapterPrompt } from '../ai/prompts'
import { generateStructured } from '../ai/structured'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import type { ChapterRepository, ConsistencyRepository } from '../repositories'
import type { ChapterContextService } from './chapterContext'

/** Repository and context dependencies for `ChapterService`. */
export interface ChapterServiceDeps {
  chapters: ChapterRepository
  consistency: ConsistencyRepository
  context: ChapterContextService
}

/** Input for one AI chapter-draft generation. */
export interface ChapterGenerateDraftInput {
  chapterId: string
  instruction?: string
  provider: AiProvider
  model: string
  signal?: AbortSignal
  /**
   * Called with token usage for every provider call that reports usage:
   * successful calls and provider-raised validation failures. Calls that fail
   * without usage (transport/auth/cancel) are not reported. Callback errors are
   * ignored.
   */
  onUsage?: (usage: AiGenerationUsage) => void
}

/**
 * Chapter orchestration over the Task 3 repository and Task 6 context
 * assembler: lists the materialized chapter tree, exposes context previews,
 * generates drafts from the budgeted context through the shared
 * structured-generation runner, and persists them as draft revisions.
 *
 * A generated draft records its model, `chapter.generate.v1` prompt version,
 * `ai` source, and the exact context preview the prompt was built from.
 * Already-canon chapters cannot be regenerated. If the signal
 * aborts after the provider returns but before persistence, nothing is written
 * and `AI_CANCELLED` is thrown.
 */
export class ChapterService {
  private readonly chapters: ChapterRepository
  private readonly consistency: ConsistencyRepository
  private readonly context: ChapterContextService

  constructor(deps: ChapterServiceDeps) {
    this.chapters = deps.chapters
    this.consistency = deps.consistency
    this.context = deps.context
  }

  /** Materializes approved plan items, then returns the chapter tree. */
  list(): ChapterListItem[] {
    this.chapters.materializeFromPlan()
    return this.chapters.list()
  }

  append(title: string, summary: string): ChapterListItem[] {
    this.chapters.materializeFromPlan()
    this.chapters.appendChapter(title, summary)
    return this.chapters.list()
  }

  get(chapterId: string): ChapterView {
    return this.chapters.get(chapterId)
  }

  /** Starts a revision branch from a canon chapter as a new draft. */
  startRevision(chapterId: string): ChapterView {
    return this.chapters.startRevision(chapterId)
  }

  /** Lists every revision of a chapter, newest first. */
  listRevisions(chapterId: string): ChapterRevisionView[] {
    return this.chapters.listRevisions(chapterId)
  }

  /**
   * Stages a new draft revision copying a historical canon revision. Canon and
   * ledger stay untouched until the draft is analyzed and committed normally.
   */
  rollbackToRevision(chapterId: string, targetRevisionId: string): ChapterView {
    return this.chapters.rollbackToRevision(chapterId, targetRevisionId)
  }

  previewContext(chapterId: string, instruction?: string): ChapterContextPreview {
    return this.context.preview(chapterId, instruction)
  }

  async generateDraft(input: ChapterGenerateDraftInput): Promise<ChapterView> {
    const view = this.chapters.get(input.chapterId)
    if (view.chapter.status === 'canon') {
      throw new AppError('INVALID_INPUT', '已定稿章节不能重新生成')
    }

    const preview = this.context.preview(input.chapterId, input.instruction)
    if (preview.totalEstimatedTokens > preview.budgetTokens) {
      throw new AppError('INVALID_INPUT', '必要上下文超过预算，请缩短章指令或精简必留设定后再试')
    }
    const draft = await generateStructured({
      provider: input.provider,
      model: input.model,
      schema: ChapterDraftSchema,
      system: CHAPTER_SYSTEM,
      prompt: buildChapterPrompt(preview),
      label: '章节草稿',
      maxTokens: 8000,
      signal: input.signal,
      onUsage: input.onUsage
    })

    // The provider may resolve just after a cancellation: never persist a
    // draft the author already cancelled.
    if (input.signal?.aborted === true) {
      throw new AppError('AI_CANCELLED', 'AI 请求已取消')
    }

    const current = this.chapters.get(input.chapterId)
    if (current.chapter.status === 'canon') {
      throw new AppError('INVALID_INPUT', '已定稿章节不能重新生成')
    }
    if (current.revision?.id !== view.revision?.id || current.revision?.content !== view.revision?.content) {
      throw new AppError('INVALID_INPUT', '生成期间正文已变化，保留当前草稿')
    }

    return this.chapters.createDraft(input.chapterId, draft, {
      model: input.model,
      promptVersionId: CHAPTER_PROMPT_VERSION_ID,
      source: 'ai',
      // Persist the exact budgeted context the prompt was built from so the
      // inspector can explain what the model actually saw.
      contextJson: JSON.stringify(preview)
    })
  }

  updateSummary(input: ChapterUpdateSummaryInput): ChapterView {
    return this.chapters.updateSummary(input)
  }

  updateDraft(input: ChapterUpdateDraftInput): ChapterView {
    return this.chapters.updateDraft(input.chapterId, input.revisionId, input.content)
  }

  /** Current-revision extraction candidates, newest first. */
  listCandidates(chapterId: string, revisionId?: string): CandidateView[] {
    return this.consistency.listCandidates(chapterId, revisionId)
  }

  /** Accepts a current-draft candidate for application at Canon commit. */
  acceptCandidate(candidateId: string): CandidateView {
    return this.consistency.acceptCandidate(candidateId)
  }

  /** Rejects a current-draft candidate so commit never applies it. */
  rejectCandidate(candidateId: string): CandidateView {
    return this.consistency.rejectCandidate(candidateId)
  }

  commit(input: ChapterCommitInput): ChapterView {
    return this.chapters.commit(input.chapterId, input.revisionId)
  }
}
