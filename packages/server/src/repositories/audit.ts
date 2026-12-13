import { newId, nowIso } from '@novel-studio/core'
import { asc, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { auditLog } from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'
import type { AuditEntry, AuditRow } from './types'

type AuditDbRow = typeof auditLog.$inferSelect

function toAuditRow(row: AuditDbRow): AuditRow {
  return {
    id: row.id,
    entityType: row.entityType,
    entityId: row.entityId,
    action: row.action,
    beforeJson: row.beforeJson,
    afterJson: row.afterJson,
    actor: row.actor,
    model: row.model,
    promptVersionId: row.promptVersionId,
    reason: row.reason,
    createdAt: row.createdAt
  }
}

/** Append-only access to `audit_log`. */
export class AuditRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  append(entry: AuditEntry): void {
    this.db
      .insert(auditLog)
      .values({
        id: newId(),
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        action: entry.action,
        beforeJson: entry.beforeJson ?? null,
        afterJson: entry.afterJson ?? null,
        actor: entry.actor ?? 'user',
        model: entry.model ?? null,
        promptVersionId: entry.promptVersionId ?? null,
        reason: entry.reason ?? null,
        createdAt: nowIso()
      })
      .run()
  }

  /** Returns entries in insertion order (oldest first). */
  list(): AuditRow[] {
    return this.db
      .select()
      .from(auditLog)
      .orderBy(asc(auditLog.createdAt), sql`rowid asc`)
      .all()
      .map(toAuditRow)
  }
}
