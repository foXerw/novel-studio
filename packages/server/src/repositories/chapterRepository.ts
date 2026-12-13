import {
  AppError,
  nowIso,
  type ChapterListItem,
  type ChapterView,
  type PlanItemStatus,
  type PlanLevel
} from '@novel-studio/core'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { alias } from 'drizzle-orm/sqlite-core'
import { chapters, planItems, volumes } from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'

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
 * Reads the materialized M2 chapter tree. `materializeFromPlan` mirrors approved
 * volume/chapter plan items into `volumes`/`chapters`; `list`/`get` hydrate the
 * studio views. Draft and commit flows extend this class in later tasks.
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
   * beats, and its volume title. Revision/summary hydration arrives with the
   * draft and commit flows.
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
      revision: null,
      summary: null
    }
  }
}
