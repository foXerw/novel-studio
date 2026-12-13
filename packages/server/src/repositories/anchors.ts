import { newId, nowIso, type AnchorRow } from '@novel-studio/core'
import { asc, eq, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { anchors } from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'
import type { AnchorPatch, NewAnchor } from './types'

type AnchorDbRow = typeof anchors.$inferSelect

function toAnchorRow(row: AnchorDbRow): AnchorRow {
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? '',
    type: row.type,
    hardness: row.hardness,
    status: row.status,
    approvedAt: row.approvedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}

/** Typed access to `anchors`. */
export class AnchorRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  create(input: NewAnchor): AnchorRow {
    const id = newId()
    const now = nowIso()

    this.db
      .insert(anchors)
      .values({
        id,
        title: input.title,
        description: input.description ?? null,
        type: input.type,
        hardness: input.hardness,
        status: input.status ?? 'planned',
        source: input.source ?? 'user',
        approvedAt: null,
        targetChapterStart: input.targetChapterStart ?? null,
        targetChapterEnd: input.targetChapterEnd ?? null,
        targetTickStart: input.targetTickStart ?? null,
        targetTickEnd: input.targetTickEnd ?? null,
        dependsOnJson: input.dependsOn ? [...input.dependsOn] : null,
        completionEvidenceJson: input.completionEvidence ? [...input.completionEvidence] : null,
        createdAt: now,
        updatedAt: now
      })
      .run()

    const created = this.getById(id)
    if (!created) {
      throw new Error(`Anchor ${id} was not persisted`)
    }
    return created
  }

  list(): AnchorRow[] {
    return this.db
      .select()
      .from(anchors)
      .orderBy(asc(anchors.createdAt), sql`rowid asc`)
      .all()
      .map(toAnchorRow)
  }

  /** Marks the anchor approved at ISO now. */
  approve(id: string): AnchorRow {
    const now = nowIso()
    const result = this.db
      .update(anchors)
      .set({ approvedAt: now, updatedAt: now })
      .where(eq(anchors.id, id))
      .run()

    if (result.changes === 0) {
      throw new Error(`Anchor ${id} not found`)
    }

    const approved = this.getById(id)
    if (!approved) {
      throw new Error(`Anchor ${id} disappeared during approval`)
    }
    return approved
  }

  update(id: string, patch: AnchorPatch): AnchorRow {
    if (!this.getById(id)) {
      throw new Error(`Anchor ${id} not found`)
    }

    const values: Partial<typeof anchors.$inferInsert> = { updatedAt: nowIso() }
    if (patch.title !== undefined) values.title = patch.title
    if (patch.description !== undefined) values.description = patch.description
    if (patch.type !== undefined) values.type = patch.type
    if (patch.hardness !== undefined) values.hardness = patch.hardness
    if (patch.status !== undefined) values.status = patch.status
    if (patch.source !== undefined) values.source = patch.source
    if (patch.targetChapterStart !== undefined) values.targetChapterStart = patch.targetChapterStart
    if (patch.targetChapterEnd !== undefined) values.targetChapterEnd = patch.targetChapterEnd
    if (patch.targetTickStart !== undefined) values.targetTickStart = patch.targetTickStart
    if (patch.targetTickEnd !== undefined) values.targetTickEnd = patch.targetTickEnd
    if (patch.dependsOn !== undefined) values.dependsOnJson = [...patch.dependsOn]
    if (patch.completionEvidence !== undefined) {
      values.completionEvidenceJson = [...patch.completionEvidence]
    }

    this.db.update(anchors).set(values).where(eq(anchors.id, id)).run()

    const updated = this.getById(id)
    if (!updated) {
      throw new Error(`Anchor ${id} disappeared during update`)
    }
    return updated
  }

  private getById(id: string): AnchorRow | null {
    const row = this.db.select().from(anchors).where(eq(anchors.id, id)).get()
    return row ? toAnchorRow(row) : null
  }
}
