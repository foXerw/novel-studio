import {
  AppError,
  countCharacters,
  newId,
  nowIso,
  type ChapterDraft,
  type ChapterListItem,
  type ChapterRevisionSource,
  type ChapterRevisionView,
  type ChapterView,
  type PlanItemStatus,
  type PlanLevel
} from '@novel-studio/core'
import { and, asc, desc, eq, inArray, lt, ne } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { alias } from 'drizzle-orm/sqlite-core'
import {
  auditLog,
  chapters,
  chapterRevisions,
  planItems,
  project,
  summaries,
  volumes
} from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'

/** Source metadata recorded on every generated draft revision. */
export interface ChapterDraftMeta {
  model: string | null
  promptVersionId: string | null
  source: ChapterRevisionSource
}

/** One active chapter summary in narrative order, used by generation context. */
export interface RecentChapterSummary {
  chapterId: string
  chapterOrder: number
  chapterTitle: string
  content: string
}

type ChapterRevisionRow = typeof chapterRevisions.$inferSelect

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
 * summary to canon; `listRecentSummaries`/`previousCanonContent` feed
 * generation context.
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
   * exposes its canon revision and active summary; a draft exposes its latest
   * draft revision and staged draft summary.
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

    const revisionRow = this.currentRevision(row.id, row.canonRevisionId)
    const summaryRow =
      revisionRow === undefined
        ? undefined
        : this.currentSummary(row.id, row.canonRevisionId === null ? 'draft' : 'active')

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
      summary: summaryRow ?? null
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
   * Autosaves a draft revision's Markdown body and refreshes the chapter word
   * count. Saving invalidates analysis (`stale`, error cleared) because the
   * extracted quotes and L0 findings no longer describe the text. Canon chapters
   * and non-draft revisions are rejected; the staged summary is intentionally
   * left untouched.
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

  /**
   * Commits one draft revision to canon in a single transaction: supersedes the
   * chapter's previous canon revision and active summary, promotes this
   * revision and its staged summary, points the chapter at both, bumps the
   * project ledger, and records a `chapter`/`approve` audit row. Superseded rows
   * are kept for history, never deleted.
   */
  commit(chapterId: string, revisionId: string): ChapterView {
    const now = nowIso()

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
        throw new AppError('INVALID_INPUT', '章节已经定稿')
      }

      const revision = tx
        .select({
          id: chapterRevisions.id,
          chapterId: chapterRevisions.chapterId,
          status: chapterRevisions.status,
          wordCount: chapterRevisions.wordCount,
          contentText: chapterRevisions.contentText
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
      if (draftSummary === undefined) {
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

      tx.update(chapters)
        .set({
          status: 'canon',
          canonRevisionId: revisionId,
          wordCount: revision.wordCount,
          summaryId: draftSummary.id,
          verifiedLedgerVersion: ledgerVersion,
          updatedAt: now
        })
        .where(eq(chapters.id, chapterId))
        .run()

      tx.update(project).set({ ledgerVersion }).run()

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

  /** Current canon revision when committed, otherwise the latest draft revision. */
  private currentRevision(
    chapterId: string,
    canonRevisionId: string | null
  ): ChapterRevisionRow | undefined {
    if (canonRevisionId !== null) {
      return this.db
        .select()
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
      .select()
      .from(chapterRevisions)
      .where(and(eq(chapterRevisions.chapterId, chapterId), eq(chapterRevisions.status, 'draft')))
      .orderBy(desc(chapterRevisions.revisionNo))
      .limit(1)
      .get()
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
