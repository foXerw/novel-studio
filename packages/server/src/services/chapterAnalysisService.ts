import { AppError, type ChapterAnalysisView } from '@novel-studio/core'
import { EXTRACTION_PROMPT_VERSION_ID } from '../ai/prompts'
import type { AiGenerationUsage, AiProvider } from '../ai/types'
import type { BlueprintRepository } from '../repositories/blueprintRepository'
import type { ChapterRepository } from '../repositories/chapterRepository'
import type { ConsistencyRepository } from '../repositories/consistencyRepository'
import type { ExtractionService } from './extractionService'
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
 * prior state slice is always built at the chapter order with `storyTick=null`
 * because a draft's story time is only committed with Canon.
 */
export class ChapterAnalysisService {
  private readonly chapters: ChapterRepository
  private readonly consistency: ConsistencyRepository
  private readonly extraction: ExtractionService
  private readonly blueprints: BlueprintRepository

  constructor(deps: ChapterAnalysisServiceDeps) {
    this.chapters = deps.chapters
    this.consistency = deps.consistency
    this.extraction = deps.extraction
    this.blueprints = deps.blueprints
  }

  async analyze(input: ChapterAnalysisInput): Promise<ChapterAnalysisView> {
    const { chapterId, revisionId } = input
    // Setting `running` first both validates the revision belongs to the
    // chapter and reserves the status before any persistence happens.
    this.consistency.setAnalysisStatus(chapterId, revisionId, 'running')

    let runId: string | null = null
    try {
      const view = this.chapters.get(chapterId)
      const revision = view.revision
      if (revision === null || revision.id !== revisionId) {
        throw new AppError('NOT_FOUND', '版本不存在')
      }
      // Extraction resolves entity ids and anchors from the approved blueprint.
      if (this.blueprints.get() === null) {
        throw new AppError('BLUEPRINT_NOT_READY', '尚未生成故事蓝图')
      }

      const prior = this.consistency.stateSlice(view.chapter.order, null)
      // Start the run before the provider call so any failure is attributable.
      runId = this.consistency.startExtractionRun({
        chapterId,
        revisionId,
        model: input.model,
        promptVersionId: EXTRACTION_PROMPT_VERSION_ID
      })

      const extracted = await this.extraction.extract({
        chapter: view,
        content: revision.content,
        provider: input.provider,
        model: input.model,
        signal: input.signal,
        onUsage: input.onUsage
      })

      this.consistency.saveCandidates(runId, chapterId, revisionId, extracted.candidates)

      const issues = runL0({
        chapterId,
        chapterOrder: view.chapter.order,
        chapterTime: extracted.extraction.chapterTime,
        prior,
        candidates: extracted.candidates
      })
      this.consistency.saveL0Run(chapterId, revisionId, issues)

      // `total` is pre-validation; saved candidates are exactly `total - dropped`.
      const candidateCount = extracted.stats.total - extracted.stats.dropped
      this.consistency.completeExtractionRun(runId, {
        chapterTime: extracted.extraction.chapterTime,
        total: extracted.stats.total,
        pending: candidateCount,
        accepted: 0,
        rejected: 0
      })
      this.consistency.setAnalysisStatus(chapterId, revisionId, 'ready')

      const analysis = this.consistency.getAnalysis(chapterId)
      if (analysis === null) {
        throw new AppError('INTERNAL', '分析结果未保存')
      }
      return analysis
    } catch (error) {
      const message = errorMessage(error)
      try {
        if (runId !== null) {
          this.consistency.failExtractionRun(runId, message)
        }
        this.consistency.setAnalysisStatus(chapterId, revisionId, 'error', message)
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
