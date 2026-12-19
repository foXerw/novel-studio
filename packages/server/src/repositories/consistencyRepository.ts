import {
  AppError,
  ChapterTimeSchema,
  ExtractionQualitySchema,
  type ExtractionQuality,
  ExtractionCandidateSchema,
  newId,
  nowIso,
  type AnalysisStatus,
  type CandidateStatus,
  type CandidateView,
  type ChapterAnalysisView,
  type ChapterStatus,
  type ChapterTime,
  type ConsistencyExceptionScope,
  type ExtractedEvent,
  type ExtractedFact,
  type ExtractedForeshadow,
  type ExtractedKnowledge,
  type ExtractionCandidate,
  type L0Issue,
  type L1IssuePayload,
  type ReviewIssueLayer,
  type ReviewIssueSeverity,
  type ReviewIssueStatus,
  type ReviewIssueView,
  L1ContextTrimViewSchema,
  type L1ContextTrimView,
  type ReviewRunView
} from '@novel-studio/core'
import { and, desc, eq, gt, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { alias } from 'drizzle-orm/sqlite-core'
import {
  chapters,
  summaries,
  chapterRevisions,
  consistencyExceptions,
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
  quality?: ExtractionQuality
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
  indexed?: ReadonlySet<ExtractionCandidate>
  authorHoldings?: ReadonlySet<ExtractionCandidate>
  summary?: string
  summaryModel?: string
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

/** Input for one chapter-level L1 review attempt against a current revision. */
export interface StartL1ReviewRunInput {
  chapterId: string
  revisionId: string
  model: string | null
  promptVersionId: string | null
  /** Context-budget outcome computed before the provider call (M32); omitted → null. */
  contextTrim?: L1ContextTrimView
}

/** Parses the persisted trim summary defensively; malformed or legacy values → null. */
function parseL1ContextTrim(raw: string | null): L1ContextTrimView | null {
  if (raw === null) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    const result = L1ContextTrimViewSchema.safeParse(parsed)
    return result.success ? result.data : null
  } catch {
    return null
  }
}

/** One deduplicated L1 finding ready to persist. */
export interface L1ReviewIssueInput extends L1IssuePayload {
  dedupKey: string
}

/** Atomic completion of one L1 review attempt (CAS + issue replacement). */
export interface CompleteL1ReviewInput {
  runId: string
  chapterId: string
  revisionId: string
  /** Exact revision text the model reviewed; a mismatch aborts the write. */
  expectedContent: string
  issues: readonly L1ReviewIssueInput[]
  inputTokens: number
  outputTokens: number
}

/** Failure bookkeeping for one L1 review attempt, keeping spent tokens. */
export interface FailL1ReviewRunInput {
  runId: string
  error: string
  inputTokens: number
  outputTokens: number
  status?: 'error' | 'cancelled'
}

/** Routing metadata a dismissal needs before it may write. */
export interface ReviewIssueRef {
  issueId: string
  chapterId: string
  revisionId: string | null
  layer: ReviewIssueLayer
  severity: ReviewIssueSeverity
  status: ReviewIssueStatus
}

/** Input for marking one open L0 blocker as an author exception. */
export interface CreateIssueExceptionInput {
  issueId: string
  reason: string
  scope: ConsistencyExceptionScope
}

/** One active exception note injected into chapter generation context. */
export interface ActiveExceptionNote {
  id: string
  reason: string
  scope: ConsistencyExceptionScope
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

/** R17 identity text normalization: trim, collapse whitespace, lowercase. */
function normalizeIdentityText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

/**
 * Semantic identity of one extraction candidate, used to carry an author's
 * accept/reject decision across re-analysis. Quote, confidence, and description
 * are deliberately excluded: the same fact/event/knowledge/foreshadow extracted
 * again from edited prose is still the same decision target.
 */
export function candidateFingerprint(candidate: ExtractionCandidate): string {
  switch (candidate.kind) {
    case 'fact': {
      const data = candidate.data
      return `fact|${data.subjectId}|${data.predicate}|${data.objectId ?? ''}|${data.value ?? ''}`
    }
    case 'event': {
      const data = candidate.data
      const participants = [...data.participantIds].sort().join(',')
      return `event|${normalizeIdentityText(data.title)}|${participants}|${data.locationId ?? ''}`
    }
    case 'knowledge': {
      const data = candidate.data
      const proposition =
        data.propositionText === null ? '' : normalizeIdentityText(data.propositionText)
      return `knowledge|${data.characterId}|${data.targetType}|${data.targetId ?? ''}|${proposition}`
    }
    case 'foreshadow': {
      const data = candidate.data
      return `foreshadow|${data.action}|${normalizeIdentityText(data.title)}`
    }
  }
}

/** A prior author decision that a new extraction batch may inherit. */
interface CarriedCandidateDecision {
  status: 'accepted' | 'rejected'
  resolvedAt: string | null
}

/** Message stored when a project open finds analyses orphaned by a restart. */
export const INTERRUPTED_ANALYSIS_ERROR = '应用重启，分析已中断'

/** Dismissal reason for open L1 issues superseded by a newer chapter review. */
export const L1_REPLACED_RESOLUTION_REASON = '已被新一轮章级审阅替换'

/** Synchronous Drizzle transaction handle shared by the analysis write helpers. */
type AnalysisWriteTransaction = Parameters<
  Parameters<BetterSQLite3Database['transaction']>[0]
>[0]

function toCandidateRow(row: FactCandidateDbRow): CandidateRow {
  let candidate: ExtractionCandidate
  try {
    candidate = ExtractionCandidateSchema.parse({
      kind: row.kind,
      data: row.payloadJson
    })
  } catch {
    // A corrupt payload is an author-facing recovery case, not an internal
    // Zod crash: surface the same typed error Canon commit uses.
    throw new AppError('INVALID_INPUT', '抽取候选数据损坏，请重新分析')
  }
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

/**
 * Effective confidence shown to the author: the wrapper column when present,
 * otherwise the payload's own value. The DB CHECK already bounds the column,
 * but the view contract also requires 0..1, so clamp defensively.
 */
function effectiveConfidence(wrapper: number | null, payload: number): number {
  const value = wrapper ?? payload
  return Math.min(1, Math.max(0, value))
}

/** Rebuilds the `{ kind, data }` union without widening the discriminated row. */
function candidatePayload(row: CandidateRow): ExtractionCandidate {
  switch (row.kind) {
    case 'fact':
      return { kind: 'fact', data: row.data }
    case 'event':
      return { kind: 'event', data: row.data }
    case 'knowledge':
      return { kind: 'knowledge', data: row.data }
    case 'foreshadow':
      return { kind: 'foreshadow', data: row.data }
  }
}

/** Maps a parsed candidate row onto the renderer-facing review view. */
function toCandidateView(row: CandidateRow): CandidateView {
  return {
    id: row.id,
    kind: row.kind,
    payload: candidatePayload(row),
    confidence: effectiveConfidence(row.confidence, row.data.confidence),
    sourceQuote: row.sourceQuote,
    status: row.status,
    createdAt: row.createdAt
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
 * Drafts are not Canon here: candidates start as `pending`, resolution only
 * flips their status, and this repository never writes
 * `facts`/`events`/`knowledge`/`foreshadows`. Canon commit owns ledger
 * application.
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
   * Replaces the revision's working set in one transaction: older pending rows
   * become `rejected`, then this batch is inserted. New rows matching a prior
   * author decision inherit its status and `resolved_at` (R17); everything else
   * starts `pending`, with `kind` and payload (`data`) preserved.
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
   * Returns the analysis panel view for a chapter's current revision (R14):
   * canon for a canon chapter, otherwise the latest draft revision newer than
   * the canon revision, falling back to the canon revision; `null` before any
   * revision exists. Candidate counts cover the latest completed extraction run
   * for that revision (the current working set; older runs are history); issues
   * are the open L0 findings; chapter time comes from the latest extraction
   * run's stats.
   */
  getAnalysis(chapterId: string): ChapterAnalysisView | null {
    const chapter = this.db
      .select({ status: chapters.status, canonRevisionId: chapters.canonRevisionId })
      .from(chapters)
      .where(eq(chapters.id, chapterId))
      .get()
    if (chapter === undefined) {
      return null
    }

    const revision = this.currentRevision(chapterId, chapter.status, chapter.canonRevisionId)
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

    const latestCompletedRun = this.db
      .select({ id: extractionRuns.id })
      .from(extractionRuns)
      .where(
        and(
          eq(extractionRuns.chapterId, chapterId),
          eq(extractionRuns.revisionId, revision.id),
          eq(extractionRuns.status, 'done')
        )
      )
      .orderBy(desc(extractionRuns.startedAt), sql`rowid desc`)
      .limit(1)
      .get()

    const counts = emptyCounts()
    const grouped =
      latestCompletedRun === undefined
        ? []
        : this.db
            .select({ status: factCandidates.status, count: sql<number>`count(*)` })
            .from(factCandidates)
            .where(
              and(
                eq(factCandidates.chapterId, chapterId),
                eq(factCandidates.revisionId, revision.id),
                eq(factCandidates.extractionRunId, latestCompletedRun.id)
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

    const stats = latestRun?.statsJson
    const quality = ExtractionQualitySchema.safeParse(
      stats && typeof stats === 'object' && 'quality' in stats ? stats.quality : undefined
    )
    return {
      chapterId,
      revisionId: revision.id,
      status: revision.analysisStatus,
      extractionRunId: latestRun?.id ?? null,
      ...(revision.analysisStatus === 'ready' && quality.success ? { quality: quality.data } : {}),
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
   * that stops a late analysis from marking a stale body `ready`), replaces
   * prior pending candidates while carrying accepted/rejected decisions
   * forward by semantic fingerprint, inserts the new ones, writes the L0
   * run/issues, completes the extraction run, and marks the revision `ready`.
   * Any failure rolls the whole attempt back, leaving the run for
   * `failAnalysis`.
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

      if (input.summary !== undefined) {
        const changed = tx.update(summaries)
          .set({ content: input.summary, model: input.summaryModel ?? null, updatedAt: now })
          .where(and(
            eq(summaries.scope, 'chapter'),
            eq(summaries.level, 1),
            eq(summaries.targetId, input.chapterId),
            eq(summaries.status, 'draft'),
            eq(summaries.sourceRevisionIdsJson, [input.revisionId])
          )).run()
        if (changed.changes !== 1) throw new AppError('INVALID_INPUT', '草稿摘要已变化，请重新分析')
      }

      const { authorHoldingIds, indexedIds } = this.writeCandidates(
        tx,
        input.runId,
        input.chapterId,
        input.revisionId,
        input.candidates,
        now,
        input.authorHoldings,
        input.indexed
      )
      this.writeL0Run(tx, newId(), input.chapterId, input.revisionId, input.issues, now)

      tx.update(extractionRuns)
        .set({
          status: 'done',
          statsJson: {
            ...input.stats,
            ...(authorHoldingIds.length ? { authorHoldingIds } : {}),
            ...(indexedIds.length ? { indexedIds } : {})
          },
          finishedAt: now,
          error: null
        })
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

  /**
   * Creates one running L1 review run before the provider call so failures and
   * spent tokens stay attributable. Tokens start at zero and are filled in by
   * `completeL1Review`/`failL1Run`.
   */
  startL1Run(input: StartL1ReviewRunInput): string {
    const id = newId()
    const now = nowIso()
    this.db
      .insert(reviewRuns)
      .values({
        id,
        scope: 'chapter',
        targetId: input.chapterId,
        revisionId: input.revisionId,
        layer: 'L1',
        preset: null,
        status: 'running',
        model: input.model,
        promptVersionId: input.promptVersionId,
        inputTokens: 0,
        outputTokens: 0,
        costEstimate: null,
        startedAt: now,
        finishedAt: null,
        error: null,
        createdAt: now,
        contextTrimJson:
          input.contextTrim === undefined ? null : JSON.stringify(input.contextTrim)
      })
      .run()
    return id
  }

  /**
   * Applies one successful L1 review in a single transaction. The revision text
   * must still equal what the model reviewed (the CAS that stops a late review
   * from quoting a superseded body); on mismatch nothing is inserted or closed.
   * Prior open L1 issues for the same chapter+revision are dismissed as
   * replaced, the new issues are inserted open, and the run is completed with
   * the accumulated tokens.
   */
  completeL1Review(input: CompleteL1ReviewInput): void {
    const now = nowIso()
    this.db.transaction((tx) => {
      const revision = tx
        .select({ contentText: chapterRevisions.contentText })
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
      if (revision.contentText !== input.expectedContent) {
        throw new AppError('INVALID_INPUT', '正文已修改，请重新运行章级审阅')
      }

      const run = tx
        .select({
          targetId: reviewRuns.targetId,
          revisionId: reviewRuns.revisionId,
          layer: reviewRuns.layer,
          status: reviewRuns.status
        })
        .from(reviewRuns)
        .where(eq(reviewRuns.id, input.runId))
        .get()
      if (
        run === undefined ||
        run.layer !== 'L1' ||
        run.targetId !== input.chapterId ||
        run.revisionId !== input.revisionId ||
        run.status !== 'running'
      ) {
        throw new AppError('INVALID_INPUT', '审阅任务状态已变化，请重新运行章级审阅')
      }

      const priorRunIds = tx
        .select({ id: reviewRuns.id })
        .from(reviewRuns)
        .where(
          and(
            eq(reviewRuns.layer, 'L1'),
            eq(reviewRuns.targetId, input.chapterId),
            eq(reviewRuns.revisionId, input.revisionId)
          )
        )
        .all()
        .map((row) => row.id)
      if (priorRunIds.length > 0) {
        tx.update(reviewIssues)
          .set({
            status: 'dismissed',
            resolutionReason: L1_REPLACED_RESOLUTION_REASON,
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
              anchorQuote: issue.anchorQuote,
              status: 'open' as const,
              resolutionReason: null,
              dedupKey: issue.dedupKey,
              targetType: null,
              targetId: null,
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
   * Marks an L1 run failed (or cancelled) while keeping the tokens already spent
   * across every provider call, including repair retries.
   */
  failL1Run(input: FailL1ReviewRunInput): void {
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

  /** L0 and L1 runs for one chapter revision, newest first. */
  listReviewRuns(chapterId: string, revisionId: string): ReviewRunView[] {
    return this.db
      .select({
        id: reviewRuns.id,
        layer: reviewRuns.layer,
        status: reviewRuns.status,
        model: reviewRuns.model,
        promptVersionId: reviewRuns.promptVersionId,
        inputTokens: reviewRuns.inputTokens,
        outputTokens: reviewRuns.outputTokens,
        createdAt: reviewRuns.createdAt,
        finishedAt: reviewRuns.finishedAt,
        contextTrimJson: reviewRuns.contextTrimJson
      })
      .from(reviewRuns)
      .where(
        and(
          eq(reviewRuns.targetId, chapterId),
          eq(reviewRuns.revisionId, revisionId),
          inArray(reviewRuns.layer, ['L0', 'L1'])
        )
      )
      .orderBy(desc(reviewRuns.createdAt), sql`review_runs.rowid desc`)
      .all()
      .map(({ contextTrimJson, ...run }) => ({
        ...run,
        contextTrim: parseL1ContextTrim(contextTrimJson)
      }))
  }

  /**
   * Every persisted L0/L1 issue for one chapter revision, all statuses: open
   * findings first, then severity blocker→info, then insertion order.
   * `exceptionId`/`exceptionScope` are resolved from the linked active or
   * revoked exception row, and are null when the issue has never been excepted.
   */
  listReviewIssues(chapterId: string, revisionId: string): ReviewIssueView[] {
    return this.db
      .select({
        id: reviewIssues.id,
        runId: reviewIssues.runId,
        layer: reviewRuns.layer,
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
        createdAt: reviewIssues.createdAt
      })
      .from(reviewIssues)
      .innerJoin(reviewRuns, eq(reviewRuns.id, reviewIssues.runId))
      .leftJoin(
        consistencyExceptions,
        eq(consistencyExceptions.id, reviewIssues.exceptionId)
      )
      .where(
        and(
          eq(reviewRuns.targetId, chapterId),
          eq(reviewRuns.revisionId, revisionId),
          inArray(reviewRuns.layer, ['L0', 'L1'])
        )
      )
      .orderBy(
        sql`CASE ${reviewIssues.status} WHEN 'open' THEN 0 ELSE 1 END`,
        sql`CASE ${reviewIssues.severity} WHEN 'blocker' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END`,
        sql`review_issues.rowid asc`
      )
      .all()
      .map((row) => ({
        id: row.id,
        runId: row.runId,
        layer: row.layer as ReviewIssueLayer,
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
        createdAt: row.createdAt
      }))
  }

  /** Chapter/revision/layer/severity/status routing for one issue, or null. */
  getReviewIssue(issueId: string): ReviewIssueRef | null {
    const row = this.db
      .select({
        id: reviewIssues.id,
        chapterId: reviewRuns.targetId,
        revisionId: reviewRuns.revisionId,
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
      issueId: row.id,
      chapterId: row.chapterId,
      revisionId: row.revisionId,
      layer: row.layer as ReviewIssueLayer,
      severity: row.severity,
      status: row.status
    }
  }

  /** Persists one dismissal; the service owns the open/blocker policy checks. */
  dismissReviewIssue(issueId: string, reason: string): void {
    this.db
      .update(reviewIssues)
      .set({ status: 'dismissed', resolutionReason: reason, updatedAt: nowIso() })
      .where(eq(reviewIssues.id, issueId))
      .run()
  }

  /**
   * Creates one exception for an open issue and marks the issue `exception` in
   * one transaction. The row is bound to an `issue` target; the service owns
   * reason/scope/L0-blocker validation. Returns the new exception id.
   */
  createExceptionForIssue(input: CreateIssueExceptionInput): string {
    const id = newId()
    const now = nowIso()
    this.db.transaction((tx) => {
      const issue = tx
        .select({ id: reviewIssues.id, status: reviewIssues.status })
        .from(reviewIssues)
        .where(eq(reviewIssues.id, input.issueId))
        .get()
      if (issue === undefined) {
        // Foreign-key failure would surface as SQLITE_CONSTRAINT; keep the
        // repository's failure typed instead.
        throw new AppError('NOT_FOUND', '问题不存在')
      }
      if (issue.status !== 'open') {
        throw new AppError('INVALID_INPUT', '只能处理未处理的问题')
      }

      tx.insert(consistencyExceptions)
        .values({
          id,
          targetType: 'issue',
          targetId: input.issueId,
          reason: input.reason,
          scope: input.scope,
          createdBy: 'user',
          createdAt: now,
          revokedAt: null
        })
        .run()
      const updated = tx
        .update(reviewIssues)
        .set({
          status: 'exception',
          exceptionId: id,
          resolutionReason: input.reason,
          updatedAt: now
        })
        .where(and(eq(reviewIssues.id, input.issueId), eq(reviewIssues.status, 'open')))
        .run()
      if (updated.changes === 0) {
        throw new AppError('INVALID_INPUT', '只能处理未处理的问题')
      }
    })
    return id
  }

  /**
   * Revokes one exception and reopens every issue it covers (`open`, clearing
   * `exception_id` and `resolution_reason`) in one transaction. Returns the
   * linked issue run's chapter id so the caller can rebuild its review view.
   */
  revokeException(exceptionId: string): { chapterId: string } {
    const now = nowIso()
    return this.db.transaction((tx) => {
      const exception = tx
        .select({
          id: consistencyExceptions.id,
          targetType: consistencyExceptions.targetType,
          targetId: consistencyExceptions.targetId,
          revokedAt: consistencyExceptions.revokedAt
        })
        .from(consistencyExceptions)
        .where(eq(consistencyExceptions.id, exceptionId))
        .get()
      if (exception === undefined) {
        throw new AppError('NOT_FOUND', '例外不存在')
      }
      if (exception.revokedAt !== null) {
        throw new AppError('INVALID_INPUT', '例外已撤销')
      }

      const linked = tx
        .select({ id: reviewIssues.id, chapterId: reviewRuns.targetId })
        .from(reviewIssues)
        .innerJoin(reviewRuns, eq(reviewRuns.id, reviewIssues.runId))
        .where(
          and(
            eq(reviewIssues.exceptionId, exceptionId),
            eq(reviewIssues.status, 'exception')
          )
        )
        .all()

      let chapterId: string | undefined = linked[0]?.chapterId
      if (chapterId === undefined && exception.targetType === 'issue') {
        const target = tx
          .select({ chapterId: reviewRuns.targetId })
          .from(reviewIssues)
          .innerJoin(reviewRuns, eq(reviewRuns.id, reviewIssues.runId))
          .where(eq(reviewIssues.id, exception.targetId))
          .get()
        chapterId = target?.chapterId
      }
      if (chapterId === undefined) {
        throw new AppError('NOT_FOUND', '问题不存在')
      }

      tx.update(consistencyExceptions)
        .set({ revokedAt: now })
        .where(eq(consistencyExceptions.id, exceptionId))
        .run()
      if (linked.length > 0) {
        tx.update(reviewIssues)
          .set({
            status: 'open',
            exceptionId: null,
            resolutionReason: null,
            updatedAt: now
          })
          .where(
            and(
              inArray(
                reviewIssues.id,
                linked.map((row) => row.id)
              ),
              eq(reviewIssues.status, 'exception')
            )
          )
          .run()
      }

      return { chapterId }
    })
  }

  /**
   * Active exception notes relevant to one chapter's generation context:
   * book-scoped exceptions apply everywhere, chapter-scoped exceptions apply to
   * the chapter targeted by their issue's run. Revoked rows, orphaned issue
   * links, and scopes without chapter mapping (volume/arc in M5) are excluded.
   */
  listActiveExceptionsForChapter(chapterId: string): ActiveExceptionNote[] {
    return this.db
      .select({
        id: consistencyExceptions.id,
        reason: consistencyExceptions.reason,
        scope: consistencyExceptions.scope
      })
      .from(consistencyExceptions)
      .leftJoin(
        reviewIssues,
        and(
          eq(consistencyExceptions.targetType, 'issue'),
          eq(reviewIssues.id, consistencyExceptions.targetId)
        )
      )
      .leftJoin(reviewRuns, eq(reviewRuns.id, reviewIssues.runId))
      .where(
        and(
          isNull(consistencyExceptions.revokedAt),
          or(
            eq(consistencyExceptions.scope, 'book'),
            and(
              eq(consistencyExceptions.scope, 'chapter'),
              eq(reviewRuns.targetId, chapterId)
            )
          )
        )
      )
      .orderBy(consistencyExceptions.createdAt, sql`consistency_exceptions.rowid asc`)
      .all()
  }

  /**
   * Dedup keys author-dismissed across all L1 revisions of one chapter. New
   * runs skip these keys so a rejected finding is not re-created. System
   * replacement dismissals (`L1_REPLACED_RESOLUTION_REASON`) are excluded: they
   * only close a previous run's copy of a finding, and must stay reportable.
   */
  listDismissedL1Keys(chapterId: string): string[] {
    return this.db
      .select({
        dedupKey: reviewIssues.dedupKey,
        resolutionReason: reviewIssues.resolutionReason
      })
      .from(reviewIssues)
      .innerJoin(reviewRuns, eq(reviewRuns.id, reviewIssues.runId))
      .where(
        and(
          eq(reviewRuns.layer, 'L1'),
          eq(reviewRuns.targetId, chapterId),
          eq(reviewIssues.status, 'dismissed')
        )
      )
      .orderBy(sql`review_issues.rowid asc`)
      .all()
      .flatMap((row) =>
        row.dedupKey !== null && row.resolutionReason !== L1_REPLACED_RESOLUTION_REASON
          ? [row.dedupKey]
          : []
      )
  }

  /** Open blocker L0 issues for one revision, in insertion order. */
  listOpenBlockers(chapterId: string, revisionId: string): L0Issue[] {
    return this.openL0Issues(chapterId, revisionId, true)
  }

  /**
   * Candidates of the latest completed extraction run for the chapter's current
   * revision, newest first. Older runs are decision history and are not listed;
   * a revision without a completed run yields `[]`. The current revision is
   * canon for a canon chapter, otherwise the latest draft revision newer than
   * the canon revision (falling back to the canon revision); a supplied
   * `revisionId` must match it. Resolution itself is draft-only and enforced by
   * `acceptCandidate`/`rejectCandidate`.
   */
  listCandidates(chapterId: string, revisionId?: string): CandidateView[] {
    const chapter = this.db
      .select({ status: chapters.status, canonRevisionId: chapters.canonRevisionId })
      .from(chapters)
      .where(eq(chapters.id, chapterId))
      .get()
    if (chapter === undefined) {
      throw new AppError('NOT_FOUND', '章节不存在')
    }

    const current = this.currentRevision(chapterId, chapter.status, chapter.canonRevisionId)
    if (revisionId !== undefined && (current === undefined || current.id !== revisionId)) {
      const requested = this.db
        .select({ chapterId: chapterRevisions.chapterId })
        .from(chapterRevisions)
        .where(eq(chapterRevisions.id, revisionId))
        .get()
      if (requested === undefined) {
        throw new AppError('NOT_FOUND', '版本不存在')
      }
      if (requested.chapterId !== chapterId) {
        throw new AppError('INVALID_INPUT', '版本不属于该章节')
      }
      throw new AppError('INVALID_INPUT', '只能查看当前版本的候选')
    }
    if (current === undefined) {
      return []
    }

    const latestRun = this.latestCompletedRunId(chapterId, current.id)
    if (latestRun === undefined) {
      return []
    }

    const stats = this.db.select({ json: extractionRuns.statsJson }).from(extractionRuns)
      .where(eq(extractionRuns.id, latestRun)).get()?.json
    const indexed = new Set(stats && typeof stats === 'object' && 'indexedIds' in stats &&
      Array.isArray(stats.indexedIds) ? stats.indexedIds : [])
    return this.db
      .select()
      .from(factCandidates)
      .where(
        and(
          eq(factCandidates.chapterId, chapterId),
          eq(factCandidates.revisionId, current.id),
          eq(factCandidates.extractionRunId, latestRun)
        )
      )
      // Rows written in one batch share `created_at`, so insertion order is
      // reversed as the deterministic tie-break.
      .orderBy(desc(factCandidates.createdAt), sql`fact_candidates.rowid desc`)
      .all()
      .map(toCandidateRow)
      .map(toCandidateView)
      .map((row) => indexed.has(row.id) ? { ...row, indexed: true } : row)
  }

  /**
   * Chapter/revision a candidate belongs to, so a caller can rebuild that
   * chapter's combined view after resolving it. Resolution rules themselves
   * stay in `acceptCandidate`/`rejectCandidate`.
   */
  getCandidateScope(candidateId: string): { chapterId: string; revisionId: string } {
    const row = this.db
      .select({
        chapterId: factCandidates.chapterId,
        revisionId: factCandidates.revisionId
      })
      .from(factCandidates)
      .where(eq(factCandidates.id, candidateId))
      .get()
    if (row === undefined) {
      throw new AppError('NOT_FOUND', '候选不存在')
    }
    return { chapterId: row.chapterId, revisionId: row.revisionId }
  }

  /**
   * Accepts one candidate so Canon commit applies it even below the 0.8
   * auto-accept threshold. Only candidates of the chapter's current draft
   * revision and its latest completed extraction run may be resolved; a canon
   * candidate is deferred to M5. Repeating the same resolution is idempotent,
   * and a resolved draft candidate can still be flipped (R18).
   */
  acceptCandidate(candidateId: string): CandidateView {
    return this.resolveCandidate(candidateId, 'accepted')
  }

  /** Rejects one current-draft candidate; commit never applies it. */
  rejectCandidate(candidateId: string): CandidateView {
    return this.resolveCandidate(candidateId, 'rejected')
  }

  /** Shared accept/reject path: draft/current-run gates, then status write. */
  private resolveCandidate(
    candidateId: string,
    status: 'accepted' | 'rejected'
  ): CandidateView {
    return this.db.transaction((tx) => {
      const row = tx
        .select()
        .from(factCandidates)
        .where(eq(factCandidates.id, candidateId))
        .get()
      if (row === undefined) {
        throw new AppError('NOT_FOUND', '候选不存在')
      }

      const chapter = tx
        .select({ status: chapters.status, canonRevisionId: chapters.canonRevisionId })
        .from(chapters)
        .where(eq(chapters.id, row.chapterId))
        .get()
      if (chapter === undefined) {
        throw new AppError('NOT_FOUND', '章节不存在')
      }
      if (chapter.status === 'canon') {
        throw new AppError(
          'INVALID_INPUT',
          '已定稿章节的候选暂不能处理，请在「事实」页纠正已入账事实'
        )
      }

      const revision = tx
        .select({ status: chapterRevisions.status })
        .from(chapterRevisions)
        .where(eq(chapterRevisions.id, row.revisionId))
        .get()
      if (revision === undefined) {
        throw new AppError('NOT_FOUND', '版本不存在')
      }
      if (revision.status !== 'draft') {
        throw new AppError(
          'INVALID_INPUT',
          '已定稿章节的候选暂不能处理，请在「事实」页纠正已入账事实'
        )
      }

      // Re-analysis creates a new draft revision; candidates from an older
      // draft must not be resolved because commit only applies the current one.
      // Under R14 a revision branch must be newer than the canon revision, so
      // leftover drafts at or below the canon revision number are ignored.
      const canonRevision =
        chapter.canonRevisionId === null
          ? undefined
          : tx
              .select({ revisionNo: chapterRevisions.revisionNo })
              .from(chapterRevisions)
              .where(
                and(
                  eq(chapterRevisions.id, chapter.canonRevisionId),
                  eq(chapterRevisions.chapterId, row.chapterId)
                )
              )
              .get()
      const draftConditions = [
        eq(chapterRevisions.chapterId, row.chapterId),
        eq(chapterRevisions.status, 'draft')
      ]
      if (canonRevision !== undefined) {
        draftConditions.push(gt(chapterRevisions.revisionNo, canonRevision.revisionNo))
      }
      const currentDraft = tx
        .select({ id: chapterRevisions.id })
        .from(chapterRevisions)
        .where(and(...draftConditions))
        .orderBy(desc(chapterRevisions.revisionNo))
        .limit(1)
        .get()
      if (currentDraft === undefined || currentDraft.id !== row.revisionId) {
        throw new AppError('INVALID_INPUT', '只能处理当前草稿版本的候选')
      }

      // Only the latest completed batch is the revision's working set; resolving
      // a row from an older run would be invisible to commit and misleading.
      const latestRun = tx
        .select({ id: extractionRuns.id })
        .from(extractionRuns)
        .where(
          and(
            eq(extractionRuns.chapterId, row.chapterId),
            eq(extractionRuns.revisionId, row.revisionId),
            eq(extractionRuns.status, 'done')
          )
        )
        .orderBy(desc(extractionRuns.startedAt), sql`extraction_runs.rowid desc`)
        .limit(1)
        .get()
      if (latestRun === undefined || latestRun.id !== row.extractionRunId) {
        throw new AppError('INVALID_INPUT', '只能处理当前抽取批次的候选')
      }

      // Validate the payload before any write so a corrupt row stays unchanged.
      const candidate = toCandidateRow(row)
      if (row.status === status) {
        return toCandidateView(candidate)
      }
      if (row.status === 'merged') {
        throw new AppError('INVALID_INPUT', '候选已合并，无法更改')
      }

      const now = nowIso()
      tx.update(factCandidates)
        .set({ status, resolvedAt: now })
        .where(eq(factCandidates.id, candidateId))
        .run()
      const updated = tx
        .select()
        .from(factCandidates)
        .where(eq(factCandidates.id, candidateId))
        .get()
      if (updated === undefined) {
        throw new AppError('NOT_FOUND', '候选不存在')
      }
      return toCandidateView(toCandidateRow(updated))
    })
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

  /**
   * Replaces the revision's working set: prior pending rows become `rejected`,
   * and every new row inherits a matching author decision by semantic
   * fingerprint (R17). Only the prior working set (the latest completed run)
   * is consulted: rows auto-rejected when an even older batch was superseded
   * are not author decisions and must not seed a rejection (R19). Prior
   * resolved rows stay as history. A decision is dropped when the new
   * extraction no longer contains an equivalent candidate, because the
   * candidate it described no longer exists.
   */
  private writeCandidates(
    tx: AnalysisWriteTransaction,
    runId: string,
    chapterId: string,
    revisionId: string,
    candidates: readonly ExtractionCandidate[],
    now: string,
    authorHoldings?: ReadonlySet<ExtractionCandidate>,
    indexed?: ReadonlySet<ExtractionCandidate>
  ): { authorHoldingIds: string[]; indexedIds: string[] } {
    // The working set is the latest completed run for this revision. The run
    // being written here is still `running`, so it cannot match itself.
    const priorWorkingRun = tx
      .select({ id: extractionRuns.id })
      .from(extractionRuns)
      .where(
        and(
          eq(extractionRuns.chapterId, chapterId),
          eq(extractionRuns.revisionId, revisionId),
          eq(extractionRuns.status, 'done')
        )
      )
      .orderBy(desc(extractionRuns.startedAt), sql`extraction_runs.rowid desc`)
      .limit(1)
      .get()

    // Capture author decisions before superseding prior pending rows; pending
    // rows are not decisions and must not carry a `rejected` status forward.
    const priorResolved =
      priorWorkingRun === undefined
        ? []
        : tx
            .select({
              kind: factCandidates.kind,
              payloadJson: factCandidates.payloadJson,
              status: factCandidates.status,
              resolvedAt: factCandidates.resolvedAt
            })
            .from(factCandidates)
            .where(
              and(
                eq(factCandidates.chapterId, chapterId),
                eq(factCandidates.revisionId, revisionId),
                eq(factCandidates.extractionRunId, priorWorkingRun.id),
                inArray(factCandidates.status, ['accepted', 'rejected'])
              )
            )
            // Latest prior decision wins when the same fingerprint was
            // resolved multiple times; NULL resolved_at sorts first, then
            // insertion order.
            .orderBy(factCandidates.resolvedAt, sql`fact_candidates.rowid asc`)
            .all()
    const decisions = new Map<string, CarriedCandidateDecision>()
    for (const row of priorResolved) {
      if (row.status !== 'accepted' && row.status !== 'rejected') {
        continue
      }
      // Corrupt history is ignored rather than blocking a fresh analysis.
      const parsed = ExtractionCandidateSchema.safeParse({
        kind: row.kind,
        data: row.payloadJson
      })
      if (!parsed.success) {
        continue
      }
      decisions.set(candidateFingerprint(parsed.data), {
        status: row.status,
        resolvedAt: row.resolvedAt
      })
    }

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

    const authorHoldingIds: string[] = []
    const indexedIds: string[] = []
    if (candidates.length === 0) return { authorHoldingIds, indexedIds }

    tx.insert(factCandidates)
      .values(
        candidates.map((candidate) => {
          const decision = decisions.get(candidateFingerprint(candidate))
          const id = newId()
          if (indexed?.has(candidate)) indexedIds.push(id)
          if (authorHoldings?.has(candidate)) authorHoldingIds.push(id)
          return {
            id,
            extractionRunId: runId,
            chapterId,
            revisionId,
            kind: candidate.kind,
            payloadJson: candidate.data,
            confidence: candidate.data.confidence,
            sourceQuote: candidate.data.quote,
            status: decision?.status ?? ('pending' as const),
            createdAt: now,
            resolvedAt: decision?.resolvedAt ?? null
          }
        })
      )
      .run()
    return { authorHoldingIds, indexedIds }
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
      // Active author exceptions are scoped to the chapter, not one run or
      // revision: carry them forward onto matching new issues by dedup key so
      // re-analysis neither loses the exception nor duplicates it. Ordered by
      // rowid, a later active exception wins for duplicate dedup keys.
      const priorActiveExceptions = tx
        .select({
          dedupKey: reviewIssues.dedupKey,
          exceptionId: reviewIssues.exceptionId,
          reason: consistencyExceptions.reason
        })
        .from(reviewIssues)
        .innerJoin(reviewRuns, eq(reviewRuns.id, reviewIssues.runId))
        .innerJoin(
          consistencyExceptions,
          eq(consistencyExceptions.id, reviewIssues.exceptionId)
        )
        .where(
          and(
            eq(reviewRuns.layer, 'L0'),
            eq(reviewRuns.targetId, chapterId),
            eq(reviewIssues.status, 'exception'),
            isNotNull(reviewIssues.exceptionId),
            isNull(consistencyExceptions.revokedAt)
          )
        )
        .orderBy(sql`review_issues.rowid asc`)
        .all()
      const carriedExceptions = new Map<
        string,
        { exceptionId: string; reason: string }
      >()
      for (const prior of priorActiveExceptions) {
        if (prior.dedupKey === null || prior.exceptionId === null) {
          continue
        }
        carriedExceptions.set(prior.dedupKey, {
          exceptionId: prior.exceptionId,
          reason: prior.reason
        })
      }

      tx.insert(reviewIssues)
        .values(
          issues.map((issue) => {
            const carried = carriedExceptions.get(issue.dedupKey)
            return {
              id: newId(),
              runId,
              severity: issue.severity,
              category: issue.category,
              title: issue.title,
              description: issue.description,
              suggestion: issue.suggestion,
              anchorQuote: issue.anchorQuote,
              status: carried === undefined ? ('open' as const) : ('exception' as const),
              exceptionId: carried?.exceptionId ?? null,
              resolutionReason: carried?.reason ?? null,
              dedupKey: issue.dedupKey,
              targetType: issue.targetType,
              targetId: issue.targetId,
              createdAt: now,
              updatedAt: now
            }
          })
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

  /**
   * Id of the latest completed extraction run for one chapter revision. Only
   * this run's candidates form the revision's working set; older runs remain as
   * decision history but are neither listed nor applied.
   */
  private latestCompletedRunId(
    chapterId: string,
    revisionId: string
  ): string | undefined {
    return this.db
      .select({ id: extractionRuns.id })
      .from(extractionRuns)
      .where(
        and(
          eq(extractionRuns.chapterId, chapterId),
          eq(extractionRuns.revisionId, revisionId),
          eq(extractionRuns.status, 'done')
        )
      )
      .orderBy(desc(extractionRuns.startedAt), sql`extraction_runs.rowid desc`)
      .limit(1)
      .get()?.id
  }

  /**
   * Current revision (R14): a canon chapter exposes its canon revision. A
   * drafting/planned chapter exposes the latest draft revision newer than the
   * canon revision, falling back to the canon revision; leftover drafts at or
   * below the canon revision number are ignored. Without a canon revision the
   * latest draft revision is current.
   */
  private currentRevision(
    chapterId: string,
    chapterStatus: ChapterStatus,
    canonRevisionId: string | null
  ): { id: string; analysisStatus: AnalysisStatus } | undefined {
    const canonRevision =
      canonRevisionId === null
        ? undefined
        : this.db
            .select({
              id: chapterRevisions.id,
              revisionNo: chapterRevisions.revisionNo,
              analysisStatus: chapterRevisions.analysisStatus
            })
            .from(chapterRevisions)
            .where(
              and(
                eq(chapterRevisions.id, canonRevisionId),
                eq(chapterRevisions.chapterId, chapterId)
              )
            )
            .get()

    if (chapterStatus === 'canon' && canonRevisionId !== null) {
      return canonRevision
    }

    const conditions = [
      eq(chapterRevisions.chapterId, chapterId),
      eq(chapterRevisions.status, 'draft')
    ]
    if (canonRevision !== undefined) {
      conditions.push(gt(chapterRevisions.revisionNo, canonRevision.revisionNo))
    }
    const draft = this.db
      .select({ id: chapterRevisions.id, analysisStatus: chapterRevisions.analysisStatus })
      .from(chapterRevisions)
      .where(and(...conditions))
      .orderBy(desc(chapterRevisions.revisionNo))
      .limit(1)
      .get()
    return draft ?? canonRevision
  }
}
