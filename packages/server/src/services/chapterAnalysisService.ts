import { AppError, type ChapterAnalysisView } from '@novel-studio/core'
import { EXTRACTION_PROMPT_VERSION_ID, SUMMARY_EXTRACTION_VERSION_ID } from '../ai/prompts'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import type { BlueprintRepository } from '../repositories/blueprintRepository'
import type { ChapterRepository } from '../repositories/chapterRepository'
import type { ConsistencyRepository } from '../repositories/consistencyRepository'
import type { FactOverrideRepository } from '../repositories/factOverrideRepository'
import type { ExtractionService } from './extractionService'
import { applyFactOverridesToCandidates } from './factOverrides'
import { runL0 } from './l0'

/** One AI analysis attempt against a chapter revision. */
export interface ChapterAnalysisInput {
  chapterId: string
  revisionId: string
  provider: AiProvider
  model: string
  signal?: AbortSignal
  /**
   * Called with usage for every provider call the extraction reports: a
   * successful call or a provider-raised validation failure.
   */
  onUsage?: (usage: AiGenerationUsage) => void
}

/** Dependencies for `ChapterAnalysisService`. */
export interface ChapterAnalysisServiceDeps {
  chapters: ChapterRepository
  consistency: ConsistencyRepository
  extraction: ExtractionService
  blueprints: BlueprintRepository
  factOverrides: FactOverrideRepository
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Orchestrates one chapter revision's analysis: deterministic extraction
 * through the AI provider, candidate persistence, and the pure L0 rule pass.
 *
 * Extraction never writes the Canon ledger. The revision's analysis status
 * moves `running` → `ready`, or `running` → `error` with the extraction run
 * failed and the message stored. Candidates/L0 rows are replaced per revision
 * by the Task 2 repository, so re-analysis supersedes prior pending work. The
 * prior state slice is always built strictly before the chapter (`order - 1`)
 * with `storyTick=null` because a draft's story time is only committed with
 * Canon; a revision therefore never sees its own previous canon rows.
 */
export class ChapterAnalysisService {
  private readonly chapters: ChapterRepository
  private readonly consistency: ConsistencyRepository
  private readonly extraction: ExtractionService
  private readonly blueprints: BlueprintRepository
  private readonly factOverrides: FactOverrideRepository

  constructor(deps: ChapterAnalysisServiceDeps) {
    this.chapters = deps.chapters
    this.consistency = deps.consistency
    this.extraction = deps.extraction
    this.blueprints = deps.blueprints
    this.factOverrides = deps.factOverrides
  }

  async analyze(input: ChapterAnalysisInput): Promise<ChapterAnalysisView> {
    const { chapterId, revisionId } = input
    // Load before reserving `running`: a canon chapter or a revision that is no
    // longer current must not mutate any analysis state.
    const view = this.chapters.get(chapterId)
    if (view.chapter.status === 'canon') {
      throw new AppError('INVALID_INPUT', '已定稿章节不能重新分析')
    }
    const revision = view.revision
    if (revision === null || revision.id !== revisionId) {
      throw new AppError('NOT_FOUND', '版本不存在')
    }
    // `expectedContent` pins the exact text extraction quoted; a concurrent
    // autosave changes `content_text` and makes `completeAnalysis` reject.
    const expectedContent = revision.content
    const refreshSummary = !view.summary?.trim() || revision.analysisStatus === 'stale'
    this.consistency.setAnalysisStatus(chapterId, revisionId, 'running')

    let runId: string | null = null
    try {
      // Extraction resolves entity ids and anchors from the approved blueprint.
      if (this.blueprints.get() === null) {
        throw new AppError('BLUEPRINT_NOT_READY', '尚未生成故事蓝图')
      }

      const prior = this.consistency.stateSlice(view.chapter.order - 1, null)
      // Start the run before the provider call so any failure is attributable.
      runId = this.consistency.startExtractionRun({
        chapterId,
        revisionId,
        model: input.model,
        promptVersionId: refreshSummary ? SUMMARY_EXTRACTION_VERSION_ID : EXTRACTION_PROMPT_VERSION_ID
      })

      // Anchor this chapter's ticks to the previous canon chapter's committed
      // story time; without a baseline the model may start anywhere.
      const priorStoryTime = this.chapters.getPreviousCanonStoryTime(view.chapter.order)
      const extracted = await this.extraction.extract({
        chapter: view,
        refreshSummary,
        content: expectedContent,
        provider: input.provider,
        model: input.model,
        priorStoryTime,
        signal: input.signal,
        onUsage: input.onUsage
      })

      // Author overrides apply to the extraction batch before L0 and any
      // persistence, so suppressed facts never reach review or the working set
      // and replaced/asserted facts become authoritative.
      const candidates = applyFactOverridesToCandidates(
        extracted.candidates,
        this.factOverrides.listActiveForChapter(chapterId),
        new Set(extracted.candidates.filter((candidate) =>
          extracted.indexed.has(candidate) ||
          (candidate.kind === 'fact' && candidate.data.predicate === 'owns')))
      )

      const issues = runL0({
        chapterId,
        chapterOrder: view.chapter.order,
        chapterTime: extracted.extraction.chapterTime,
        prior,
        candidates
      })

      // One transaction: CAS, candidates, L0, run completion, and `ready`.
      this.consistency.completeAnalysis({
        runId,
        chapterId,
        revisionId,
        expectedContent,
        ...(extracted.summary ? { summary: extracted.summary, summaryModel: input.model } : {}),
        // Author overrides carry a decision. Only model claims need approval.
        indexed: extracted.indexed,
        authorHoldings: new Set(candidates.filter((candidate) =>
          candidate.kind === 'fact' && candidate.data.predicate === 'owns' &&
          !extracted.candidates.includes(candidate))),
        candidates,
        issues,
        stats: {
          quality: extracted.quality,
          chapterTime: extracted.extraction.chapterTime,
          total: candidates.length,
          pending: candidates.length,
          accepted: 0,
          rejected: 0
        }
      })

      const analysis = this.consistency.getAnalysis(chapterId)
      if (analysis === null) {
        throw new AppError('INTERNAL', '分析结果未保存')
      }
      return analysis
    } catch (error) {
      const message = errorMessage(error)
      try {
        // Only a still-running revision becomes `error`; a concurrent autosave
        // leaves `stale` and its cleared error untouched.
        this.consistency.failAnalysis({ runId, chapterId, revisionId, error: message })
      } catch {
        // Preserve the original typed failure if error bookkeeping also fails.
      }
      throw error
    }
  }

  /** Analysis panel state for the chapter's current revision. */
  getAnalysis(chapterId: string): ChapterAnalysisView | null {
    return this.consistency.getAnalysis(chapterId)
  }
}
