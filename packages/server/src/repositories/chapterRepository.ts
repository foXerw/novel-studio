import {
  AppError,
  ChapterContextPreviewSchema,
  ChapterTimeSchema,
  countCharacters,
  ExtractionCandidateSchema,
  newId,
  nowIso,
  type CandidateStatus,
  type ChapterContextPreview,
  type ChapterDraft,
  type ChapterListItem,
  type ChapterRevisionSource,
  type ChapterRevisionView,
  type ChapterStatus,
  type ChapterTime,
  type ChapterUpdateSummaryInput,
  type ChapterView,
  type ExtractedEvent,
  type ExtractedFact,
  type ExtractedForeshadow,
  type ExtractedKnowledge,
  type ExtractionCandidate,
  type PlanItemStatus,
  type PlanLevel
} from '@novel-studio/core'
import { and, asc, desc, eq, gt, inArray, lt, ne, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { alias } from 'drizzle-orm/sqlite-core'
import {
  auditLog,
  chapters,
  chapterRevisions,
  events,
  extractionRuns,
  factCandidates,
  factReveals,
  facts,
  foreshadows,
  foreshadowLinks,
  knowledge,
  planItems,
  project,
  reviewIssues,
  reviewRuns,
  summaries,
  volumes
} from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'
import {
  analyzeChapterImpact,
  factSemanticKey,
  type FactSnapshot
} from '../services/impactAnalysis'
import {
  insertChangeSetInTx,
  loadImpactSnapshot,
  loadLostForeshadowPayoffs,
  markChapterImpactsAppliedInTx,
  rebuildRuleDependenciesInTx
} from './impactRepository'

/** Source metadata recorded on every generated draft revision. */
export interface ChapterDraftMeta {
  model: string | null
  promptVersionId: string | null
  source: ChapterRevisionSource
  /** Exact budgeted context preview the prompt was built from, when known. */
  contextJson?: string | null
}

/** One active chapter summary in narrative order, used by generation context. */
export interface RecentChapterSummary {
  chapterId: string
  chapterOrder: number
  chapterTitle: string
  content: string
}

/**
 * Stored story-time span of one chapter. Both bounds stay null until a Canon
 * commit records the extraction's `chapterTime`.
 */
export interface ChapterStoryTime {
  startTick: number | null
  endTick: number | null
}

type ChapterRevisionRow = typeof chapterRevisions.$inferSelect

/** Only candidates at or above this confidence reach the Canon ledger. */
const COMMIT_HIGH_CONFIDENCE = 0.8

/** Synchronous Drizzle transaction handle shared by the commit write helpers. */
type CommitTransaction = Parameters<Parameters<BetterSQLite3Database['transaction']>[0]>[0]

/** Candidate status counts rewritten into `extraction_runs.stats_json`. */
interface AppliedCandidateCounts {
  applied: number
  total: number
  pending: number
  accepted: number
  rejected: number
}

/** One parsed extraction candidate row loaded before a Canon commit. */
interface CommitCandidateEntry {
  id: string
  status: CandidateStatus
  /** Null only for rejected rows, which are never parsed or applied. */
  candidate: ExtractionCandidate | null
  effectiveConfidence: number
  applied: boolean
}

/** One new fact inserted by `applyCommitCandidates`. */
interface AppliedFactCommit {
  factId: string
  data: ExtractedFact
  confidence: number
}

interface ApplyCandidatesResult {
  counts: AppliedCandidateCounts
  newFacts: AppliedFactCommit[]
}

function isHighConfidence(confidence: number | null): confidence is number {
  return confidence !== null && confidence >= COMMIT_HIGH_CONFIDENCE
}

/** Foreshadow titles match across chapters exactly like the L0 rules. */
function normalizeForeshadowTitle(title: string): string {
  return title.trim().toLocaleLowerCase('zh-CN')
}

/** Decodes a `value_json` payload; raw non-JSON text is kept verbatim. */
function decodeFactValue(valueJson: string | null): string | null {
  if (valueJson === null) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(valueJson)
    return typeof parsed === 'string' ? parsed : valueJson
  } catch {
    return valueJson
  }
}

/** Reads `stats_json.chapterTime`, tolerating absent or malformed payloads. */
function readChapterTime(statsJson: unknown): ChapterTime | null {
  if (typeof statsJson !== 'object' || statsJson === null) {
    return null
  }
  const parsed = ChapterTimeSchema.safeParse((statsJson as { chapterTime?: unknown }).chapterTime)
  return parsed.success ? parsed.data : null
}

/** Maps a persisted revision row onto the renderer-facing view. */
function toRevisionView(row: ChapterRevisionRow): ChapterRevisionView {
  return {
    id: row.id,
    chapterId: row.chapterId,
    revisionNo: row.revisionNo,
    parentRevisionId: row.parentRevisionId,
    rootRevisionId: row.rootRevisionId,
    content: row.contentText,
    format: row.format,
    source: row.source,
    model: row.model,
    promptVersionId: row.promptVersionId,
    status: row.status,
    wordCount: row.wordCount,
    diffSummary: row.diffSummary,
    analysisStatus: row.analysisStatus,
    analysisError: row.analysisError,
    createdAt: row.createdAt,
    approvedAt: row.approvedAt
  }
}

/** Approved volume/chapter plan row enriched with its parent's plan metadata. */
interface ApprovedPlanItem {
  id: string
  parentId: string | null
  level: PlanLevel
  order: number
  title: string
  summary: string | null
  beatsJson: string[] | null
  parentLevel: PlanLevel | null
  parentStatus: PlanItemStatus | null
  parentOrder: number | null
}

/**
 * Reads and writes the M2 chapter tree. `materializeFromPlan` mirrors approved
 * volume/chapter plan items into `volumes`/`chapters`; `list`/`get` hydrate the
 * studio views; `createDraft`/`updateDraft` persist generated drafts and
 * autosaves; `commit` atomically promotes a draft revision and its staged
 * summary to canon, applying its analyzed candidates; `listRecentSummaries`/
 * `previousCanonContent` feed generation context.
 */
export class ChapterRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  /**
   * Inserts `volumes`/`chapters` rows for approved volume/chapter plan items and
   * returns the number of inserted rows. Ids mirror the plan item ids, chapter
   * order is dense (volume order, then plan-item order), and
   * `ON CONFLICT DO NOTHING` makes the call idempotent: existing rows are never
   * updated or deleted. A chapter whose parent is not an approved volume gets a
   * null `volume_id`.
   */
  materializeFromPlan(): number {
    const now = nowIso()
    const parentPlanItems = alias(planItems, 'parent_plan_items')
    const approvedItems: ApprovedPlanItem[] = this.db
      .select({
        id: planItems.id,
        parentId: planItems.parentId,
        level: planItems.level,
        order: planItems.order,
        title: planItems.title,
        summary: planItems.summary,
        beatsJson: planItems.beatsJson,
        parentLevel: parentPlanItems.level,
        parentStatus: parentPlanItems.status,
        parentOrder: parentPlanItems.order
      })
      .from(planItems)
      .leftJoin(parentPlanItems, eq(parentPlanItems.id, planItems.parentId))
      .where(and(eq(planItems.status, 'approved'), inArray(planItems.level, ['volume', 'chapter'])))
      .orderBy(asc(planItems.order), asc(planItems.createdAt), asc(planItems.id))
      .all()

    const volumeItems = approvedItems.filter((item) => item.level === 'volume')
    // `Array.prototype.sort` is stable, so rows sharing a volume and plan order
    // keep their deterministic query (created_at, id) order.
    const chapterItems = approvedItems
      .filter((item) => item.level === 'chapter')
      .sort((left, right) => {
        const leftVolumeOrder = left.parentOrder ?? left.order
        const rightVolumeOrder = right.parentOrder ?? right.order
        if (leftVolumeOrder !== rightVolumeOrder) {
          return leftVolumeOrder - rightVolumeOrder
        }
        return left.order - right.order
      })

    return this.db.transaction((tx) => {
      let inserted = 0

      for (const item of volumeItems) {
        inserted += tx
          .insert(volumes)
          .values({
            id: item.id,
            arcId: null,
            title: item.title,
            // Volume order comes from the plan item order.
            order: item.order,
            summary: item.summary,
            status: 'planned',
            createdAt: now,
            updatedAt: now
          })
          .onConflictDoNothing()
          .run().changes
      }

      // Only reference volumes that actually exist; a chapter whose parent was
      // not approved (or whose volume insert conflicted) gets a null volume_id.
      const materializedVolumeIds = new Set(
        tx
          .select({ id: volumes.id })
          .from(volumes)
          .all()
          .map((row) => row.id)
      )

      chapterItems.forEach((item, index) => {
        const volumeId =
          item.parentId !== null &&
          item.parentLevel === 'volume' &&
          item.parentStatus === 'approved' &&
          materializedVolumeIds.has(item.parentId)
            ? item.parentId
            : null
        inserted += tx
          .insert(chapters)
          .values({
            id: item.id,
            volumeId,
            arcId: null,
            // Chapter order is globally dense: volume order then plan-item order.
            order: index + 1,
            title: item.title,
            status: 'planned',
            canonRevisionId: null,
            consistencyStatus: 'ok',
            staleSince: null,
            verifiedLedgerVersion: 0,
            povEntityId: null,
            narratorType: 'limited',
            storyTimeStartTick: null,
            storyTimeEndTick: null,
            storyTimeLabel: null,
            targetWordCount: null,
            wordCount: 0,
            summaryId: null,
            createdAt: now,
            updatedAt: now
          })
          .onConflictDoNothing()
          .run().changes
      })

      return inserted
    })
  }

  /** Append at the book's tail only. Never reindex an existing chapter or reopen its plan. */
  appendChapter(title: string, summary: string): void {
    const now = nowIso()
    const id = newId()
    this.db.transaction((tx) => {
      const volume = tx.select({ id: volumes.id }).from(volumes)
        .orderBy(desc(volumes.order)).limit(1).get()
      const parentId = volume?.id ?? null
      const last = tx.select({ order: chapters.order }).from(chapters)
        .orderBy(desc(chapters.order)).limit(1).get()
      const sibling = tx.select({ order: planItems.order }).from(planItems)
        .where(parentId ? eq(planItems.parentId, parentId) : sql`${planItems.parentId} IS NULL`)
        .orderBy(desc(planItems.order)).limit(1).get()

      const order = (last?.order ?? 0) + 1
      tx.insert(planItems).values({
        id, parentId, level: 'chapter', order: (sibling?.order ?? -1) + 1,
        title, summary, beatsJson: [], status: 'approved', source: 'user',
        approvedAt: now, createdAt: now, updatedAt: now
      }).run()
      tx.insert(chapters).values({
        id, volumeId: parentId, order, title, verifiedLedgerVersion: 0,
        createdAt: now, updatedAt: now
      }).run()
      tx.insert(auditLog).values({
        id: newId(), entityType: 'plan', entityId: id, action: 'approve', actor: 'user',
        afterJson: JSON.stringify({ title, order, parentId }), createdAt: now
      }).run()
    })
  }

  /** Returns the chapter tree in narrative order, with its volume title. */
  list(): ChapterListItem[] {
    return this.db
      .select({
        id: chapters.id,
        volumeId: chapters.volumeId,
        volumeTitle: volumes.title,
        order: chapters.order,
        title: chapters.title,
        status: chapters.status,
        wordCount: chapters.wordCount
      })
      .from(chapters)
      .leftJoin(volumes, eq(chapters.volumeId, volumes.id))
      .orderBy(asc(chapters.order))
      .all()
  }

  /**
   * Returns one hydrated chapter: its header state, the approved plan item's
   * beats, its volume title, and the current revision/summary. A canon chapter
   * exposes its canon revision and active summary; a drafting/planned chapter
   * exposes its latest draft revision newer than the canon revision (falling
   * back to the canon revision) and reads the staged draft summary for a draft
   * current revision.
   */
  get(chapterId: string): ChapterView {
    const row = this.db
      .select({
        id: chapters.id,
        volumeId: chapters.volumeId,
        volumeTitle: volumes.title,
        arcId: chapters.arcId,
        order: chapters.order,
        title: chapters.title,
        status: chapters.status,
        canonRevisionId: chapters.canonRevisionId,
        consistencyStatus: chapters.consistencyStatus,
        staleSince: chapters.staleSince,
        verifiedLedgerVersion: chapters.verifiedLedgerVersion,
        povEntityId: chapters.povEntityId,
        narratorType: chapters.narratorType,
        storyTimeStartTick: chapters.storyTimeStartTick,
        storyTimeEndTick: chapters.storyTimeEndTick,
        storyTimeLabel: chapters.storyTimeLabel,
        targetWordCount: chapters.targetWordCount,
        wordCount: chapters.wordCount,
        summaryId: chapters.summaryId,
        createdAt: chapters.createdAt,
        updatedAt: chapters.updatedAt,
        planTitle: planItems.title,
        planSummary: planItems.summary,
        planBeatsJson: planItems.beatsJson
      })
      .from(chapters)
      .leftJoin(volumes, eq(chapters.volumeId, volumes.id))
      .innerJoin(planItems, eq(planItems.id, chapters.id))
      .where(eq(chapters.id, chapterId))
      .get()

    if (row === undefined) {
      throw new AppError('NOT_FOUND', '章节不存在')
    }

    const revisionRow = this.currentRevision(row.id, row.status, row.canonRevisionId)
    const summaryRow =
      revisionRow === undefined
        ? undefined
        : this.currentSummary(row.id, revisionRow.status === 'draft' ? 'draft' : 'active')

    return {
      chapter: {
        id: row.id,
        volumeId: row.volumeId,
        volumeTitle: row.volumeTitle,
        arcId: row.arcId,
        order: row.order,
        title: row.title,
        status: row.status,
        canonRevisionId: row.canonRevisionId,
        consistencyStatus: row.consistencyStatus,
        staleSince: row.staleSince,
        verifiedLedgerVersion: row.verifiedLedgerVersion,
        povEntityId: row.povEntityId,
        narratorType: row.narratorType,
        storyTimeStartTick: row.storyTimeStartTick,
        storyTimeEndTick: row.storyTimeEndTick,
        storyTimeLabel: row.storyTimeLabel,
        targetWordCount: row.targetWordCount,
        wordCount: row.wordCount,
        summaryId: row.summaryId,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt
      },
      plan: {
        id: row.id,
        title: row.planTitle,
        summary: row.planSummary ?? '',
        beats: row.planBeatsJson ?? []
      },
      revision: revisionRow === undefined ? null : toRevisionView(revisionRow),
      summary: summaryRow || null
    }
  }

  /**
   * Persists one generated draft in a single transaction: allocates the next
   * `revision_no`, roots the revision lineage, inserts the draft revision,
   * supersedes the chapter's prior draft summaries, stages the new draft
   * summary, and marks the chapter `drafting` with the fresh word count. The
   * plan title stays authoritative, so the chapter title is never touched.
   */
  createDraft(chapterId: string, draft: ChapterDraft, meta: ChapterDraftMeta): ChapterView {
    const now = nowIso()
    const revisionId = newId()
    const wordCount = countCharacters(draft.content)

    this.db.transaction((tx) => {
      const chapter = tx
        .select({ id: chapters.id, status: chapters.status })
        .from(chapters)
        .where(eq(chapters.id, chapterId))
        .get()
      if (chapter === undefined) {
        throw new AppError('NOT_FOUND', '章节不存在')
      }
      // A provider call may resolve after the author committed the chapter.
      // Re-check canon inside the write transaction so a late generation cannot
      // un-canonize committed content.
      if (chapter.status === 'canon') {
        throw new AppError('INVALID_INPUT', '已定稿章节不能重新生成')
      }

      const latest = tx
        .select({
          id: chapterRevisions.id,
          revisionNo: chapterRevisions.revisionNo,
          rootRevisionId: chapterRevisions.rootRevisionId
        })
        .from(chapterRevisions)
        .where(eq(chapterRevisions.chapterId, chapterId))
        .orderBy(desc(chapterRevisions.revisionNo))
        .limit(1)
        .get()

      // The first revision roots the lineage; later ones inherit the existing root.
      const rootRevisionId =
        latest === undefined ? revisionId : (latest.rootRevisionId ?? latest.id)

      tx.insert(chapterRevisions)
        .values({
          id: revisionId,
          chapterId,
          revisionNo: latest === undefined ? 1 : latest.revisionNo + 1,
          parentRevisionId: latest?.id ?? null,
          rootRevisionId,
          contentText: draft.content,
          contentJson: null,
          format: 'markdown',
          source: meta.source,
          model: meta.model,
          promptVersionId: meta.promptVersionId,
          contextJson: meta.contextJson ?? null,
          status: 'draft',
          wordCount,
          diffSummary: null,
          analysisStatus: 'none',
          analysisError: null,
          createdAt: now,
          approvedAt: null
        })
        .run()

      tx.update(summaries)
        .set({ status: 'superseded', updatedAt: now })
        .where(
          and(
            eq(summaries.scope, 'chapter'),
            eq(summaries.targetId, chapterId),
            eq(summaries.level, 1),
            eq(summaries.status, 'draft')
          )
        )
        .run()

      tx.insert(summaries)
        .values({
          id: newId(),
          scope: 'chapter',
          targetId: chapterId,
          level: 1,
          content: draft.summary,
          sourceRevisionIdsJson: [revisionId],
          version: 1,
          status: 'draft',
          model: meta.model,
          createdAt: now,
          updatedAt: now
        })
        .run()

      tx.update(chapters)
        .set({ status: 'drafting', wordCount, updatedAt: now })
        .where(eq(chapters.id, chapterId))
        .run()
    })

    return this.get(chapterId)
  }

  /**
   * Starts a revision of a canon chapter. The new draft copies the canon
   * revision's content and word count and stages a draft summary copied from
   * the active chapter summary. The canon revision and active summary remain
   * intact and `canonRevisionId` stays unchanged until the revision is
   * committed, so the draft branch keeps its lineage parent.
   */
  startRevision(chapterId: string): ChapterView {
    return this.createRevisionFromCanon(chapterId)
  }

  /**
   * Starts a canon revision from caller-supplied draft content/summary and
   * revision metadata (used by repair drafts). Preconditions, lineage, summary
   * staging, and chapter state match `startRevision`.
   */
  beginRevision(chapterId: string, draft: ChapterDraft, meta: ChapterDraftMeta): ChapterView {
    return this.createRevisionFromCanon(chapterId, { draft, meta })
  }

  /**
   * Shared canon-revision start: requires a canon chapter with a canon revision,
   * no pending draft revision newer than the canon revision, and an active
   * chapter summary. Leftover drafts at or below the canon revision number do
   * not block a new revision. Copies or accepts the new body/summary, inserts
   * the next draft revision parented to the canon revision, supersedes prior
   * draft summaries, stages a draft summary citing the new revision, and flips
   * the chapter to `drafting` without changing `canon_revision_id`.
   */
  private createRevisionFromCanon(
    chapterId: string,
    generated?: { draft: ChapterDraft; meta: ChapterDraftMeta }
  ): ChapterView {
    const now = nowIso()
    const revisionId = newId()

    this.db.transaction((tx) => {
      const chapter = tx
        .select({
          id: chapters.id,
          status: chapters.status,
          canonRevisionId: chapters.canonRevisionId
        })
        .from(chapters)
        .where(eq(chapters.id, chapterId))
        .get()
      if (chapter === undefined) {
        throw new AppError('NOT_FOUND', '章节不存在')
      }

      const canonRevision =
        chapter.canonRevisionId === null
          ? undefined
          : tx
              .select()
              .from(chapterRevisions)
              .where(
                and(
                  eq(chapterRevisions.id, chapter.canonRevisionId),
                  eq(chapterRevisions.chapterId, chapterId)
                )
              )
              .get()

      // A pending draft belongs to the active branch and must be newer than the
      // canon revision. Leftover drafts at or below the canon revision number
      // are historical and must not block a new revision.
      if (canonRevision !== undefined) {
        const pendingDraft = tx
          .select({ id: chapterRevisions.id })
          .from(chapterRevisions)
          .where(
            and(
              eq(chapterRevisions.chapterId, chapterId),
              eq(chapterRevisions.status, 'draft'),
              gt(chapterRevisions.revisionNo, canonRevision.revisionNo)
            )
          )
          .limit(1)
          .get()
        if (pendingDraft !== undefined) {
          throw new AppError('INVALID_INPUT', '章节已有未定稿的草稿')
        }
      }
      if (chapter.status !== 'canon' || chapter.canonRevisionId === null) {
        throw new AppError('INVALID_INPUT', '只有已定稿章节可以修订')
      }
      if (canonRevision === undefined) {
        throw new AppError('INVALID_INPUT', '只有已定稿章节可以修订')
      }
      const canonRevisionId = chapter.canonRevisionId

      const activeSummary = tx
        .select({ content: summaries.content })
        .from(summaries)
        .where(
          and(
            eq(summaries.scope, 'chapter'),
            eq(summaries.targetId, chapterId),
            eq(summaries.level, 1),
            eq(summaries.status, 'active')
          )
        )
        .orderBy(desc(summaries.createdAt))
        .limit(1)
        .get()
      if (activeSummary === undefined) {
        throw new AppError('INVALID_INPUT', '缺少本章摘要')
      }

      const latest = tx
        .select({ revisionNo: chapterRevisions.revisionNo })
        .from(chapterRevisions)
        .where(eq(chapterRevisions.chapterId, chapterId))
        .orderBy(desc(chapterRevisions.revisionNo))
        .limit(1)
        .get()

      const content = generated?.draft.content ?? canonRevision.contentText
      const summaryContent = generated?.draft.summary ?? activeSummary.content
      const wordCount =
        generated === undefined
          ? canonRevision.wordCount
          : countCharacters(generated.draft.content)
      const meta: ChapterDraftMeta =
        generated?.meta ?? {
          model: null,
          promptVersionId: null,
          source: 'human',
          contextJson: null
        }

      tx.insert(chapterRevisions)
        .values({
          id: revisionId,
          chapterId,
          revisionNo: latest === undefined ? 1 : latest.revisionNo + 1,
          parentRevisionId: canonRevisionId,
          rootRevisionId: canonRevision.rootRevisionId ?? canonRevisionId,
          contentText: content,
          contentJson: null,
          format: 'markdown',
          source: meta.source,
          model: meta.model,
          promptVersionId: meta.promptVersionId,
          contextJson: meta.contextJson ?? null,
          status: 'draft',
          wordCount,
          diffSummary: null,
          analysisStatus: 'none',
          analysisError: null,
          createdAt: now,
          approvedAt: null
        })
        .run()

      tx.update(summaries)
        .set({ status: 'superseded', updatedAt: now })
        .where(
          and(
            eq(summaries.scope, 'chapter'),
            eq(summaries.targetId, chapterId),
            eq(summaries.level, 1),
            eq(summaries.status, 'draft')
          )
        )
        .run()

      tx.insert(summaries)
        .values({
          id: newId(),
          scope: 'chapter',
          targetId: chapterId,
          level: 1,
          content: summaryContent,
          sourceRevisionIdsJson: [revisionId],
          version: 1,
          status: 'draft',
          model: meta.model,
          createdAt: now,
          updatedAt: now
        })
        .run()

      tx.update(chapters)
        .set({ status: 'drafting', wordCount, updatedAt: now })
        .where(eq(chapters.id, chapterId))
        .run()
    })

    return this.get(chapterId)
  }

  /**
   * Lists every revision of a chapter in version order (newest first),
   * including drafts, the current canon, and superseded history.
   */
  listRevisions(chapterId: string): ChapterRevisionView[] {
    const chapter = this.db
      .select({ id: chapters.id })
      .from(chapters)
      .where(eq(chapters.id, chapterId))
      .get()
    if (chapter === undefined) {
      throw new AppError('NOT_FOUND', '章节不存在')
    }
    return this.db
      .select()
      .from(chapterRevisions)
      .where(eq(chapterRevisions.chapterId, chapterId))
      .orderBy(desc(chapterRevisions.revisionNo))
      .all()
      .map(toRevisionView)
  }

  /**
   * Imports parsed manuscript chapters as canon in one transaction. Each item
   * targets a planned chapter with no existing revisions: the body becomes a
   * `human` canon revision 1 (stored byte-exact), a trimmed deterministic
   * summary becomes the active L1 chapter summary, the chapter flips to
   * `canon` with its word count and summary pointer, and a `chapter`/`create`
   * audit row is recorded. Any invalid item rolls the entire batch back.
   */
  importCanonChapters(
    items: readonly { chapterId: string; content: string; summary: string }[]
  ): void {
    const now = nowIso()

    this.db.transaction((tx) => {
      for (const item of items) {
        const chapter = tx
          .select({ id: chapters.id, status: chapters.status })
          .from(chapters)
          .where(eq(chapters.id, item.chapterId))
          .get()
        if (chapter === undefined) {
          throw new AppError('NOT_FOUND', '章节不存在')
        }
        if (chapter.status !== 'planned') {
          throw new AppError('INVALID_INPUT', '只能导入到尚未写入正文的章节')
        }
        const existingRevision = tx
          .select({ id: chapterRevisions.id })
          .from(chapterRevisions)
          .where(eq(chapterRevisions.chapterId, item.chapterId))
          .limit(1)
          .get()
        if (existingRevision !== undefined) {
          throw new AppError('INVALID_INPUT', '只能导入到尚未写入正文的章节')
        }
        if (item.content.trim().length === 0) {
          throw new AppError('INVALID_INPUT', '章节内容不能为空')
        }
        const summaryContent = item.summary.trim()
        if (summaryContent.length === 0) {
          throw new AppError('INVALID_INPUT', '章节摘要不能为空')
        }

        const revisionId = newId()
        const summaryId = newId()
        const wordCount = countCharacters(item.content)

        tx.insert(chapterRevisions)
          .values({
            id: revisionId,
            chapterId: item.chapterId,
            revisionNo: 1,
            parentRevisionId: null,
            rootRevisionId: revisionId,
            contentText: item.content,
            contentJson: null,
            format: 'markdown',
            source: 'human',
            model: null,
            promptVersionId: null,
            contextJson: null,
            status: 'canon',
            wordCount,
            diffSummary: null,
            analysisStatus: 'none',
            analysisError: null,
            createdAt: now,
            approvedAt: now
          })
          .run()

        tx.insert(summaries)
          .values({
            id: summaryId,
            scope: 'chapter',
            targetId: item.chapterId,
            level: 1,
            content: summaryContent,
            sourceRevisionIdsJson: [revisionId],
            version: 1,
            status: 'active',
            model: null,
            createdAt: now,
            updatedAt: now
          })
          .run()

        tx.update(chapters)
          .set({
            status: 'canon',
            canonRevisionId: revisionId,
            wordCount,
            summaryId,
            consistencyStatus: 'ok',
            staleSince: null,
            verifiedLedgerVersion: 0,
            updatedAt: now
          })
          .where(eq(chapters.id, item.chapterId))
          .run()

        tx.insert(auditLog)
          .values({
            id: newId(),
            entityType: 'chapter',
            entityId: item.chapterId,
            action: 'create',
            actor: 'user',
            model: null,
            promptVersionId: null,
            beforeJson: null,
            afterJson: JSON.stringify({ revisionId, summaryId }),
            reason: '导入手稿',
            createdAt: now
          })
          .run()
      }
    })
  }

  /**
   * Stages a rollback draft for a canon chapter from a superseded canon
   * revision. In one transaction it copies the target revision's body, format,
   * and word count into a new draft revision parented to the current canon,
   * stages a draft summary (the newest historical summary citing the target,
   * falling back to the active summary), flips the chapter to `drafting` while
   * keeping `canonRevisionId` and the active summary intact, and records a
   * `chapter`/`rollback` audit row. Analysis and Canon commit follow the normal
   * draft rules, so canon and ledger stay untouched until the author commits.
   */
  rollbackToRevision(chapterId: string, targetRevisionId: string): ChapterView {
    const now = nowIso()

    this.db.transaction((tx) => {
      const chapter = tx
        .select({
          id: chapters.id,
          status: chapters.status,
          canonRevisionId: chapters.canonRevisionId
        })
        .from(chapters)
        .where(eq(chapters.id, chapterId))
        .get()
      if (chapter === undefined) {
        throw new AppError('NOT_FOUND', '章节不存在')
      }
      if (chapter.status !== 'canon' || chapter.canonRevisionId === null) {
        throw new AppError('INVALID_INPUT', '只有已定稿章节可以回滚')
      }
      const canonRevisionId = chapter.canonRevisionId

      const canonRevision = tx
        .select()
        .from(chapterRevisions)
        .where(
          and(
            eq(chapterRevisions.id, canonRevisionId),
            eq(chapterRevisions.chapterId, chapterId)
          )
        )
        .get()
      if (canonRevision === undefined) {
        throw new AppError('INVALID_INPUT', '只有已定稿章节可以回滚')
      }

      // A pending draft belongs to the active branch and must be newer than the
      // canon revision. Leftover drafts at or below the canon revision number
      // are historical and must not block a rollback.
      const pendingDraft = tx
        .select({ id: chapterRevisions.id })
        .from(chapterRevisions)
        .where(
          and(
            eq(chapterRevisions.chapterId, chapterId),
            eq(chapterRevisions.status, 'draft'),
            gt(chapterRevisions.revisionNo, canonRevision.revisionNo)
          )
        )
        .limit(1)
        .get()
      if (pendingDraft !== undefined) {
        throw new AppError('INVALID_INPUT', '章节已有未定稿的草稿')
      }

      const target = tx
        .select()
        .from(chapterRevisions)
        .where(
          and(
            eq(chapterRevisions.id, targetRevisionId),
            eq(chapterRevisions.chapterId, chapterId)
          )
        )
        .get()
      if (target === undefined) {
        throw new AppError('NOT_FOUND', '版本不存在')
      }
      if (target.id === canonRevisionId) {
        throw new AppError('INVALID_INPUT', '目标版本已是当前定稿')
      }
      if (target.status !== 'superseded') {
        throw new AppError('INVALID_INPUT', '只能回滚到历史定稿版本')
      }

      // Historical summaries are preferred: the newest version citing the
      // target revision carries its narrative context. Fall back to the active
      // canon summary when no historical summary references the target.
      const chapterSummaries = tx
        .select({
          content: summaries.content,
          version: summaries.version,
          sourceRevisionIdsJson: summaries.sourceRevisionIdsJson
        })
        .from(summaries)
        .where(
          and(
            eq(summaries.scope, 'chapter'),
            eq(summaries.targetId, chapterId),
            eq(summaries.level, 1)
          )
        )
        .orderBy(desc(summaries.version), desc(summaries.createdAt), desc(summaries.id))
        .all()
      const historicalSummary = chapterSummaries.find(
        (summary) => summary.sourceRevisionIdsJson?.includes(targetRevisionId) === true
      )
      const summaryContent =
        historicalSummary?.content ??
        tx
          .select({ content: summaries.content })
          .from(summaries)
          .where(
            and(
              eq(summaries.scope, 'chapter'),
              eq(summaries.targetId, chapterId),
              eq(summaries.level, 1),
              eq(summaries.status, 'active')
            )
          )
          .orderBy(desc(summaries.createdAt), desc(summaries.id))
          .limit(1)
          .get()?.content
      if (summaryContent === undefined) {
        throw new AppError('INTERNAL', '定稿章节缺少摘要')
      }

      const latest = tx
        .select({ revisionNo: chapterRevisions.revisionNo })
        .from(chapterRevisions)
        .where(eq(chapterRevisions.chapterId, chapterId))
        .orderBy(desc(chapterRevisions.revisionNo))
        .limit(1)
        .get()
      const newRevisionId = newId()
      const newSummaryId = newId()
      const summaryVersion =
        chapterSummaries.reduce((max, summary) => Math.max(max, summary.version), 0) + 1

      tx.insert(chapterRevisions)
        .values({
          id: newRevisionId,
          chapterId,
          revisionNo: latest === undefined ? 1 : latest.revisionNo + 1,
          parentRevisionId: canonRevisionId,
          rootRevisionId: canonRevision.rootRevisionId ?? canonRevision.id,
          contentText: target.contentText,
          contentJson: null,
          format: target.format,
          source: 'human',
          model: null,
          promptVersionId: null,
          contextJson: null,
          status: 'draft',
          wordCount: target.wordCount,
          diffSummary: `回滚自第 ${target.revisionNo} 版`,
          analysisStatus: 'none',
          analysisError: null,
          createdAt: now,
          approvedAt: null
        })
        .run()

      tx.update(summaries)
        .set({ status: 'superseded', updatedAt: now })
        .where(
          and(
            eq(summaries.scope, 'chapter'),
            eq(summaries.targetId, chapterId),
            eq(summaries.level, 1),
            eq(summaries.status, 'draft')
          )
        )
        .run()

      tx.insert(summaries)
        .values({
          id: newSummaryId,
          scope: 'chapter',
          targetId: chapterId,
          level: 1,
          content: summaryContent,
          sourceRevisionIdsJson: [newRevisionId],
          version: summaryVersion,
          status: 'draft',
          model: null,
          createdAt: now,
          updatedAt: now
        })
        .run()

      tx.update(chapters)
        .set({
          status: 'drafting',
          wordCount: target.wordCount,
          summaryId: newSummaryId,
          updatedAt: now
        })
        .where(eq(chapters.id, chapterId))
        .run()

      tx.insert(auditLog)
        .values({
          id: newId(),
          entityType: 'chapter',
          entityId: chapterId,
          action: 'rollback',
          beforeJson: JSON.stringify({
            canonRevisionId,
            canonRevisionNo: canonRevision.revisionNo
          }),
          afterJson: JSON.stringify({
            revisionId: newRevisionId,
            fromRevisionId: targetRevisionId,
            fromRevisionNo: target.revisionNo
          }),
          actor: 'user',
          model: null,
          promptVersionId: null,
          reason: `回滚到第 ${target.revisionNo} 版`,
          createdAt: now
        })
        .run()
    })

    return this.get(chapterId)
  }

  /**
   * Autosaves a draft revision's Markdown body and refreshes the chapter word
   * count. Saving invalidates analysis (`stale`, error cleared) because the
   * extracted quotes and L0 findings no longer describe the text. Canon chapters
   * and non-draft revisions are rejected. An empty staged summary must be
   * regenerated by analysis before it can be promoted.
   */
  updateDraft(chapterId: string, revisionId: string, content: string): ChapterView {
    const now = nowIso()
    const wordCount = countCharacters(content)

    this.db.transaction((tx) => {
      const chapter = tx
        .select({ id: chapters.id, status: chapters.status })
        .from(chapters)
        .where(eq(chapters.id, chapterId))
        .get()
      if (chapter === undefined) {
        throw new AppError('NOT_FOUND', '章节不存在')
      }
      if (chapter.status === 'canon') {
        throw new AppError('INVALID_INPUT', '已定稿章节不能修改')
      }

      const revision = tx
        .select({
          id: chapterRevisions.id,
          chapterId: chapterRevisions.chapterId,
          contentText: chapterRevisions.contentText,
          status: chapterRevisions.status
        })
        .from(chapterRevisions)
        .where(eq(chapterRevisions.id, revisionId))
        .get()
      if (revision === undefined) {
        throw new AppError('NOT_FOUND', '版本不存在')
      }
      if (revision.chapterId !== chapterId) {
        throw new AppError('INVALID_INPUT', '版本不属于该章节')
      }
      if (revision.status !== 'draft') {
        throw new AppError('INVALID_INPUT', '只能修改草稿版本')
      }

      // A close racing an autosave can deliver the same body twice.
      if (revision.contentText === content) return

      // Clear only this revision's staged summary. Keep the previous canon intact.
      tx.update(summaries)
        .set({ content: '', model: null, updatedAt: now })
        .where(and(
          eq(summaries.scope, 'chapter'),
          eq(summaries.level, 1),
          eq(summaries.targetId, chapterId),
          eq(summaries.status, 'draft'),
          eq(summaries.sourceRevisionIdsJson, [revisionId])
        ))
        .run()
      tx.update(chapterRevisions)
        .set({
          contentText: content,
          wordCount,
          // Edited content invalidates any prior analysis; Canon commit re-checks.
          analysisStatus: 'stale',
          analysisError: null
        })
        .where(and(eq(chapterRevisions.id, revisionId), eq(chapterRevisions.status, 'draft')))
        .run()
      tx.update(chapters)
        .set({ wordCount, updatedAt: now })
        .where(eq(chapters.id, chapterId))
        .run()
    })

    return this.get(chapterId)
  }

  /** Correct only the staged summary of the body the author reviewed. */
  updateSummary(input: ChapterUpdateSummaryInput): ChapterView {
    const { chapterId, revisionId, expectedContent, expectedSummary } = input
    const summary = input.summary.trim()
    return this.db.transaction((tx) => {
      const { revision, chapter } = this.get(chapterId)
      if (!summary || chapter.status === 'canon' || revision?.id !== revisionId ||
        revision.status !== 'draft' || revision.analysisStatus !== 'ready' ||
        revision.content !== expectedContent) {
        throw new AppError('INVALID_INPUT', '需要当前草稿的最新分析和非空摘要，请核对正文后再试')
      }
      const now = nowIso()
      const changed = tx.update(summaries)
        .set({ content: summary, model: null, updatedAt: now })
        .where(and(
          eq(summaries.scope, 'chapter'),
          eq(summaries.level, 1),
          eq(summaries.targetId, chapterId),
          eq(summaries.status, 'draft'),
          eq(summaries.sourceRevisionIdsJson, [revisionId]),
          eq(summaries.content, expectedSummary)
        )).run()
      if (changed.changes !== 1) throw new AppError('INVALID_INPUT', '摘要已变化，请重新核对')
      tx.update(chapters).set({ updatedAt: now }).where(eq(chapters.id, chapterId)).run()
      return this.get(chapterId)
    })
  }

  /**
   * Commits one draft revision to canon in a single transaction. The revision
   * must be analysis-`ready` and have no open L0 blocker; the latest completed
   * extraction run then applies its high-confidence and author-accepted
   * candidates (facts/reveals, events, knowledge, foreshadows) and supplies the
   * chapter's story time.
   * The chapter's previous canon revision and active summary are superseded,
   * this revision and its staged summary are promoted, and the project ledger
   * is bumped. Revising an existing canon chapter also replaces its ledger
   * contribution (old facts superseded, events/knowledge/links replaced,
   * foreshadows re-planted/reverted/abandoned), records a chapter change set
   * with deterministic downstream impact items, and marks affected downstream
   * chapters stale; both first and revision commits resolve pending impacts on
   * this chapter, rebuild rule dependencies, and record consistency `ok` with
   * the new verified ledger version. A `chapter`/`approve` audit row is kept,
   * and any failing step rolls the entire transaction back. Superseded rows are
   * kept for history, never deleted.
   */
  commit(chapterId: string, revisionId: string): ChapterView {
    const now = nowIso()

    this.db.transaction((tx) => {
      const chapter = tx
        .select({
          id: chapters.id,
          status: chapters.status,
          order: chapters.order,
          canonRevisionId: chapters.canonRevisionId
        })
        .from(chapters)
        .where(eq(chapters.id, chapterId))
        .get()
      if (chapter === undefined) {
        throw new AppError('NOT_FOUND', '章节不存在')
      }
      if (chapter.status === 'canon') {
        throw new AppError('INVALID_INPUT', '章节已经定稿')
      }

      const revision = tx
        .select({
          id: chapterRevisions.id,
          chapterId: chapterRevisions.chapterId,
          status: chapterRevisions.status,
          wordCount: chapterRevisions.wordCount,
          contentText: chapterRevisions.contentText,
          analysisStatus: chapterRevisions.analysisStatus
        })
        .from(chapterRevisions)
        .where(eq(chapterRevisions.id, revisionId))
        .get()
      if (revision === undefined) {
        throw new AppError('NOT_FOUND', '版本不存在')
      }
      if (revision.chapterId !== chapterId) {
        throw new AppError('INVALID_INPUT', '版本不属于该章节')
      }
      if (revision.status !== 'draft') {
        throw new AppError('INVALID_INPUT', '只能定稿草稿版本')
      }
      // Canon content is non-empty by plan constraint; an empty or whitespace
      // body must fail before any row is mutated because M2 canon is terminal.
      if (revision.contentText.trim().length === 0) {
        throw new AppError('INVALID_INPUT', '正文不能为空，无法定稿')
      }

      // Analysis must describe this exact body. `stale`/`none`/`error` all
      // reject, and a `ready` revision needs the completed run it was built
      // from: without one there are neither stats nor candidates to apply.
      if (revision.analysisStatus !== 'ready') {
        throw new AppError('INVALID_INPUT', '请先完成本章分析')
      }
      const latestRun = tx
        .select({ id: extractionRuns.id, statsJson: extractionRuns.statsJson })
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
      if (latestRun === undefined) {
        throw new AppError('INVALID_INPUT', '请先完成本章分析')
      }
      const chapterTime = readChapterTime(latestRun.statsJson)

      // L0 owns the hard gate: an open blocker means the extraction did not
      // allow this revision into Canon, so nothing may be promoted or applied.
      const blocker = tx
        .select({ id: reviewIssues.id })
        .from(reviewIssues)
        .innerJoin(reviewRuns, eq(reviewRuns.id, reviewIssues.runId))
        .where(
          and(
            eq(reviewRuns.layer, 'L0'),
            eq(reviewRuns.targetId, chapterId),
            eq(reviewRuns.revisionId, revisionId),
            eq(reviewIssues.status, 'open'),
            eq(reviewIssues.severity, 'blocker')
          )
        )
        .limit(1)
        .get()
      if (blocker !== undefined) {
        throw new AppError('INVALID_INPUT', '本章存在未解决的硬冲突')
      }

      // Chapters mirror their approved plan item; a plan item that is no longer
      // approved must not be canonized.
      const planItem = tx
        .select({ status: planItems.status })
        .from(planItems)
        .where(eq(planItems.id, chapterId))
        .get()
      if (planItem === undefined || planItem.status !== 'approved') {
        throw new AppError('INVALID_INPUT', '章节规划未批准')
      }

      // The staged summary must cite this revision; a summary generated from
      // other content cannot stand in for the canon revision.
      const draftSummaries = tx
        .select({
          content: summaries.content,
          id: summaries.id,
          sourceRevisionIdsJson: summaries.sourceRevisionIdsJson
        })
        .from(summaries)
        .where(
          and(
            eq(summaries.scope, 'chapter'),
            eq(summaries.targetId, chapterId),
            eq(summaries.level, 1),
            eq(summaries.status, 'draft')
          )
        )
        .orderBy(desc(summaries.createdAt))
        .all()
      const draftSummary = draftSummaries.find(
        (summary) => summary.sourceRevisionIdsJson?.includes(revisionId) === true
      )
      if (draftSummary === undefined || !draftSummary.content.trim()) {
        throw new AppError('INVALID_INPUT', '缺少本章摘要')
      }

      // The promoted summary continues the chapter summary lineage; staged
      // drafts carry a placeholder version and only consume one once active.
      const previousSummary = tx
        .select({ version: summaries.version })
        .from(summaries)
        .where(
          and(
            eq(summaries.scope, 'chapter'),
            eq(summaries.targetId, chapterId),
            eq(summaries.level, 1),
            ne(summaries.status, 'draft')
          )
        )
        .orderBy(desc(summaries.version))
        .limit(1)
        .get()
      const nextVersion = (previousSummary?.version ?? 0) + 1

      const projectRow = tx
        .select({ ledgerVersion: project.ledgerVersion })
        .from(project)
        .limit(1)
        .get()
      if (projectRow === undefined) {
        throw new AppError('INTERNAL', '项目不存在')
      }
      const ledgerVersion = projectRow.ledgerVersion + 1

      // Revision detection must happen before the old canon revision id is
      // replaced by the promoted revision.
      const oldCanonRevisionId = chapter.canonRevisionId
      const isRevision = oldCanonRevisionId !== null
      const candidateEntries = this.loadCommitCandidates(tx, latestRun.id, latestRun.statsJson)
      const replantedTitles = this.collectReplantedTitles(candidateEntries)
      const oldFacts: FactSnapshot[] = isRevision
        ? this.loadChapterActiveFacts(tx, chapterId)
        : []

      // Supersede before promoting: the partial unique indexes allow only one
      // canon revision and one active chapter summary at a time.
      tx.update(chapterRevisions)
        .set({ status: 'superseded' })
        .where(and(eq(chapterRevisions.chapterId, chapterId), eq(chapterRevisions.status, 'canon')))
        .run()
      tx.update(summaries)
        .set({ status: 'superseded', updatedAt: now })
        .where(
          and(
            eq(summaries.scope, 'chapter'),
            eq(summaries.targetId, chapterId),
            eq(summaries.level, 1),
            eq(summaries.status, 'active')
          )
        )
        .run()

      tx.update(chapterRevisions)
        .set({ status: 'canon', approvedAt: now })
        .where(and(eq(chapterRevisions.id, revisionId), eq(chapterRevisions.status, 'draft')))
        .run()
      tx.update(summaries)
        .set({ status: 'active', version: nextVersion, updatedAt: now })
        .where(eq(summaries.id, draftSummary.id))
        .run()

      tx.update(project).set({ ledgerVersion }).run()

      // A revision replaces this chapter's ledger contribution before its new
      // candidates are applied, all inside the same transaction.
      if (isRevision) {
        this.prepareRevisionLedger(tx, chapterId, oldFacts, replantedTitles, now)
      }

      // Canon promotion and ledger application share this transaction: a
      // failing candidate application rolls the chapter/summary/ledger back.
      const applied = this.applyCommitCandidates(
        tx,
        candidateEntries,
        { id: chapterId, order: chapter.order },
        revisionId,
        now
      )
      this.writeAppliedExtractionStats(
        tx,
        latestRun.id,
        latestRun.statsJson,
        chapterTime,
        applied.counts
      )

      if (isRevision) {
        const newFacts: FactSnapshot[] = applied.newFacts.map(({ factId, data }) => ({
          id: factId,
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
        }))
        this.linkSupersededFacts(tx, oldFacts, newFacts)

        // Impact analysis reads the stored dependencies before the rule
        // rebuild replaces them, so edges from downstream facts still point at
        // the old facts that are about to become superseded.
        const snapshot = loadImpactSnapshot(tx)
        const lostForeshadowPayoffs = loadLostForeshadowPayoffs(
          tx,
          chapterId,
          replantedTitles
        )
        const impact = analyzeChapterImpact({
          chapterId,
          chapterOrder: chapter.order,
          oldFacts,
          newFacts,
          dependencies: snapshot.dependencies,
          factsById: new Map(snapshot.facts.map((fact) => [fact.id, fact])),
          chaptersById: snapshot.chaptersById,
          entityNames: snapshot.entityNames,
          lostForeshadowPayoffs
        })
        insertChangeSetInTx(
          tx,
          {
            scope: 'chapter',
            targetId: chapterId,
            baseRevisionId: oldCanonRevisionId,
            newRevisionId: revisionId,
            summary: impact.summary,
            items: impact.items
          },
          now
        )
      }

      // Always resolve pending impacts targeting this chapter and rebuild
      // rule-derived dependencies; the chapter consistency update happens
      // after stale marks so nothing can overwrite it.
      markChapterImpactsAppliedInTx(tx, chapterId, now)
      rebuildRuleDependenciesInTx(tx, now)

      tx.update(chapters)
        .set({
          status: 'canon',
          canonRevisionId: revisionId,
          wordCount: revision.wordCount,
          summaryId: draftSummary.id,
          verifiedLedgerVersion: ledgerVersion,
          consistencyStatus: 'ok',
          staleSince: null,
          // The extraction run owns the chapter's story-time span.
          storyTimeLabel: chapterTime?.label ?? null,
          storyTimeStartTick: chapterTime?.startTick ?? null,
          storyTimeEndTick: chapterTime?.endTick ?? null,
          updatedAt: now
        })
        .where(eq(chapters.id, chapterId))
        .run()

      tx.insert(auditLog)
        .values({
          id: newId(),
          entityType: 'chapter',
          entityId: chapterId,
          action: 'approve',
          beforeJson: null,
          afterJson: JSON.stringify({ revisionId, summaryId: draftSummary.id, ledgerVersion }),
          actor: 'user',
          model: null,
          promptVersionId: null,
          reason: null,
          createdAt: now
        })
        .run()
    })

    return this.get(chapterId)
  }

  /**
   * Returns the chapter's stored story-time span, or `null` when the chapter
   * does not exist. Context assembly evaluates the state slice at `startTick`
   * (the world as the target chapter opens); null bounds mean no story time was
   * recorded, so the slice is not tick-bounded.
   */
  getStoryTime(chapterId: string): ChapterStoryTime | null {
    const row = this.db
      .select({
        startTick: chapters.storyTimeStartTick,
        endTick: chapters.storyTimeEndTick
      })
      .from(chapters)
      .where(eq(chapters.id, chapterId))
      .get()
    return row ?? null
  }

  /**
   * Story time of the nearest earlier canon chapter, used to anchor a new
   * chapter's extraction ticks to the same global scale. Returns `null` when no
   * earlier chapter is canon; `endTick` may itself be null when the committed
   * extraction did not determine a chapter time.
   */
  getPreviousCanonStoryTime(
    chapterOrder: number
  ): { label: string | null; endTick: number | null } | null {
    const row = this.db
      .select({
        label: chapters.storyTimeLabel,
        endTick: chapters.storyTimeEndTick
      })
      .from(chapters)
      .where(and(eq(chapters.status, 'canon'), lt(chapters.order, chapterOrder)))
      .orderBy(desc(chapters.order))
      .limit(1)
      .get()
    return row ?? null
  }

  /**
   * Returns the latest active chapter summaries in narrative order. Only
   * `active` L1 chapter summaries qualify, so staged drafts from uncommitted
   * chapters never leak into another chapter's generation context. An optional
   * `beforeChapterOrder` bound applies before the limit, so canonizing chapters
   * out of order cannot exhaust the window with later chapters and starve the
   * earlier ones.
   */
  listRecentSummaries(
    limit: number,
    beforeChapterOrder?: number
  ): RecentChapterSummary[] {
    if (limit <= 0) {
      return []
    }
    const conditions = [
      eq(summaries.scope, 'chapter'),
      eq(summaries.level, 1),
      eq(summaries.status, 'active')
    ]
    if (beforeChapterOrder !== undefined) {
      conditions.push(lt(chapters.order, beforeChapterOrder))
    }
    const rows = this.db
      .select({
        chapterId: chapters.id,
        chapterOrder: chapters.order,
        chapterTitle: chapters.title,
        content: summaries.content
      })
      .from(summaries)
      .innerJoin(chapters, eq(chapters.id, summaries.targetId))
      .where(and(...conditions))
      // Pick the most recent chapters first, then restore narrative order.
      .orderBy(desc(chapters.order))
      .limit(limit)
      .all()
    return rows.reverse()
  }

  /**
   * Returns the tail of the nearest earlier canon chapter's body, or `null`
   * when the chapter has no earlier canon neighbor.
   */
  previousCanonContent(chapterId: string, maxChars: number): string | null {
    const chapter = this.db
      .select({ order: chapters.order })
      .from(chapters)
      .where(eq(chapters.id, chapterId))
      .get()
    if (chapter === undefined) {
      throw new AppError('NOT_FOUND', '章节不存在')
    }

    const previous = this.db
      .select({ content: chapterRevisions.contentText })
      .from(chapters)
      .innerJoin(chapterRevisions, eq(chapterRevisions.id, chapters.canonRevisionId))
      .where(lt(chapters.order, chapter.order))
      .orderBy(desc(chapters.order))
      .limit(1)
      .get()
    if (previous === undefined) {
      return null
    }
    if (maxChars <= 0) {
      return ''
    }
    return Array.from(previous.content).slice(-maxChars).join('')
  }

  /**
   * Returns the generation-context snapshot stored on a revision, validated
   * against `ChapterContextPreviewSchema`. Without an explicit `revisionId` the
   * chapter's current revision is used (R14): canon for a canon chapter,
   * otherwise the latest draft revision newer than the canon revision, falling
   * back to the canon revision. A missing chapter/revision, a null snapshot
   * (revisions written before M4), malformed JSON, or a schema-invalid payload
   * all yield `null`; snapshots are diagnostic metadata, never a hard failure.
   */
  getContext(chapterId: string, revisionId?: string): ChapterContextPreview | null {
    let contextJson: string | null | undefined
    if (revisionId !== undefined) {
      contextJson = this.db
        .select({ contextJson: chapterRevisions.contextJson })
        .from(chapterRevisions)
        .where(
          and(eq(chapterRevisions.id, revisionId), eq(chapterRevisions.chapterId, chapterId))
        )
        .get()?.contextJson
    } else {
      const chapter = this.db
        .select({ status: chapters.status, canonRevisionId: chapters.canonRevisionId })
        .from(chapters)
        .where(eq(chapters.id, chapterId))
        .get()
      if (chapter === undefined) {
        return null
      }
      contextJson = this.currentRevision(
        chapterId,
        chapter.status,
        chapter.canonRevisionId
      )?.contextJson
    }

    if (contextJson === undefined || contextJson === null) {
      return null
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(contextJson)
    } catch {
      return null
    }
    const result = ChapterContextPreviewSchema.safeParse(parsed)
    return result.success ? result.data : null
  }

  /**
   * Loads the latest completed run's candidate rows once, parsing every
   * non-rejected payload up front. Payloads are read as raw JSON text so
   * corrupt JSON becomes a typed author-facing error instead of a Drizzle
   * JSON-mode crash.
   */
  private loadCommitCandidates(
    tx: CommitTransaction,
    runId: string,
    stats: unknown
  ): CommitCandidateEntry[] {
    // Preserve manual corrections without treating model-generated quotations
    // as authorization. Only server-assigned row IDs can opt into this set.
    const indexed = new Set(
      stats && typeof stats === 'object' && 'indexedIds' in stats &&
      Array.isArray(stats.indexedIds) ? stats.indexedIds : []
    )
    const authorHoldings = new Set(
      stats && typeof stats === 'object' && 'authorHoldingIds' in stats &&
      Array.isArray(stats.authorHoldingIds) ? stats.authorHoldingIds : []
    )
    const rawRows = tx
      .select({
        id: factCandidates.id,
        kind: factCandidates.kind,
        payloadText: sql<string>`fact_candidates.payload_json`,
        confidence: factCandidates.confidence,
        status: factCandidates.status
      })
      .from(factCandidates)
      .where(eq(factCandidates.extractionRunId, runId))
      .orderBy(sql`fact_candidates.rowid asc`)
      .all()

    return rawRows.map((row): CommitCandidateEntry => {
      // An author's rejection wins over confidence and is never parsed/applied.
      if (row.status === 'rejected') {
        return {
          id: row.id,
          status: row.status,
          candidate: null,
          effectiveConfidence: row.confidence ?? 0,
          applied: false
        }
      }
      let candidate: ExtractionCandidate
      try {
        const data: unknown = JSON.parse(row.payloadText)
        candidate = ExtractionCandidateSchema.parse({ kind: row.kind, data })
      } catch {
        // A corrupt payload is an author-facing recovery case, not an internal
        // Zod/JSON crash: surface a typed error the IPC layer can show.
        throw new AppError('INVALID_INPUT', '抽取候选数据损坏，请重新分析')
      }
      // The candidate row owns confidence; the payload value is only a fallback
      // for rows written outside `ConsistencyRepository.saveCandidates`.
      const confidence = row.confidence ?? candidate.data.confidence
      return {
        id: row.id,
        status: row.status,
        candidate,
        effectiveConfidence: confidence,
        // Model confidence cannot establish who currently holds an item.
        applied: row.status === 'accepted' || (
          !indexed.has(row.id) && isHighConfidence(confidence) &&
          (authorHoldings.has(row.id) || !(candidate.kind === 'fact' && candidate.data.predicate === 'owns'))
        )
      }
    })
  }

  /** Normalized titles of applied foreshadow plant candidates in the batch. */
  private collectReplantedTitles(
    entries: readonly CommitCandidateEntry[]
  ): Set<string> {
    const titles = new Set<string>()
    for (const entry of entries) {
      if (!entry.applied || entry.candidate === null) {
        continue
      }
      if (entry.candidate.kind === 'foreshadow' && entry.candidate.data.action === 'plant') {
        titles.add(normalizeForeshadowTitle(entry.candidate.data.title))
      }
    }
    return titles
  }

  /** Active facts asserted by this chapter, mapped to impact snapshots. */
  private loadChapterActiveFacts(
    tx: CommitTransaction,
    chapterId: string
  ): FactSnapshot[] {
    return tx
      .select()
      .from(facts)
      .where(and(eq(facts.assertedInChapterId, chapterId), eq(facts.status, 'active')))
      .orderBy(sql`facts.rowid asc`)
      .all()
      .map((row) => ({
        id: row.id,
        subjectId: row.subjectId,
        predicate: row.predicate,
        objectId: row.objectId,
        value: decodeFactValue(row.valueJson),
        validFromTick: row.validFromTick,
        validToTick: row.validToTick,
        timePrecision: row.timePrecision,
        truthStatus: row.truthStatus,
        narrativeMode: row.narrativeMode,
        assertedInChapterId: row.assertedInChapterId,
        sourceQuote: row.sourceQuote,
        sourceRevisionId: row.sourceRevisionId
      }))
  }

  /**
   * Removes a revised chapter's previous ledger contribution before its new
   * candidates are applied: old facts are superseded, chapter events /
   * knowledge / links are deleted, foreshadows resolved here reopen only when a
   * plant link remains outside this chapter (otherwise they are abandoned),
   * and open plants not re-planted by the revision are abandoned (resolved
   * ones stay resolved so impact analysis can report lost payoffs).
   */
  private prepareRevisionLedger(
    tx: CommitTransaction,
    chapterId: string,
    oldFacts: readonly FactSnapshot[],
    replantedTitles: ReadonlySet<string>,
    now: string
  ): void {
    if (oldFacts.length > 0) {
      tx.update(facts)
        .set({ status: 'superseded', supersededById: null, updatedAt: now })
        .where(
          inArray(
            facts.id,
            oldFacts.map((fact) => fact.id)
          )
        )
        .run()
    }

    tx.delete(events).where(eq(events.chapterId, chapterId)).run()
    tx.delete(knowledge).where(eq(knowledge.learnedInChapterId, chapterId)).run()
    tx.delete(foreshadowLinks).where(eq(foreshadowLinks.chapterId, chapterId)).run()

    // Reopening a payoff reverted by this revision must not resurrect a plant
    // that was removed by another chapter's revision: only threads with a plant
    // link outside this chapter reopen; orphaned threads are abandoned.
    const resolvedRows = tx
      .select({ id: foreshadows.id })
      .from(foreshadows)
      .where(eq(foreshadows.resolvedChapterId, chapterId))
      .all()
    if (resolvedRows.length > 0) {
      const resolvedIds = resolvedRows.map((row) => row.id)
      const remainingPlantLinks = tx
        .select({ foreshadowId: foreshadowLinks.foreshadowId })
        .from(foreshadowLinks)
        .where(
          and(
            inArray(foreshadowLinks.foreshadowId, resolvedIds),
            eq(foreshadowLinks.kind, 'plant'),
            ne(foreshadowLinks.chapterId, chapterId)
          )
        )
        .all()
      const plantedOutside = new Set(remainingPlantLinks.map((link) => link.foreshadowId))
      const reopenIds = resolvedIds.filter((id) => plantedOutside.has(id))
      const orphanIds = resolvedIds.filter((id) => !plantedOutside.has(id))
      if (reopenIds.length > 0) {
        tx.update(foreshadows)
          .set({
            status: 'open',
            resolvedChapterId: null,
            payoffQuote: null,
            updatedAt: now
          })
          .where(inArray(foreshadows.id, reopenIds))
          .run()
      }
      if (orphanIds.length > 0) {
        tx.update(foreshadows)
          .set({
            status: 'abandoned',
            resolvedChapterId: null,
            payoffQuote: null,
            updatedAt: now
          })
          .where(inArray(foreshadows.id, orphanIds))
          .run()
      }
    }

    const plantedRows = tx
      .select({
        id: foreshadows.id,
        title: foreshadows.title,
        status: foreshadows.status
      })
      .from(foreshadows)
      .where(eq(foreshadows.plantedChapterId, chapterId))
      .all()
    const abandonIds = plantedRows
      .filter(
        (row) =>
          row.status === 'open' &&
          !replantedTitles.has(normalizeForeshadowTitle(row.title))
      )
      .map((row) => row.id)
    if (abandonIds.length > 0) {
      tx.update(foreshadows)
        .set({ status: 'abandoned', updatedAt: now })
        .where(inArray(foreshadows.id, abandonIds))
        .run()
    }
  }

  /**
   * Links each new fact back to the first unmatched old fact sharing its
   * semantic key, so unchanged rows keep an audit trail.
   */
  private linkSupersededFacts(
    tx: CommitTransaction,
    oldFacts: readonly FactSnapshot[],
    newFacts: readonly FactSnapshot[]
  ): void {
    const unmatched = [...oldFacts]
    for (const newFact of newFacts) {
      const key = factSemanticKey(newFact)
      const index = unmatched.findIndex((oldFact) => factSemanticKey(oldFact) === key)
      if (index === -1) {
        continue
      }
      const oldFact = unmatched.splice(index, 1)[0]!
      tx.update(facts)
        .set({ supersededById: newFact.id })
        .where(eq(facts.id, oldFact.id))
        .run()
    }
  }

  /**
   * Applies the candidates produced by one completed extraction run that are
   * either high-confidence or were explicitly accepted by the author. Rejected
   * rows are never applied, and low-confidence rows nobody accepted stay
   * `pending`; resolved rows are written only after every apply succeeds, so a
   * throw rolls the entire candidate batch back with the Canon transaction.
   */
  private applyCommitCandidates(
    tx: CommitTransaction,
    entries: readonly CommitCandidateEntry[],
    chapter: { id: string; order: number },
    revisionId: string,
    now: string
  ): ApplyCandidatesResult {
    const appliedIds = new Set<string>()
    const foreshadowItems: { rowId: string; data: ExtractedForeshadow }[] = []
    const newFacts: AppliedFactCommit[] = []

    for (const entry of entries) {
      if (!entry.applied || entry.candidate === null) {
        continue
      }
      const candidate = entry.candidate
      const confidence = entry.effectiveConfidence
      switch (candidate.kind) {
        case 'fact': {
          const factId = this.applyFactCandidate(
            tx,
            chapter,
            revisionId,
            candidate.data,
            confidence,
            now
          )
          newFacts.push({ factId, data: candidate.data, confidence })
          appliedIds.add(entry.id)
          break
        }
        case 'event':
          this.applyEventCandidate(tx, chapter, revisionId, candidate.data, now)
          appliedIds.add(entry.id)
          break
        case 'knowledge':
          this.applyKnowledgeCandidate(tx, chapter, revisionId, candidate.data, confidence, now)
          appliedIds.add(entry.id)
          break
        case 'foreshadow':
          // Deferred: every plant must exist before a mention/payoff is matched,
          // regardless of the order extraction emitted them in.
          foreshadowItems.push({ rowId: entry.id, data: candidate.data })
          break
      }
    }

    for (const item of foreshadowItems) {
      if (item.data.action !== 'plant') {
        continue
      }
      this.applyForeshadowPlant(tx, chapter, item.data, now)
      appliedIds.add(item.rowId)
    }

    for (const item of foreshadowItems) {
      if (item.data.action === 'plant') {
        continue
      }
      if (item.data.action === 'mention') {
        // A mention only links to an existing thread (open or already
        // resolved); otherwise keep the candidate pending instead of
        // inventing a foreshadow.
        const match = this.findForeshadowByTitle(tx, item.data.title)
        if (match === undefined) {
          continue
        }
        this.insertForeshadowLink(tx, match.id, chapter.id, 'mention', item.data.quote, now)
        appliedIds.add(item.rowId)
        continue
      }
      const match = this.findOpenForeshadowByTitle(tx, item.data.title)
      if (match === undefined) {
        // High-confidence payoffs are normally blocked by L0; an accepted
        // low-confidence payoff reaches this point because L0 ignores it. Tell
        // the author how to recover instead of rolling back without guidance.
        throw new AppError(
          'INVALID_INPUT',
          '伏笔回收缺少埋设，请驳回该候选或先补充埋设'
        )
      }
      tx.update(foreshadows)
        .set({
          status: 'resolved',
          resolvedChapterId: chapter.id,
          payoffQuote: item.data.quote,
          updatedAt: now
        })
        .where(eq(foreshadows.id, match.id))
        .run()
      this.insertForeshadowLink(tx, match.id, chapter.id, 'payoff', item.data.quote, now)
      appliedIds.add(item.rowId)
    }

    // Only pending rows transition here; an author-accepted row keeps the
    // `resolved_at` recorded when it was accepted.
    const newlyAcceptedIds = entries
      .filter((entry) => entry.status === 'pending' && appliedIds.has(entry.id))
      .map((entry) => entry.id)
    if (newlyAcceptedIds.length > 0) {
      tx.update(factCandidates)
        .set({ status: 'accepted', resolvedAt: now })
        .where(
          and(
            inArray(factCandidates.id, newlyAcceptedIds),
            eq(factCandidates.status, 'pending')
          )
        )
        .run()
    }

    return {
      counts: {
        applied: appliedIds.size,
        total: entries.length,
        pending: entries.filter(
          (entry) => entry.status === 'pending' && !appliedIds.has(entry.id)
        ).length,
        // Pre-accepted rows count even when the ledger apply skipped them (for
        // example an unmatched mention); applied pendings become accepted.
        accepted: entries.filter(
          (entry) => entry.status === 'accepted' || appliedIds.has(entry.id)
        ).length,
        rejected: entries.filter((entry) => entry.status === 'rejected').length
      },
      newFacts
    }
  }

  /** Inserts one active fact plus its initial reveal at the chapter order. */
  private applyFactCandidate(
    tx: CommitTransaction,
    chapter: { id: string; order: number },
    revisionId: string,
    fact: ExtractedFact,
    confidence: number,
    now: string
  ): string {
    const factId = newId()
    tx.insert(facts)
      .values({
        id: factId,
        subjectId: fact.subjectId,
        predicate: fact.predicate,
        objectId: fact.objectId,
        valueJson: fact.value === null ? null : JSON.stringify(fact.value),
        validFromTick: fact.validFromTick,
        validToTick: fact.validToTick,
        timePrecision: fact.timePrecision,
        revealedInChapterId: chapter.id,
        revealedInOrder: chapter.order,
        assertedInChapterId: chapter.id,
        sourceRevisionId: revisionId,
        sourceQuote: fact.quote,
        narrativeMode: fact.narrativeMode,
        truthStatus: fact.truthStatus,
        confidence,
        status: 'active',
        supersededById: null,
        createdAt: now,
        updatedAt: now
      })
      .run()

    tx.insert(factReveals)
      .values({
        id: newId(),
        factId,
        chapterId: chapter.id,
        order: chapter.order,
        truthStatus: fact.truthStatus,
        narrativeMode: fact.narrativeMode,
        note: null,
        sourceRevisionId: revisionId,
        createdAt: now
      })
      .run()
    return factId
  }

  /** Inserts one extracted event attached to the canon revision. */
  private applyEventCandidate(
    tx: CommitTransaction,
    chapter: { id: string; order: number },
    revisionId: string,
    event: ExtractedEvent,
    now: string
  ): void {
    tx.insert(events)
      .values({
        id: newId(),
        chapterId: chapter.id,
        revisionId,
        sceneId: null,
        orderInChapter: null,
        storyTick: event.storyTick,
        storyTimeLabel: null,
        title: event.title,
        description: event.description,
        participantIdsJson: event.participantIds,
        locationId: event.locationId,
        povEntityId: null,
        narrativeMode: event.narrativeMode,
        truthStatus: event.truthStatus,
        consequencesFactIdsJson: null,
        sourceQuote: event.quote,
        createdAt: now
      })
      .run()
  }

  /** Inserts one character-knowledge row learned in this chapter. */
  private applyKnowledgeCandidate(
    tx: CommitTransaction,
    chapter: { id: string; order: number },
    revisionId: string,
    item: ExtractedKnowledge,
    confidence: number,
    now: string
  ): void {
    tx.insert(knowledge)
      .values({
        id: newId(),
        characterId: item.characterId,
        targetType: item.targetType,
        targetId: item.targetId,
        propositionText: item.propositionText,
        learnedAtTick: item.learnedAtTick,
        learnedInChapterId: chapter.id,
        learnedInOrder: chapter.order,
        status: item.status,
        confidence,
        sourceRevisionId: revisionId,
        sourceQuote: item.quote,
        createdAt: now,
        updatedAt: now
      })
      .run()
  }

  /**
   * Opens one foreshadow planted by this chapter and records the plant link.
   * If this chapter already planted a thread with the same normalized title,
   * that thread is updated in place (keeping its id and status) instead of
   * inserting a duplicate; an abandoned thread is reopened, while a resolved
   * thread stays resolved when a downstream payoff is still recorded.
   */
  private applyForeshadowPlant(
    tx: CommitTransaction,
    chapter: { id: string; order: number },
    foreshadow: ExtractedForeshadow,
    now: string
  ): void {
    const dueByChapterId =
      foreshadow.dueByChapterOrder === null
        ? null
        : (tx
            .select({ id: chapters.id })
            .from(chapters)
            .where(eq(chapters.order, foreshadow.dueByChapterOrder))
            .get()?.id ?? null)
    const normalizedTitle = normalizeForeshadowTitle(foreshadow.title)
    const existing = tx
      .select({
        id: foreshadows.id,
        title: foreshadows.title,
        status: foreshadows.status
      })
      .from(foreshadows)
      .where(eq(foreshadows.plantedChapterId, chapter.id))
      .orderBy(sql`foreshadows.rowid asc`)
      .all()
      .find((row) => normalizeForeshadowTitle(row.title) === normalizedTitle)
    if (existing !== undefined) {
      tx.update(foreshadows)
        .set({
          ...(existing.status === 'abandoned'
            ? { status: 'open' as const, resolvedChapterId: null, payoffQuote: null }
            : {}),
          description: foreshadow.description,
          relatedEntityIdsJson: foreshadow.relatedEntityIds,
          dueByChapterId,
          setupQuote: foreshadow.quote,
          updatedAt: now
        })
        .where(eq(foreshadows.id, existing.id))
        .run()
      this.insertForeshadowLink(tx, existing.id, chapter.id, 'plant', foreshadow.quote, now)
      return
    }

    const foreshadowId = newId()
    tx.insert(foreshadows)
      .values({
        id: foreshadowId,
        title: foreshadow.title,
        description: foreshadow.description,
        plantedChapterId: chapter.id,
        plantedSceneId: null,
        plannedPayoffChapterId: null,
        dueByChapterId,
        resolvedChapterId: null,
        status: 'open',
        importance: 'medium',
        relatedEntityIdsJson: foreshadow.relatedEntityIds,
        setupQuote: foreshadow.quote,
        payoffQuote: null,
        createdAt: now,
        updatedAt: now
      })
      .run()
    this.insertForeshadowLink(tx, foreshadowId, chapter.id, 'plant', foreshadow.quote, now)
  }

  /** Finds the oldest open foreshadow whose normalized title matches. */
  private findOpenForeshadowByTitle(
    tx: CommitTransaction,
    title: string
  ): { id: string } | undefined {
    return this.findForeshadowByTitle(tx, title, true)
  }

  /** Finds the oldest foreshadow with a matching normalized title. */
  private findForeshadowByTitle(
    tx: CommitTransaction,
    title: string,
    openOnly = false
  ): { id: string } | undefined {
    const normalized = normalizeForeshadowTitle(title)
    const base = tx.select({ id: foreshadows.id, title: foreshadows.title }).from(foreshadows)
    const rows = openOnly
      ? base
          .where(eq(foreshadows.status, 'open'))
          .orderBy(sql`foreshadows.rowid asc`)
          .all()
      : base.orderBy(sql`foreshadows.rowid asc`).all()
    const match = rows.find((row) => normalizeForeshadowTitle(row.title) === normalized)
    return match === undefined ? undefined : { id: match.id }
  }

  private insertForeshadowLink(
    tx: CommitTransaction,
    foreshadowId: string,
    chapterId: string,
    kind: 'plant' | 'mention' | 'payoff',
    quote: string,
    now: string
  ): void {
    tx.insert(foreshadowLinks)
      .values({
        id: newId(),
        foreshadowId,
        chapterId,
        sceneId: null,
        kind,
        quote,
        createdAt: now
      })
      .run()
  }

  /** Rewrites the completed run's candidate counts; chapter time is preserved. */
  private writeAppliedExtractionStats(
    tx: CommitTransaction,
    runId: string,
    statsJson: unknown,
    chapterTime: ChapterTime | null,
    counts: AppliedCandidateCounts
  ): void {
    const prior =
      typeof statsJson === 'object' && statsJson !== null && !Array.isArray(statsJson)
        ? (statsJson as Record<string, unknown>)
        : {}
    tx.update(extractionRuns)
      .set({
        statsJson: {
          chapterTime: chapterTime ?? { label: null, startTick: null, endTick: null },
          ...(Array.isArray(prior.indexedIds) ? { indexedIds: prior.indexedIds } : {}),
          ...(prior.quality && typeof prior.quality === 'object'
            ? { quality: { ...prior.quality, applied: counts.applied } }
            : {}),
          // Preserve the count after validation and author overrides.
          total: typeof prior.total === 'number' ? prior.total : counts.total,
          pending: counts.pending,
          accepted: counts.accepted,
          rejected: counts.rejected
        }
      })
      .where(eq(extractionRuns.id, runId))
      .run()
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
  ): ChapterRevisionRow | undefined {
    const canonRevision =
      canonRevisionId === null
        ? undefined
        : this.db
            .select()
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
      .select()
      .from(chapterRevisions)
      .where(and(...conditions))
      .orderBy(desc(chapterRevisions.revisionNo))
      .limit(1)
      .get()
    return draft ?? canonRevision
  }

  /** Staged draft summary for a draft revision, active summary for canon. */
  private currentSummary(chapterId: string, status: 'draft' | 'active'): string | undefined {
    return this.db
      .select({ content: summaries.content })
      .from(summaries)
      .where(
        and(
          eq(summaries.scope, 'chapter'),
          eq(summaries.targetId, chapterId),
          eq(summaries.level, 1),
          eq(summaries.status, status)
        )
      )
      .orderBy(desc(summaries.createdAt))
      .limit(1)
      .get()?.content
  }
}
