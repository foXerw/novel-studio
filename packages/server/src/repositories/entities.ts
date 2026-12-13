import { newId, nowIso, type EntityRow } from '@novel-studio/core'
import { asc, eq, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { entities, entityAliases } from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'
import type { EntityPatch, NewEntity } from './types'

type EntityDbRow = typeof entities.$inferSelect

function toEntityRow(row: EntityDbRow): EntityRow {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    aliases: row.aliasesJson,
    summary: row.summary ?? '',
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}

/** Typed access to `entities` plus its `entity_aliases` rows. */
export class EntityRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  create(input: NewEntity): EntityRow {
    const id = newId()
    const now = nowIso()
    const aliases = [...(input.aliases ?? [])]

    // Entity + alias rows are a multi-row write: commit or roll back together.
    this.db.transaction((tx) => {
      tx.insert(entities)
        .values({
          id,
          type: input.type,
          name: input.name,
          aliasesJson: aliases,
          summary: input.summary ?? null,
          status: input.status ?? 'active',
          mergedIntoId: input.mergedIntoId ?? null,
          createdAt: now,
          updatedAt: now
        })
        .run()

      for (const alias of aliases) {
        tx.insert(entityAliases)
          .values({ id: newId(), entityId: id, alias, kind: 'name', createdAt: now })
          .run()
      }
    })

    const created = this.findById(id)
    if (!created) {
      throw new Error(`Entity ${id} was not persisted`)
    }
    return created
  }

  list(): EntityRow[] {
    return this.db
      .select()
      .from(entities)
      .orderBy(asc(entities.createdAt), sql`rowid asc`)
      .all()
      .map(toEntityRow)
  }

  findById(id: string): EntityRow | null {
    const row = this.db.select().from(entities).where(eq(entities.id, id)).get()
    return row ? toEntityRow(row) : null
  }

  update(id: string, patch: EntityPatch): EntityRow {
    if (!this.findById(id)) {
      throw new Error(`Entity ${id} not found`)
    }

    const now = nowIso()
    const values: Partial<typeof entities.$inferInsert> = { updatedAt: now }
    if (patch.type !== undefined) values.type = patch.type
    if (patch.name !== undefined) values.name = patch.name
    if (patch.summary !== undefined) values.summary = patch.summary
    if (patch.status !== undefined) values.status = patch.status
    if (patch.mergedIntoId !== undefined) values.mergedIntoId = patch.mergedIntoId
    const aliases = patch.aliases === undefined ? undefined : [...patch.aliases]
    if (aliases !== undefined) values.aliasesJson = aliases

    this.db.transaction((tx) => {
      if (aliases !== undefined) {
        tx.delete(entityAliases).where(eq(entityAliases.entityId, id)).run()
        for (const alias of aliases) {
          tx.insert(entityAliases)
            .values({ id: newId(), entityId: id, alias, kind: 'name', createdAt: now })
            .run()
        }
      }
      tx.update(entities).set(values).where(eq(entities.id, id)).run()
    })

    const updated = this.findById(id)
    if (!updated) {
      throw new Error(`Entity ${id} disappeared during update`)
    }
    return updated
  }
}
