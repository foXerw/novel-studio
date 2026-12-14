import {
  AppError,
  type ConsistencyOverview,
  type ImpactPreview,
  type ImpactPreviewItem
} from '@novel-studio/core'
import type { ChapterRepository } from '../repositories/chapterRepository'
import type { ImpactRepository } from '../repositories/impactRepository'
import { analyzeChapterImpact, type FactSnapshot } from './impactAnalysis'

/** Dependencies for `ImpactService`. */
export interface ImpactServiceDeps {
  chapters: ChapterRepository
  impact: ImpactRepository
}

/** Foreshadow titles match across chapters exactly like the L0 rules. */
function normalizeForeshadowTitle(title: string): string {
  return title.trim().toLocaleLowerCase('zh-CN')
}

/**
 * M5 impact read/preview/resolution service. Preview is a pure projection over
 * the current ledger snapshot and a draft revision's applied candidates: it
 * never writes to the database, records change sets, or marks chapters stale.
 */
export class ImpactService {
  private readonly chapters: ChapterRepository
  private readonly impact: ImpactRepository

  constructor(deps: ImpactServiceDeps) {
    this.chapters = deps.chapters
    this.impact = deps.impact
  }

  /**
   * Projects the deterministic downstream impact of committing the current
   * draft revision. A first commit (no existing canon revision) cannot affect
   * downstream chapters and returns an empty preview without requiring
   * analysis. Any later revision needs ready analysis; applied candidates feed
   * the same engine as Canon commit, with synthetic fact ids kept in-memory.
   */
  previewImpact(chapterId: string, revisionId: string): ImpactPreview {
    const view = this.chapters.get(chapterId)
    const revision = view.revision
    if (revision === null || revision.id !== revisionId || revision.status !== 'draft') {
      throw new AppError('INVALID_INPUT', '只能预览当前版本的修订影响')
    }
    if (view.chapter.canonRevisionId === null) {
      return {
        chapterId,
        revisionId,
        summary: '首次定稿不会影响下游章节',
        items: []
      }
    }
    if (revision.analysisStatus !== 'ready') {
      throw new AppError('INVALID_INPUT', '请先完成本章分析')
    }

    const snapshot = this.impact.getImpactSnapshot()
    const oldFacts = snapshot.facts.filter(
      (fact) => fact.assertedInChapterId === chapterId
    )
    const applied = this.impact.listAppliedCandidatesForRevision(chapterId, revisionId)
    const newFacts: FactSnapshot[] = []
    const replantedTitles = new Set<string>()
    applied.forEach((candidate, index) => {
      if (candidate.kind === 'fact') {
        const data = candidate.data
        newFacts.push({
          id: `candidate:${index}`,
          subjectId: data.subjectId,
          predicate: data.predicate,
          objectId: data.objectId,
          value: data.value,
          validFromTick: data.validFromTick,
          validToTick: data.validToTick,
          timePrecision: data.timePrecision,
          truthStatus: data.truthStatus,
          narrativeMode: data.narrativeMode,
          assertedInChapterId: chapterId,
          sourceQuote: data.quote,
          sourceRevisionId: revisionId
        })
        return
      }
      if (candidate.kind === 'foreshadow' && candidate.data.action === 'plant') {
        replantedTitles.add(normalizeForeshadowTitle(candidate.data.title))
      }
    })

    const lostForeshadowPayoffs = this.impact.listLostForeshadowPayoffs(
      chapterId,
      replantedTitles
    )
    const result = analyzeChapterImpact({
      chapterId,
      chapterOrder: view.chapter.order,
      oldFacts,
      newFacts,
      dependencies: snapshot.dependencies,
      factsById: new Map(snapshot.facts.map((fact) => [fact.id, fact])),
      chaptersById: snapshot.chaptersById,
      entityNames: snapshot.entityNames,
      lostForeshadowPayoffs
    })

    const items: ImpactPreviewItem[] = result.items.map((item) => ({
      targetChapterId: item.targetChapterId,
      targetChapterTitle: item.targetChapterTitle,
      targetChapterOrder: item.targetChapterOrder,
      severity: item.severity,
      reason: item.reason,
      suggestedFix: item.suggestedFix,
      evidence: item.evidence.map((evidence) => ({
        evidenceType: evidence.evidenceType,
        evidenceId: evidence.evidenceId,
        quote: evidence.quote
      }))
    }))
    return { chapterId, revisionId, summary: result.summary, items }
  }

  /** Project-level consistency debt read model. */
  getOverview(): ConsistencyOverview {
    return this.impact.getOverview()
  }

  /**
   * Resolves a pending impact item as dismissed or an author exception, then
   * returns the refreshed overview. The reason is trimmed and required; only
   * pending items may be resolved.
   */
  resolveImpact(
    itemId: string,
    action: 'dismiss' | 'exception',
    reason: string
  ): ConsistencyOverview {
    const trimmedReason = reason.trim()
    if (trimmedReason === '') {
      throw new AppError('INVALID_INPUT', '处理理由不能为空')
    }
    const item = this.impact.getImpactItem(itemId)
    if (item === null) {
      throw new AppError('NOT_FOUND', '影响项不存在')
    }
    if (item.status !== 'pending') {
      throw new AppError('INVALID_INPUT', '只能处理待处理的影响项')
    }
    this.impact.resolveImpactItem(itemId, action, trimmedReason)
    return this.impact.getOverview()
  }
}
