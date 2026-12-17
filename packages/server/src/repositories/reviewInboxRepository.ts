import {
  AppError,
  newId,
  nowIso,
  type ChapterConsistencyStatus,
  type ChapterStatus,
  type LongReviewIssuePayload,
  type ProjectReviewIssueView,
  type ProjectReviewRunView,
  type ReviewInboxView,
  type ReviewInboxVolumeView,
  type ReviewIssueLayer,
  type ReviewIssueSeverity,
  type ReviewIssueStatus,
  type StoryContract
} from '@novel-studio/core'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  chapters,
  consistencyExceptions,
  foreshadows,
  planItems,
  project,
  reviewIssues,
  reviewRuns,
  summaries,
  volumes
} from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'
import type {
  LongReviewChapterInfo,
  LongReviewForeshadowInfo,
  LongReviewVolumeInfo
} from '../services/longReviewContext'

/** Dismissal reason for open L2 issues superseded by a newer volume review. */
export const L2_REPLACED_RESOLUTION_REASON = '已被新一轮卷级审阅替换'

/** Dismissal reason for open L3 issues superseded by a newer book review. */
export const L3_REPLACED_RESOLUTION_REASON = '已被新一轮全书审阅替换'

/** Layers persisted by long-form review runs. */
export type LongReviewLayer = 'L2' | 'L3'

/** One deduplicated L2/L3 advisory finding ready to persist. */
export interface LongReviewIssueInput extends LongReviewIssuePayload {
  dedupKey: string
  chapterId: string | null
}

/** Input for starting a volume (L2) or book (L3) review run. */
export interface StartLongReviewRunInput {
  layer: LongReviewLayer
  scope: 'volume' | 'book'
  targetId: string
  model: string
  promptVersionId: string
}

/** Atomic completion of one L2/L3 review attempt (CAS + issue replacement). */
export interface CompleteLongReviewInput {
  runId: string
  layer: LongReviewLayer
  scope: 'volume' | 'book'
  targetId: string
  issues: readonly LongReviewIssueInput[]
  inputTokens: number
  outputTokens: number
}

/** Failure bookkeeping for one L2/L3 review attempt, keeping spent tokens. */
export interface FailLongReviewRunInput {
  runId: string
  status?: 'error' | 'cancelled'
  error: string
  inputTokens: number
  outputTokens: number
}

/** Issue routing metadata returned by `getIssue`. */
export interface ReviewInboxIssueRef {
  id: string
  layer: ReviewIssueLayer
  severity: ReviewIssueSeverity
  status: ReviewIssueStatus
}

/** Ordered volume/chapter scope for a volume-level (L2) review. */
export interface VolumeReviewScope {
  projectTitle: string
  projectPremise: string | null
  volume: LongReviewVolumeInfo
  chapters: LongReviewChapterInfo[]
  staleChapterCount: number
}

/** Ordered volume/chapter scope for a book-level (L3) review. */
export interface BookReviewScope {
  projectTitle: string
  premise: string | null
  storyContract: StoryContract | null
  volumes: LongReviewVolumeInfo[]
  staleChapterCount: number
}

interface PlanFields {
  title: string
  summary: string | null
  beats: string[]
}

interface ScopeChapterRow {
  id: string
  volumeId: string | null
  order: number
  title: string
  status: ChapterStatus
  consistencyStatus: ChapterConsistencyStatus
}

interface ProjectInfo {
  title: string
  premise: string | null
  storyContract: StoryContract | null
}

function replacementReasonFor(layer: LongReviewLayer): string {
  return layer === 'L2' ? L2_REPLACED_RESOLUTION_REASON : L3_REPLACED_RESOLUTION_REASON
}

/** Corrupt or non-array JSON degrades to an empty list instead of throwing. */
function decodeStringArray(raw: string | null): string[] {
  if (raw === null) {
    return []
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) {
    return []
  }
  return parsed.filter((value): value is string => typeof value === 'string')
}

/**
 * Parses `project.story_contract_json` into the story-contract shape. Absent,
 * corrupt, or non-object payloads yield null; missing fields fall back to
 * empty strings/lists so partial contracts stay usable.
 */
function parseStoryContract(raw: string | null): StoryContract | null {
  if (raw === null) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null
  }
  const record = parsed as Record<string, unknown>
  return {
    genre: typeof record.genre === 'string' ? record.genre : '',
    tone: typeof record.tone === 'string' ? record.tone : '',
    themes: Array.isArray(record.themes)
      ? record.themes.filter((theme): theme is string => typeof theme === 'string')
      : [],
    audience: typeof record.audience === 'string' ? record.audience : '',
    endingDirection:
      typeof record.endingDirection === 'string' ? record.endingDirection : ''
  }
}

function toChapterInfo(
  row: ScopeChapterRow,
  summariesByChapter: ReadonlyMap<string, string>,
  plansByChapter: ReadonlyMap<string, PlanFields>
): LongReviewChapterInfo {
  const plan = plansByChapter.get(row.id)
  return {
    id: row.id,
    order: row.order,
    title: row.title,
    status: row.status,
    summary: row.status === 'canon' ? (summariesByChapter.get(row.id) ?? null) : null,
    stale: row.consistencyStatus !== 'ok',
    planTitle: plan?.title ?? null,
    planSummary: plan?.summary ?? null,
    planBeats: plan?.beats ?? []
  }
}

/**
 * M6 project review inbox persistence and read models: L2 volume and L3 book
 * review runs/issues, author dismissal dedup, the cross-layer project inbox,
 * and the ordered volume/book scopes consumed by long-review context builders.
 *
 * L2/L3 issues are advisory and never touch the ledger or Canon tables.
 */
export class ReviewInboxRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  /** Inserts a running L2/L3 run with zero tokens and returns its id. */
  startLongReviewRun(input: StartLongReviewRunInput): string {
    const id = newId()
    const now = nowIso()
    this.db
      .insert(reviewRuns)
      .values({
        id,
        scope: input.scope,
        targetId: input.targetId,
        revisionId: null,
        layer: input.layer,
        preset: null,
        status: 'running',
        model: input.model,
        inputTokens: 0,
        outputTokens: 0,
        costEstimate: null,
        startedAt: now,
        finishedAt: null,
        error: null,
        createdAt: now,
        promptVersionId: input.promptVersionId
      })
      .run()
    return id
  }

  /**
   * Applies one successful L2/L3 review in a single transaction. The run must
   * still be `running` with matching layer/scope/target; prior open issues of
   * runs with the same layer and target are dismissed as replaced, the new
   * issues are inserted open, and the run is completed with accumulated tokens.
   * An empty issue list still replaces prior open issues and completes the run.
   */
  completeLongReview(input: CompleteLongReviewInput): void {
    const now = nowIso()
    this.db.transaction((tx) => {
      const run = tx
        .select({
          layer: reviewRuns.layer,
          scope: reviewRuns.scope,
          targetId: reviewRuns.targetId,
          status: reviewRuns.status
        })
        .from(reviewRuns)
        .where(eq(reviewRuns.id, input.runId))
        .get()
      if (
        run === undefined ||
        run.layer !== input.layer ||
        run.scope !== input.scope ||
        run.targetId !== input.targetId ||
        run.status !== 'running'
      ) {
        throw new AppError('INVALID_INPUT', '审阅任务状态已变化，请重新运行审阅')
      }

      const priorRunIds = tx
        .select({ id: reviewRuns.id })
        .from(reviewRuns)
        .where(
          and(
            eq(reviewRuns.layer, input.layer),
            eq(reviewRuns.targetId, input.targetId)
          )
        )
        .all()
        .map((row) => row.id)
      if (priorRunIds.length > 0) {
        tx.update(reviewIssues)
          .set({
            status: 'dismissed',
            resolutionReason: replacementReasonFor(input.layer),
            updatedAt: now
          })
          .where(
            and(inArray(reviewIssues.runId, priorRunIds), eq(reviewIssues.status, 'open'))
          )
          .run()
      }

      if (input.issues.length > 0) {
        tx.insert(reviewIssues)
          .values(
            input.issues.map((issue) => ({
              id: newId(),
              runId: input.runId,
              severity: issue.severity,
              category: issue.category,
              title: issue.title,
              description: issue.description,
              suggestion: issue.suggestion,
              anchorQuote: null,
              status: 'open' as const,
              resolutionReason: null,
              dedupKey: issue.dedupKey,
              targetType: issue.chapterId === null ? null : 'chapter',
              targetId: issue.chapterId,
              createdAt: now,
              updatedAt: now
            }))
          )
          .run()
      }

      tx.update(reviewRuns)
        .set({
          status: 'done',
          inputTokens: input.inputTokens,
          outputTokens: input.outputTokens,
          finishedAt: now,
          error: null
        })
        .where(and(eq(reviewRuns.id, input.runId), eq(reviewRuns.status, 'running')))
        .run()
    })
  }

  /**
   * Marks a running L2/L3 run failed (or cancelled) while keeping the tokens
   * already spent. Runs that are no longer running are left untouched.
   */
  failLongReviewRun(input: FailLongReviewRunInput): void {
    this.db
      .update(reviewRuns)
      .set({
        status: input.status ?? 'error',
        error: input.error,
        inputTokens: input.inputTokens,
        outputTokens: input.outputTokens,
        finishedAt: nowIso()
      })
      .where(and(eq(reviewRuns.id, input.runId), eq(reviewRuns.status, 'running')))
      .run()
  }

  /**
   * Dedup keys author-dismissed across all runs of one layer/target. System
   * replacement dismissals (`L2/L3_REPLACED_RESOLUTION_REASON`) are excluded so
   * replaced findings stay reportable; null reasons are author dismissals.
   */
  listDismissedKeys(layer: LongReviewLayer, targetId: string): string[] {
    const replacementReason = replacementReasonFor(layer)
    return this.db
      .select({
        dedupKey: reviewIssues.dedupKey,
        resolutionReason: reviewIssues.resolutionReason
      })
      .from(reviewIssues)
      .innerJoin(reviewRuns, eq(reviewRuns.id, reviewIssues.runId))
      .where(
        and(
          eq(reviewRuns.layer, layer),
          eq(reviewRuns.targetId, targetId),
          eq(reviewIssues.status, 'dismissed')
        )
      )
      .orderBy(sql`review_issues.rowid asc`)
      .all()
      .flatMap((row) =>
        row.dedupKey !== null && row.resolutionReason !== replacementReason
          ? [row.dedupKey]
          : []
      )
  }

  /** Issue routing metadata joined with its run's layer, or null when unknown. */
  getIssue(issueId: string): ReviewInboxIssueRef | null {
    const row = this.db
      .select({
        id: reviewIssues.id,
        layer: reviewRuns.layer,
        severity: reviewIssues.severity,
        status: reviewIssues.status
      })
      .from(reviewIssues)
      .innerJoin(reviewRuns, eq(reviewRuns.id, reviewIssues.runId))
      .where(eq(reviewIssues.id, issueId))
      .get()
    if (row === undefined) {
      return null
    }
    return {
      id: row.id,
      layer: row.layer as ReviewIssueLayer,
      severity: row.severity,
      status: row.status
    }
  }

  /** Persists one dismissal; the service owns the open/blocker policy checks. */
  dismissIssue(issueId: string, reason: string): void {
    this.db
      .update(reviewIssues)
      .set({ status: 'dismissed', resolutionReason: reason, updatedAt: nowIso() })
      .where(eq(reviewIssues.id, issueId))
      .run()
  }

  /** Dismisses every listed issue with the same reason in one transaction. */
  dismissIssues(issueIds: readonly string[], reason: string): void {
    const updatedAt = nowIso()
    this.db.transaction((tx) => {
      for (const issueId of issueIds) {
        tx.update(reviewIssues)
          .set({ status: 'dismissed', resolutionReason: reason, updatedAt })
          .where(eq(reviewIssues.id, issueId))
          .run()
      }
    })
  }

  /**
   * Project-wide review inbox: issues across L0-L3 resolved to chapter/volume
   * context, L2/L3 runs with scope target titles, all volumes with canon
   * chapter counts, and the project's stale chapter count.
   */
  getInbox(): ReviewInboxView {
    const volumeRows = this.db
      .select({
        id: volumes.id,
        title: volumes.title,
        order: volumes.order
      })
      .from(volumes)
      .orderBy(asc(volumes.order))
      .all()
    const chapterRows = this.db
      .select({
        id: chapters.id,
        title: chapters.title,
        volumeId: chapters.volumeId,
        status: chapters.status,
        consistencyStatus: chapters.consistencyStatus
      })
      .from(chapters)
      .all()
    const projectRow = this.db
      .select({ title: project.title })
      .from(project)
      .limit(1)
      .get()
    const projectTitle = projectRow?.title ?? null

    const volumeTitles = new Map(volumeRows.map((row) => [row.id, row.title]))
    const chapterById = new Map(
      chapterRows.map((row) => [row.id, { title: row.title, volumeId: row.volumeId }])
    )
    const canonCountByVolume = new Map<string, number>()
    for (const row of chapterRows) {
      if (row.status === 'canon' && row.volumeId !== null) {
        canonCountByVolume.set(
          row.volumeId,
          (canonCountByVolume.get(row.volumeId) ?? 0) + 1
        )
      }
    }
    const inboxVolumes: ReviewInboxVolumeView[] = volumeRows.map((row) => ({
      id: row.id,
      title: row.title,
      order: row.order,
      canonChapterCount: canonCountByVolume.get(row.id) ?? 0
    }))
    const staleChapterCount = chapterRows.filter(
      (row) => row.consistencyStatus === 'stale' || row.consistencyStatus === 'repairing'
    ).length

    const runRows = this.db
      .select({
        id: reviewRuns.id,
        layer: reviewRuns.layer,
        scope: reviewRuns.scope,
        targetId: reviewRuns.targetId,
        status: reviewRuns.status,
        model: reviewRuns.model,
        promptVersionId: reviewRuns.promptVersionId,
        inputTokens: reviewRuns.inputTokens,
        outputTokens: reviewRuns.outputTokens,
        createdAt: reviewRuns.createdAt,
        finishedAt: reviewRuns.finishedAt
      })
      .from(reviewRuns)
      .where(inArray(reviewRuns.layer, ['L2', 'L3']))
      .orderBy(desc(reviewRuns.createdAt), sql`review_runs.rowid desc`)
      .all()
    const runs: ProjectReviewRunView[] = runRows.map((row) => ({
      id: row.id,
      layer: row.layer,
      scope: row.scope,
      targetId: row.targetId,
      targetTitle:
        row.layer === 'L2' ? (volumeTitles.get(row.targetId) ?? null) : projectTitle,
      status: row.status,
      model: row.model,
      promptVersionId: row.promptVersionId,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      createdAt: row.createdAt,
      finishedAt: row.finishedAt
    }))

    const issueRows = this.db
      .select({
        id: reviewIssues.id,
        runId: reviewIssues.runId,
        layer: reviewRuns.layer,
        runScope: reviewRuns.scope,
        runTargetId: reviewRuns.targetId,
        severity: reviewIssues.severity,
        category: reviewIssues.category,
        title: reviewIssues.title,
        description: reviewIssues.description,
        suggestion: reviewIssues.suggestion,
        anchorQuote: reviewIssues.anchorQuote,
        status: reviewIssues.status,
        dedupKey: reviewIssues.dedupKey,
        resolutionReason: reviewIssues.resolutionReason,
        exceptionId: reviewIssues.exceptionId,
        exceptionScope: consistencyExceptions.scope,
        createdAt: reviewIssues.createdAt,
        issueTargetType: reviewIssues.targetType,
        issueTargetId: reviewIssues.targetId
      })
      .from(reviewIssues)
      .innerJoin(reviewRuns, eq(reviewRuns.id, reviewIssues.runId))
      .leftJoin(
        consistencyExceptions,
        eq(consistencyExceptions.id, reviewIssues.exceptionId)
      )
      .where(inArray(reviewRuns.layer, ['L0', 'L1', 'L2', 'L3']))
      .orderBy(
        sql`CASE ${reviewIssues.status} WHEN 'open' THEN 0 ELSE 1 END`,
        sql`CASE ${reviewIssues.severity} WHEN 'blocker' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END`,
        desc(reviewIssues.createdAt),
        sql`review_issues.rowid desc`
      )
      .all()
    const issues: ProjectReviewIssueView[] = issueRows.map((row) => {
      const chapterId =
        row.issueTargetType === 'chapter'
          ? row.issueTargetId
          : row.runScope === 'chapter'
            ? row.runTargetId
            : null
      const chapter = chapterId === null ? undefined : chapterById.get(chapterId)
      const volumeId =
        row.runScope === 'volume'
          ? row.runTargetId
          : chapterId === null
            ? null
            : (chapter?.volumeId ?? null)
      const volumeTitle = volumeId === null ? null : (volumeTitles.get(volumeId) ?? null)
      return {
        id: row.id,
        runId: row.runId,
        layer: row.layer,
        severity: row.severity,
        category: row.category,
        title: row.title,
        description: row.description ?? '',
        suggestion: row.suggestion ?? '',
        anchorQuote: row.anchorQuote,
        status: row.status,
        dedupKey: row.dedupKey ?? '',
        resolutionReason: row.resolutionReason,
        exceptionId: row.exceptionId,
        exceptionScope: row.exceptionId === null ? null : (row.exceptionScope ?? null),
        createdAt: row.createdAt,
        chapterId,
        chapterTitle: chapter?.title ?? null,
        volumeId,
        volumeTitle
      }
    })

    return { issues, runs, volumes: inboxVolumes, staleChapterCount }
  }

  /** Ordered volume/chapter scope for one L2 review, or null when absent. */
  getVolumeReviewScope(volumeId: string): VolumeReviewScope | null {
    const volumeRow = this.db
      .select({
        id: volumes.id,
        title: volumes.title,
        order: volumes.order,
        summary: volumes.summary
      })
      .from(volumes)
      .where(eq(volumes.id, volumeId))
      .get()
    if (volumeRow === undefined) {
      return null
    }

    const projectInfo = this.getProjectInfo()
    const chapterRows = this.db
      .select({
        id: chapters.id,
        volumeId: chapters.volumeId,
        order: chapters.order,
        title: chapters.title,
        status: chapters.status,
        consistencyStatus: chapters.consistencyStatus
      })
      .from(chapters)
      .where(eq(chapters.volumeId, volumeId))
      .orderBy(asc(chapters.order))
      .all()
    const summariesByChapter = this.loadActiveChapterSummaries()
    const plansByChapter = this.loadChapterPlans(chapterRows.map((row) => row.id))
    const chapterInfos = chapterRows.map((row) =>
      toChapterInfo(row, summariesByChapter, plansByChapter)
    )

    return {
      projectTitle: projectInfo.title,
      projectPremise: projectInfo.premise,
      volume: {
        id: volumeRow.id,
        title: volumeRow.title,
        order: volumeRow.order,
        summary: volumeRow.summary,
        chapters: chapterInfos
      },
      chapters: chapterInfos,
      staleChapterCount: chapterInfos.filter((chapter) => chapter.stale).length
    }
  }

  /** Ordered volume/chapter scope for the L3 book review. */
  getBookReviewScope(): BookReviewScope {
    const projectInfo = this.getProjectInfo()
    const volumeRows = this.db
      .select({
        id: volumes.id,
        title: volumes.title,
        order: volumes.order,
        summary: volumes.summary
      })
      .from(volumes)
      .orderBy(asc(volumes.order))
      .all()
    const chapterRows = this.db
      .select({
        id: chapters.id,
        volumeId: chapters.volumeId,
        order: chapters.order,
        title: chapters.title,
        status: chapters.status,
        consistencyStatus: chapters.consistencyStatus
      })
      .from(chapters)
      .orderBy(asc(chapters.order))
      .all()
    const summariesByChapter = this.loadActiveChapterSummaries()
    const plansByChapter = this.loadChapterPlans(chapterRows.map((row) => row.id))

    const chaptersByVolume = new Map<string, LongReviewChapterInfo[]>()
    for (const row of chapterRows) {
      if (row.volumeId === null) {
        continue
      }
      const info = toChapterInfo(row, summariesByChapter, plansByChapter)
      const list = chaptersByVolume.get(row.volumeId)
      if (list === undefined) {
        chaptersByVolume.set(row.volumeId, [info])
      } else {
        list.push(info)
      }
    }
    const volumeInfos: LongReviewVolumeInfo[] = volumeRows.map((volume) => ({
      id: volume.id,
      title: volume.title,
      order: volume.order,
      summary: volume.summary,
      chapters: chaptersByVolume.get(volume.id) ?? []
    }))

    return {
      projectTitle: projectInfo.title,
      premise: projectInfo.premise,
      storyContract: projectInfo.storyContract,
      volumes: volumeInfos,
      staleChapterCount: chapterRows.filter(
        (row) => row.consistencyStatus !== 'ok'
      ).length
    }
  }

  /**
   * Every foreshadow row in `created_at`/rowid order for the L3 book overview,
   * including resolved and abandoned threads. L2 keeps using the open-only
   * state slice.
   */
  listAllForeshadows(): LongReviewForeshadowInfo[] {
    const plantedChapter = alias(chapters, 'planted_chapter')
    const dueByChapter = alias(chapters, 'due_by_chapter')
    return this.db
      .select({
        title: foreshadows.title,
        description: foreshadows.description,
        status: foreshadows.status,
        plantedInOrder: plantedChapter.order,
        dueByOrder: dueByChapter.order,
        importance: foreshadows.importance
      })
      .from(foreshadows)
      .leftJoin(plantedChapter, eq(plantedChapter.id, foreshadows.plantedChapterId))
      .leftJoin(dueByChapter, eq(dueByChapter.id, foreshadows.dueByChapterId))
      .orderBy(asc(foreshadows.createdAt), sql`foreshadows.rowid asc`)
      .all()
  }

  private getProjectInfo(): ProjectInfo {
    const row = this.db
      .select({
        title: project.title,
        premise: project.premise,
        storyContractJson: project.storyContractJson
      })
      .from(project)
      .limit(1)
      .get()
    return {
      title: row?.title ?? '',
      premise: row?.premise ?? null,
      storyContract: parseStoryContract(row?.storyContractJson ?? null)
    }
  }

  /** Active level-1 chapter summaries keyed by chapter id. */
  private loadActiveChapterSummaries(): Map<string, string> {
    return new Map(
      this.db
        .select({ targetId: summaries.targetId, content: summaries.content })
        .from(summaries)
        .where(
          and(
            eq(summaries.scope, 'chapter'),
            eq(summaries.level, 1),
            eq(summaries.status, 'active')
          )
        )
        .all()
        .map((row) => [row.targetId, row.content])
    )
  }

  /** Chapter plan title/summary/beats keyed by chapter id. */
  private loadChapterPlans(chapterIds: readonly string[]): Map<string, PlanFields> {
    const plans = new Map<string, PlanFields>()
    if (chapterIds.length === 0) {
      return plans
    }
    const rows = this.db
      .select({
        id: planItems.id,
        title: planItems.title,
        summary: planItems.summary,
        // Read raw JSON text so corrupt stored payloads map to [] at load time.
        beatsText: sql<string | null>`plan_items.beats_json`
      })
      .from(planItems)
      .where(inArray(planItems.id, [...chapterIds]))
      .all()
    for (const row of rows) {
      plans.set(row.id, {
        title: row.title,
        summary: row.summary,
        beats: decodeStringArray(row.beatsText)
      })
    }
    return plans
  }
}
