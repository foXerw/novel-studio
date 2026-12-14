import type { ChapterFactsView, FactCorrectionRequest } from '@novel-studio/core'
import type { ChapterRepository } from '../repositories/chapterRepository'
import type { FactOverrideRepository } from '../repositories/factOverrideRepository'

/** Dependencies for the chapter facts panel and immediate correction service. */
export interface ChapterFactsServiceDeps {
  chapters: ChapterRepository
  overrides: FactOverrideRepository
}

/**
 * Thin chapter-facts facade: `FactOverrideRepository` owns chapter/canon
 * validation inside both reads and the correction transaction, so the service
 * simply delegates and returns the refreshed facts view.
 */
export class ChapterFactsService {
  private readonly overrides: FactOverrideRepository

  constructor(deps: ChapterFactsServiceDeps) {
    this.overrides = deps.overrides
  }

  /** Active facts, overrides, and entity options for one chapter. */
  getFacts(chapterId: string): ChapterFactsView {
    return this.overrides.getChapterFacts(chapterId)
  }

  /** Applies one immediate correction and returns the updated facts view. */
  correct(input: FactCorrectionRequest): ChapterFactsView {
    this.overrides.applyCorrection(input)
    return this.getFacts(input.chapterId)
  }
}
