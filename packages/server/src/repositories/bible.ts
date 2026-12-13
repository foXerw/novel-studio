import { newId, nowIso, type BibleEntryRow } from '@novel-studio/core'
import { asc, eq, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { bibleEntries } from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'
import type { BibleEntryPatch, NewBibleEntry } from './types'

type BibleDbRow = typeof bibleEntries.$inferSelect

function toBibleEntryRow(row: BibleDbRow): BibleEntryRow {
  return {
    id: row.id,
    entityId: row.entityId,
    kind: row.kind,
    title: row.title ?? '',
    content: row.content,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}

/** Typed access to `bible_entries`. */
export class BibleRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  create(input: NewBibleEntry): BibleEntryRow {
    const id = newId()
    const now = nowIso()

    this.db
      .insert(bibleEntries)
      .values({
        id,
        entityId: input.entityId ?? null,
        kind: input.kind,
        title: input.title ?? null,
        content: input.content,
        constraintJson: input.constraintJson ?? null,
        version: input.version ?? 1,
        supersedesId: input.supersedesId ?? null,
        source: input.source ?? 'human',
        status: input.status ?? 'active',
        createdAt: now,
        updatedAt: now
      })
      .run()

    const created = this.getById(id)
    if (!created) {
      throw new Error(`Bible entry ${id} was not persisted`)
    }
    return created
  }

  list(): BibleEntryRow[] {
    return this.db
      .select()
      .from(bibleEntries)
      .orderBy(asc(bibleEntries.createdAt), sql`rowid asc`)
      .all()
      .map(toBibleEntryRow)
  }

  update(id: string, patch: BibleEntryPatch): BibleEntryRow {
    if (!this.getById(id)) {
      throw new Error(`Bible entry ${id} not found`)
    }

    const values: Partial<typeof bibleEntries.$inferInsert> = { updatedAt: nowIso() }
    if (patch.entityId !== undefined) values.entityId = patch.entityId
    if (patch.kind !== undefined) values.kind = patch.kind
    if (patch.title !== undefined) values.title = patch.title
    if (patch.content !== undefined) values.content = patch.content
    if (patch.constraintJson !== undefined) values.constraintJson = patch.constraintJson
    if (patch.version !== undefined) values.version = patch.version
    if (patch.supersedesId !== undefined) values.supersedesId = patch.supersedesId
    if (patch.source !== undefined) values.source = patch.source
    if (patch.status !== undefined) values.status = patch.status

    this.db.update(bibleEntries).set(values).where(eq(bibleEntries.id, id)).run()

    const updated = this.getById(id)
    if (!updated) {
      throw new Error(`Bible entry ${id} disappeared during update`)
    }
    return updated
  }

  private getById(id: string): BibleEntryRow | null {
    const row = this.db.select().from(bibleEntries).where(eq(bibleEntries.id, id)).get()
    return row ? toBibleEntryRow(row) : null
  }
}
