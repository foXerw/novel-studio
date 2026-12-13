import {
  AppError,
  ChapterTimeSchema,
  ExtractionCandidateSchema,
  newId,
  nowIso,
  type AnalysisStatus,
  type CandidateStatus,
  type ChapterAnalysisView,
  type ChapterTime,
  type ExtractedEvent,
  type ExtractedFact,
  type ExtractedForeshadow,
  type ExtractedKnowledge,
  type ExtractionCandidate,
  type L0Issue
} from '@novel-studio/core'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { alias } from 'drizzle-orm/sqlite-core'
import {
  chapters,
  chapterRevisions,
  extractionRuns,
  factCandidates,
  factReveals,
  facts,
  foreshadows,
  knowledge,
  reviewIssues,
  reviewRuns
} from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'
import {
  selectStateSlice,
  type ForeshadowSourceRow,
  type StateSlice
} from '../services/stateSlice'

/** Input for a new extraction attempt against one chapter revision. */
export interface StartExtractionRunInput {
  chapterId: string
  revisionId: string
  model: string | null
  promptVersionId: string | null
}

/** Persisted summary of one completed extraction run (`stats_json`). */
export interface ExtractionRunStats {
  chapterTime: ChapterTime
  total: number
  pending: number
  accepted: number
  rejected: number
}

/**
 * Atomic completion of one analysis attempt: candidates, L0 findings, the
 * extraction run, and the revision's `ready` status all commit together.
 */
export interface CompleteAnalysisInput {
  runId: string
  chapterId: string
  revisionId: string
  /**
   * Revision text the extraction quoted from. A mismatch means the draft was
   * autosaved during the provider call, so the analysis must not be applied.
   */
  expectedContent: string
  candidates: readonly ExtractionCandidate[]
  issues: readonly L0Issue[]
  stats: ExtractionRunStats
}

/**
 * Failure bookkeeping for one analysis attempt. Only a revision still
 * `running` is marked `error`; a concurrent edit leaves it `stale`.
 */
export interface FailAnalysisInput {
  /** `null` when the attempt failed before a run row was created. */
  runId: string | null
  chapterId: string
  revisionId: string
  error: string
}

interface CandidateRowBase {
  id: string
  extractionRunId: string
  chapterId: string
  revisionId: string
  confidence: number | null
  sourceQuote: string | null
  status: CandidateStatus
  createdAt: string
  resolvedAt: string | null
}

/**
 * A persisted candidate with its payload parsed into the Task 1 discriminated
 * union. `kind` narrows `data`, so commit-time application can switch safely.
 */
export type CandidateRow =
  | (CandidateRowBase & { kind: 'fact'; data: ExtractedFact })
  | (CandidateRowBase & { kind: 'event'; data: ExtractedEvent })
  | (CandidateRowBase & { kind: 'knowledge'; data: ExtractedKnowledge })
  | (CandidateRowBase & { kind: 'foreshadow'; data: ExtractedForeshadow })

type FactCandidateDbRow = typeof factCandidates.$inferSelect
type StoredL0IssueRow = Pick<
  ReviewIssueDbRow,
  | 'severity'
  | 'category'
  | 'title'
  | 'description'
  | 'suggestion'
  | 'anchorQuote'
  | 'dedupKey'
  | 'targetType'
  | 'targetId'
>

interface CandidateCounts {
  total: number
  pending: number
  accepted: number
  rejected: number
}

type ReviewIssueDbRow = typeof reviewIssues.$inferSelect

/** Reads `stats_json.chapterTime`, tolerating absent or malformed payloads. */
function readChapterTime(statsJson: unknown): ChapterTime | null {
  if (typeof statsJson !== 'object' || statsJson === null) {
    return null
  }
  const parsed = ChapterTimeSchema.safeParse(
    (statsJson as { chapterTime?: unknown }).chapterTime
  )
  return parsed.success ? parsed.data : null
}

function emptyCounts(): CandidateCounts {
  return { total: 0, pending: 0, accepted: 0, rejected: 0 }
}

/** Message stored when a project open finds analyses orphaned by a restart. */
export const INTERRUPTED_ANALYSIS_ERROR = '应用重启，分析已中断'

/** Synchronous Drizzle transaction handle shared by the analysis write helpers. */
type AnalysisWriteTransaction = Parameters<
  Parameters<BetterSQLite3Database['transaction']>[0]
>[0]

function toCandidateRow(row: FactCandidateDbRow): CandidateRow {
  const candidate = ExtractionCandidateSchema.parse({
    kind: row.kind,
    data: row.payloadJson
  })
  const base: CandidateRowBase = {
    id: row.id,
    extractionRunId: row.extractionRunId,
    chapterId: row.chapterId,
    revisionId: row.revisionId,
    confidence: row.confidence,
    sourceQuote: row.sourceQuote,
    status: row.status,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt
  }
  switch (candidate.kind) {
    case 'fact':
      return { ...base, kind: 'fact', data: candidate.data }
    case 'event':
      return { ...base, kind: 'event', data: candidate.data }
    case 'knowledge':
      return { ...base, kind: 'knowledge', data: candidate.data }
    case 'foreshadow':
      return { ...base, kind: 'foreshadow', data: candidate.data }
  }
}

/** Maps a persisted review issue onto the L0 issue contract. */
function toL0Issue(row: StoredL0IssueRow): L0Issue {
  return {
    severity: row.severity,
    category: row.category as L0Issue['category'],
    title: row.title,
    description: row.description ?? '',
    suggestion: row.suggestion ?? '',
    anchorQuote: row.anchorQuote,
    dedupKey: row.dedupKey ?? '',
    targetType: (row.targetType ?? 'chapter') as L0Issue['targetType'],
    targetId: row.targetId
  }
}

/**
 * M3 consistency persistence: extraction runs, draft candidates, per-revision
 * analysis status, L0 review runs/issues, and the chapter-N state slice.
 *
 * Drafts are not Canon here: candidates are stored as `pending` and this
 * repository never writes `facts`/`events`/`knowledge`/`foreshadows`. Canon
 * commit owns ledger application.
 */
export class ConsistencyRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  /** Inserts a running extraction attempt and returns its id. */
  startExtractionRun(input: StartExtractionRunInput): string {
    const id = newId()
    this.db
      .insert(extractionRuns)
      .values({
        id,
        chapterId: input.chapterId,
        revisionId: input.revisionId,
        model: input.model,
        promptVersionId: input.promptVersionId,
        status: 'running',
        statsJson: null,
        startedAt: nowIso(),
        finishedAt: null,
        error: null
      })
      .run()
    return id
  }

  /**
   * Replaces the revision's pending candidates in one transaction: older
   * pending rows become `rejected`, then every new candidate is inserted as
   * `pending` with its `kind` and payload (`data`) preserved.
   */
  saveCandidates(
    runId: string,
    chapterId: string,
    revisionId: string,
    candidates: readonly ExtractionCandidate[]
  ): void {
    const now = nowIso()
    this.db.transaction((tx) => {
      this.writeCandidates(tx, runId, chapterId, revisionId, candidates, now)
    })
  }

  /** Marks an extraction run done and stores the chapter time and counts. */
  completeExtractionRun(runId: string, stats: ExtractionRunStats): void {
    this.db
      .update(extractionRuns)
      .set({
        status: 'done',
        statsJson: stats,
        finishedAt: nowIso(),
        error: null
      })
      .where(eq(extractionRuns.id, runId))
      .run()
  }

  /** Marks an extraction run failed with a user-facing error message. */
  failExtractionRun(runId: string, error: string): void {
    this.db
      .update(extractionRuns)
      .set({ status: 'error', error, finishedAt: nowIso() })
      .where(eq(extractionRuns.id, runId))
      .run()
  }

  /** Updates the revision's analysis lifecycle; omitting `error` clears it. */
  setAnalysisStatus(
    chapterId: string,
    revisionId: string,
    status: AnalysisStatus,
    error?: string | null
  ): void {
    const result = this.db
      .update(chapterRevisions)
      .set({ analysisStatus: status, analysisError: error ?? null })
      .where(
        and(eq(chapterRevisions.id, revisionId), eq(chapterRevisions.chapterId, chapterId))
      )
      .run()
    if (result.changes === 0) {
      throw new AppError('NOT_FOUND', '版本不存在')
    }
  }

  /**
   * Returns the analysis panel view for a chapter's current revision (canon
   * when committed, otherwise the latest draft), or `null` before any revision
   * exists. Counts cover every candidate for the revision; issues are the open
   * L0 findings; chapter time comes from the latest extraction run's stats.
   */
  getAnalysis(chapterId: string): ChapterAnalysisView | null {
    const chapter = this.db
      .select({ canonRevisionId: chapters.canonRevisionId })
      .from(chapters)
      .where(eq(chapters.id, chapterId))
      .get()
    if (chapter === undefined) {
      return null
    }

    const revision = this.currentRevision(chapterId, chapter.canonRevisionId)
    if (revision === undefined) {
      return null
    }

    const latestRun = this.db
      .select({ id: extractionRuns.id, statsJson: extractionRuns.statsJson })
      .from(extractionRuns)
      .where(
        and(
          eq(extractionRuns.chapterId, chapterId),
          eq(extractionRuns.revisionId, revision.id)
        )
      )
      .orderBy(desc(extractionRuns.startedAt), sql`rowid desc`)
      .limit(1)
      .get()

    const counts = emptyCounts()
    const grouped = this.db
      .select({ status: factCandidates.status, count: sql<number>`count(*)` })
      .from(factCandidates)
      .where(
        and(
          eq(factCandidates.chapterId, chapterId),
          eq(factCandidates.revisionId, revision.id)
        )
      )
      .groupBy(factCandidates.status)
      .all()
    for (const row of grouped) {
      counts.total += row.count
      if (row.status === 'pending') {
        counts.pending = row.count
      } else if (row.status === 'accepted') {
        counts.accepted = row.count
      } else if (row.status === 'rejected') {
        counts.rejected = row.count
      }
    }

    return {
      chapterId,
      revisionId: revision.id,
      status: revision.analysisStatus,
      extractionRunId: latestRun?.id ?? null,
      candidates: counts,
      issues: this.openL0Issues(chapterId, revision.id),
      chapterTime: readChapterTime(latestRun?.statsJson)
    }
  }

  /**
   * Marks every orphaned `running` analysis as `error` in one transaction. A
   * project runtime is only constructed when no live job exists in this
   * process (R17), so at that point a `running` row can only belong to a
   * previous process. M3 does not resume jobs: the revision must be
   * re-analyzed. Returns the number of interrupted revisions.
   */
  recoverInterruptedAnalyses(): number {
    const now = nowIso()
    return this.db.transaction((tx) => {
      const revisions = tx
        .update(chapterRevisions)
        .set({
          analysisStatus: 'error',
          analysisError: INTERRUPTED_ANALYSIS_ERROR
        })
        .where(eq(chapterRevisions.analysisStatus, 'running'))
        .run()
      tx.update(extractionRuns)
        .set({
          status: 'error',
          error: INTERRUPTED_ANALYSIS_ERROR,
          finishedAt: now
        })
        .where(eq(extractionRuns.status, 'running'))
        .run()
      return revisions.changes
    })
  }

  /**
   * Creates one completed L0 review run for the revision and persists its
   * issues. Prior open L0 issues for the same revision are closed (`dismissed`)
   * in the same transaction so stale findings cannot keep blocking commit.
   */
  saveL0Run(chapterId: string, revisionId: string, issues: readonly L0Issue[]): string {
    const runId = newId()
    const now = nowIso()
    this.db.transaction((tx) => {
      this.writeL0Run(tx, runId, chapterId, revisionId, issues, now)
    })
    return runId
  }

  /**
   * Applies one analysis attempt in a single transaction: verifies the revision
   * is still `running` and its text still equals what extraction quoted (the CAS
   * that stops a late analysis from marking a stale body `ready`), supersedes
   * prior pending candidates, inserts the new ones, writes the L0 run/issues,
   * completes the extraction run, and marks the revision `ready`. Any failure
   * rolls the whole attempt back, leaving the run for `failAnalysis`.
   */
  completeAnalysis(input: CompleteAnalysisInput): void {
    const now = nowIso()
    this.db.transaction((tx) => {
      const revision = tx
        .select({
          contentText: chapterRevisions.contentText,
          analysisStatus: chapterRevisions.analysisStatus
        })
        .from(chapterRevisions)
        .where(
          and(
            eq(chapterRevisions.id, input.revisionId),
            eq(chapterRevisions.chapterId, input.chapterId)
          )
        )
        .get()
      if (revision === undefined) {
        throw new AppError('NOT_FOUND', '版本不存在')
      }
      if (
        revision.analysisStatus !== 'running' ||
        revision.contentText !== input.expectedContent
      ) {
        throw new AppError('INVALID_INPUT', '正文已变化，请重新分析')
      }

      const run = tx
        .select({
          chapterId: extractionRuns.chapterId,
          revisionId: extractionRuns.revisionId,
          status: extractionRuns.status
        })
        .from(extractionRuns)
        .where(eq(extractionRuns.id, input.runId))
        .get()
      if (
        run === undefined ||
        run.chapterId !== input.chapterId ||
        run.revisionId !== input.revisionId ||
        run.status !== 'running'
      ) {
        throw new AppError('INVALID_INPUT', '分析任务状态已变化，请重新分析')
      }

      this.writeCandidates(
        tx,
        input.runId,
        input.chapterId,
        input.revisionId,
        input.candidates,
        now
      )
      this.writeL0Run(tx, newId(), input.chapterId, input.revisionId, input.issues, now)

      tx.update(extractionRuns)
        .set({ status: 'done', statsJson: input.stats, finishedAt: now, error: null })
        .where(and(eq(extractionRuns.id, input.runId), eq(extractionRuns.status, 'running')))
        .run()
      tx.update(chapterRevisions)
        .set({ analysisStatus: 'ready', analysisError: null })
        .where(
          and(
            eq(chapterRevisions.id, input.revisionId),
            eq(chapterRevisions.chapterId, input.chapterId),
            eq(chapterRevisions.analysisStatus, 'running')
          )
        )
        .run()
    })
  }

  /**
   * Records a failed analysis attempt: fails the extraction run when it is
   * still `running`, and marks the revision `error` only while it is still
   * `running`. A concurrent autosave (`stale`) is never overwritten.
   */
  failAnalysis(input: FailAnalysisInput): void {
    const now = nowIso()
    this.db.transaction((tx) => {
      if (input.runId !== null) {
        tx.update(extractionRuns)
          .set({ status: 'error', error: input.error, finishedAt: now })
          .where(
            and(eq(extractionRuns.id, input.runId), eq(extractionRuns.status, 'running'))
          )
          .run()
      }

      tx.update(chapterRevisions)
        .set({ analysisStatus: 'error', analysisError: input.error })
        .where(
          and(
            eq(chapterRevisions.id, input.revisionId),
            eq(chapterRevisions.chapterId, input.chapterId),
            eq(chapterRevisions.analysisStatus, 'running')
          )
        )
        .run()
    })
  }

  /** Open blocker L0 issues for one revision, in insertion order. */
  listOpenBlockers(chapterId: string, revisionId: string): L0Issue[] {
    return this.openL0Issues(chapterId, revisionId, true)
  }

  /** Every stored candidate for the revision (all statuses), oldest first. */
  listCandidates(chapterId: string, revisionId: string): CandidateRow[] {
    return this.db
      .select()
      .from(factCandidates)
      .where(
        and(
          eq(factCandidates.chapterId, chapterId),
          eq(factCandidates.revisionId, revisionId)
        )
      )
      .orderBy(sql`rowid asc`)
      .all()
      .map(toCandidateRow)
  }

  /**
   * Loads the committed ledger rows relevant to chapter N and delegates the
   * selection rules to the pure `selectStateSlice` helper. `storyTick=null`
   * means no time bound.
   */
  stateSlice(chapterOrder: number, storyTick: number | null): StateSlice {
    const factRows = this.db.select().from(facts).all()
    const revealRows = this.db
      .select({
        factId: factReveals.factId,
        order: factReveals.order,
        truthStatus: factReveals.truthStatus,
        narrativeMode: factReveals.narrativeMode
      })
      .from(factReveals)
      .all()
    const knowledgeRows = this.db.select().from(knowledge).all()

    const plantedChapter = alias(chapters, 'planted_chapter')
    const dueByChapter = alias(chapters, 'due_by_chapter')
    const foreshadowRows: ForeshadowSourceRow[] = this.db
      .select({
        id: foreshadows.id,
        title: foreshadows.title,
        description: foreshadows.description,
        plantedChapterId: foreshadows.plantedChapterId,
        plantedInOrder: plantedChapter.order,
        plannedPayoffChapterId: foreshadows.plannedPayoffChapterId,
        dueByChapterId: foreshadows.dueByChapterId,
        dueByOrder: dueByChapter.order,
        resolvedChapterId: foreshadows.resolvedChapterId,
        status: foreshadows.status,
        importance: foreshadows.importance,
        relatedEntityIds: foreshadows.relatedEntityIdsJson,
        setupQuote: foreshadows.setupQuote
      })
      .from(foreshadows)
      .leftJoin(plantedChapter, eq(plantedChapter.id, foreshadows.plantedChapterId))
      .leftJoin(dueByChapter, eq(dueByChapter.id, foreshadows.dueByChapterId))
      .all()
      .map((row) => ({
        id: row.id,
        title: row.title,
        description: row.description,
        plantedChapterId: row.plantedChapterId,
        plantedInOrder: row.plantedInOrder,
        plannedPayoffChapterId: row.plannedPayoffChapterId,
        dueByChapterId: row.dueByChapterId,
        dueByOrder: row.dueByOrder,
        resolvedChapterId: row.resolvedChapterId,
        status: row.status,
        importance: row.importance,
        relatedEntityIds: row.relatedEntityIds ?? [],
        setupQuote: row.setupQuote
      }))

    return selectStateSlice(
      {
        facts: factRows,
        factReveals: revealRows,
        knowledge: knowledgeRows,
        foreshadows: foreshadowRows
      },
      chapterOrder,
      storyTick
    )
  }

  /** Supersedes prior pending rows and inserts this run's candidates. */
  private writeCandidates(
    tx: AnalysisWriteTransaction,
    runId: string,
    chapterId: string,
    revisionId: string,
    candidates: readonly ExtractionCandidate[],
    now: string
  ): void {
    tx.update(factCandidates)
      .set({ status: 'rejected', resolvedAt: now })
      .where(
        and(
          eq(factCandidates.chapterId, chapterId),
          eq(factCandidates.revisionId, revisionId),
          eq(factCandidates.status, 'pending')
        )
      )
      .run()

    if (candidates.length === 0) {
      return
    }

    tx.insert(factCandidates)
      .values(
        candidates.map((candidate) => ({
          id: newId(),
          extractionRunId: runId,
          chapterId,
          revisionId,
          kind: candidate.kind,
          payloadJson: candidate.data,
          confidence: candidate.data.confidence,
          sourceQuote: candidate.data.quote,
          status: 'pending' as const,
          createdAt: now,
          resolvedAt: null
        }))
      )
      .run()
  }

  /** Creates the completed L0 run, closing prior open L0 issues for the revision. */
  private writeL0Run(
    tx: AnalysisWriteTransaction,
    runId: string,
    chapterId: string,
    revisionId: string,
    issues: readonly L0Issue[],
    now: string
  ): void {
    const priorRunIds = tx
      .select({ id: reviewRuns.id })
      .from(reviewRuns)
      .where(
        and(
          eq(reviewRuns.layer, 'L0'),
          eq(reviewRuns.targetId, chapterId),
          eq(reviewRuns.revisionId, revisionId)
        )
      )
      .all()
      .map((row) => row.id)

    if (priorRunIds.length > 0) {
      tx.update(reviewIssues)
        .set({ status: 'dismissed', updatedAt: now })
        .where(and(inArray(reviewIssues.runId, priorRunIds), eq(reviewIssues.status, 'open')))
        .run()
    }

    tx.insert(reviewRuns)
      .values({
        id: runId,
        scope: 'chapter',
        targetId: chapterId,
        revisionId,
        layer: 'L0',
        preset: null,
        status: 'done',
        model: null,
        startedAt: now,
        finishedAt: now,
        createdAt: now
      })
      .run()

    if (issues.length > 0) {
      tx.insert(reviewIssues)
        .values(
          issues.map((issue) => ({
            id: newId(),
            runId,
            severity: issue.severity,
            category: issue.category,
            title: issue.title,
            description: issue.description,
            suggestion: issue.suggestion,
            anchorQuote: issue.anchorQuote,
            status: 'open' as const,
            dedupKey: issue.dedupKey,
            targetType: issue.targetType,
            targetId: issue.targetId,
            createdAt: now,
            updatedAt: now
          }))
        )
        .run()
    }
  }

  /**
   * Open L0 issues for one chapter revision in insertion (rule) order.
   * `blockersOnly` narrows to commit-blocking severity.
   */
  private openL0Issues(
    chapterId: string,
    revisionId: string,
    blockersOnly = false
  ): L0Issue[] {
    const conditions = [
      eq(reviewRuns.layer, 'L0'),
      eq(reviewRuns.targetId, chapterId),
      eq(reviewRuns.revisionId, revisionId),
      eq(reviewIssues.status, 'open')
    ]
    if (blockersOnly) {
      conditions.push(eq(reviewIssues.severity, 'blocker'))
    }
    return this.db
      .select({
        severity: reviewIssues.severity,
        category: reviewIssues.category,
        title: reviewIssues.title,
        description: reviewIssues.description,
        suggestion: reviewIssues.suggestion,
        anchorQuote: reviewIssues.anchorQuote,
        dedupKey: reviewIssues.dedupKey,
        targetType: reviewIssues.targetType,
        targetId: reviewIssues.targetId
      })
      .from(reviewIssues)
      .innerJoin(reviewRuns, eq(reviewRuns.id, reviewIssues.runId))
      .where(and(...conditions))
      .orderBy(sql`review_issues.rowid asc`)
      .all()
      .map(toL0Issue)
  }

  /** Current canon revision when committed, otherwise the newest draft. */
  private currentRevision(
    chapterId: string,
    canonRevisionId: string | null
  ): { id: string; analysisStatus: AnalysisStatus } | undefined {
    if (canonRevisionId !== null) {
      return this.db
        .select({ id: chapterRevisions.id, analysisStatus: chapterRevisions.analysisStatus })
        .from(chapterRevisions)
        .where(
          and(
            eq(chapterRevisions.id, canonRevisionId),
            eq(chapterRevisions.chapterId, chapterId)
          )
        )
        .get()
    }
    return this.db
      .select({ id: chapterRevisions.id, analysisStatus: chapterRevisions.analysisStatus })
      .from(chapterRevisions)
      .where(
        and(eq(chapterRevisions.chapterId, chapterId), eq(chapterRevisions.status, 'draft'))
      )
      .orderBy(desc(chapterRevisions.revisionNo))
      .limit(1)
      .get()
  }
}
