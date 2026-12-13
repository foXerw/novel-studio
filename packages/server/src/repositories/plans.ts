import { newId, nowIso, type PlanItemRow } from '@novel-studio/core'
import { asc, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { planItems } from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'
import type { FlatPlanItem } from './types'

type PlanItemDbRow = typeof planItems.$inferSelect
type PlanItemInsert = typeof planItems.$inferInsert

function toPlanItemRow(row: PlanItemDbRow): PlanItemRow {
  return {
    id: row.id,
    parentId: row.parentId,
    level: row.level,
    title: row.title,
    summary: row.summary ?? '',
    beats: row.beatsJson ?? [],
    status: row.status,
    order: row.order,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}

/** Typed access to the flat `plan_items` tree. */
export class PlanRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  /**
   * Replaces the whole plan tree atomically. The delete and every insert run in
   * one transaction, so a failing insert leaves the previous tree untouched.
   */
  replaceTree(items: readonly FlatPlanItem[]): void {
    const now = nowIso()
    const prepared: PlanItemInsert[] = items.map((item) => ({
      id: item.id ?? newId(),
      parentId: item.parentId ?? null,
      level: item.level,
      arcId: item.arcId ?? null,
      volumeId: item.volumeId ?? null,
      chapterId: item.chapterId ?? null,
      order: item.order,
      title: item.title,
      summary: item.summary ?? null,
      beatsJson: item.beats ? [...item.beats] : null,
      constraintsJson: item.constraintsJson ?? null,
      status: item.status ?? 'proposed',
      version: item.version ?? 1,
      source: item.source ?? 'user',
      approvedAt: item.approvedAt ?? null,
      targetChapterStart: item.targetChapterStart ?? null,
      targetChapterEnd: item.targetChapterEnd ?? null,
      targetTickStart: item.targetTickStart ?? null,
      targetTickEnd: item.targetTickEnd ?? null,
      createdAt: now,
      updatedAt: now
    }))

    this.db.transaction((tx) => {
      tx.delete(planItems).run()

      // Insert parents before children so the self-referential FK holds at every
      // statement, regardless of the caller's flat-list order.
      const pending = [...prepared]
      const insertedIds = new Set<string>()
      while (pending.length > 0) {
        const index = pending.findIndex((item) => {
          if (item.parentId === null || item.parentId === undefined) return true
          return insertedIds.has(item.parentId)
        })
        if (index === -1) {
          throw new Error('Plan tree contains a missing parent or a cycle')
        }
        const [item] = pending.splice(index, 1)
        tx.insert(planItems).values(item).run()
        insertedIds.add(item.id)
      }
    })
  }

  list(): PlanItemRow[] {
    return this.db
      .select()
      .from(planItems)
      .orderBy(asc(planItems.order), asc(planItems.createdAt), sql`rowid asc`)
      .all()
      .map(toPlanItemRow)
  }
}
