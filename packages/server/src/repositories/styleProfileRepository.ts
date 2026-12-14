import {
  AppError,
  newId,
  nowIso,
  StyleProfileInputSchema,
  type StyleProfileInput,
  type StyleProfileScope,
  type StyleProfileView
} from '@novel-studio/core'
import { and, desc, eq, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { project, styleProfiles } from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'

/**
 * Minimal Drizzle handle shared by `BetterSQLite3Database` and its transaction
 * callback, mirroring the executor subset used by the M5 repositories.
 */
type StyleDbExecutor = Pick<BetterSQLite3Database, 'select' | 'insert' | 'update'>

/** Selected row keeps `banned_phrases_json` as raw text so corrupt JSON never throws. */
interface StyleProfileRow {
  id: string
  scope: StyleProfileScope
  entityId: string | null
  name: string
  pov: string | null
  tense: string | null
  narrativeDistance: string | null
  tone: string | null
  sentenceRhythm: string | null
  vocabulary: string | null
  dialogueStyle: string | null
  bannedPhrasesText: string | null
  sampleText: string | null
  createdAt: string
  updatedAt: string
}

const styleProfileSelection = {
  id: styleProfiles.id,
  scope: styleProfiles.scope,
  entityId: styleProfiles.entityId,
  name: styleProfiles.name,
  pov: styleProfiles.pov,
  tense: styleProfiles.tense,
  narrativeDistance: styleProfiles.narrativeDistance,
  tone: styleProfiles.tone,
  sentenceRhythm: styleProfiles.sentenceRhythm,
  vocabulary: styleProfiles.vocabulary,
  dialogueStyle: styleProfiles.dialogueStyle,
  // Read raw JSON text so corrupt stored payloads map to [] at load time.
  bannedPhrasesText: sql<string | null>`style_profiles.banned_phrases_json`,
  sampleText: styleProfiles.sampleText,
  createdAt: styleProfiles.createdAt,
  updatedAt: styleProfiles.updatedAt
}

/** Corrupt or non-array JSON degrades to an empty list instead of throwing. */
function decodeBannedPhrases(raw: string | null): string[] {
  if (raw === null) {
    return []
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) {
    return []
  }
  return parsed.filter((value): value is string => typeof value === 'string')
}

function toStyleProfileView(row: StyleProfileRow): StyleProfileView {
  return {
    id: row.id,
    scope: row.scope,
    entityId: row.entityId,
    name: row.name,
    pov: row.pov ?? '',
    tense: row.tense ?? '',
    narrativeDistance: row.narrativeDistance ?? '',
    tone: row.tone ?? '',
    sentenceRhythm: row.sentenceRhythm ?? '',
    vocabulary: row.vocabulary ?? '',
    dialogueStyle: row.dialogueStyle ?? '',
    bannedPhrases: decodeBannedPhrases(row.bannedPhrasesText),
    sampleText: row.sampleText ?? '',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}

/**
 * Preferred project row: the row referenced by `project.style_profile_id`
 * when it is project-scoped, otherwise the newest project-scoped row.
 */
function selectProjectStyleRow(
  executor: StyleDbExecutor,
  referencedId: string | null
): StyleProfileRow | undefined {
  if (referencedId !== null) {
    const referenced = executor
      .select(styleProfileSelection)
      .from(styleProfiles)
      .where(and(eq(styleProfiles.id, referencedId), eq(styleProfiles.scope, 'project')))
      .get()
    if (referenced !== undefined) {
      return referenced
    }
  }
  return executor
    .select(styleProfileSelection)
    .from(styleProfiles)
    .where(eq(styleProfiles.scope, 'project'))
    .orderBy(desc(styleProfiles.createdAt), sql`style_profiles.rowid desc`)
    .limit(1)
    .get()
}

/**
 * Persistent project-scoped style profile (M6, docs/02-data-model.md §4.2).
 * M6 stores at most one `scope='project'` row and links it from
 * `project.style_profile_id`; `character` scope is reserved for later releases.
 */
export class StyleProfileRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  /**
   * Current project style profile: follows `project.style_profile_id` when it
   * points to a project-scoped row, otherwise the newest project-scoped row.
   * Returns null when none exists; corrupt banned phrases become `[]`.
   */
  get(): StyleProfileView | null {
    const projectRow = this.db
      .select({ styleProfileId: project.styleProfileId })
      .from(project)
      .limit(1)
      .get()
    const row = selectProjectStyleRow(this.db, projectRow?.styleProfileId ?? null)
    return row === undefined ? null : toStyleProfileView(row)
  }

  /**
   * Validates the input with `StyleProfileInputSchema`, normalizes banned
   * phrases (trim, drop empties, preserve order), and upserts the single
   * project-scoped row, preserving its id/created_at on updates. The project's
   * `style_profile_id` is linked to the saved row in the same transaction.
   */
  save(input: StyleProfileInput): StyleProfileView {
    const parsed = StyleProfileInputSchema.parse(input)
    const bannedPhrases = parsed.bannedPhrases
      .map((phrase) => phrase.trim())
      .filter((phrase) => phrase !== '')
    const now = nowIso()

    return this.db.transaction((tx) => {
      const projectRow = tx
        .select({ id: project.id, styleProfileId: project.styleProfileId })
        .from(project)
        .limit(1)
        .get()
      if (projectRow === undefined) {
        throw new AppError('NOT_FOUND', '项目不存在')
      }

      const existing = selectProjectStyleRow(tx, projectRow.styleProfileId)
      const id = existing?.id ?? newId()

      if (existing === undefined) {
        tx.insert(styleProfiles)
          .values({
            id,
            scope: 'project',
            entityId: null,
            name: parsed.name,
            pov: parsed.pov,
            tense: parsed.tense,
            narrativeDistance: parsed.narrativeDistance,
            tone: parsed.tone,
            sentenceRhythm: parsed.sentenceRhythm,
            vocabulary: parsed.vocabulary,
            dialogueStyle: parsed.dialogueStyle,
            bannedPhrasesJson: bannedPhrases,
            sampleText: parsed.sampleText,
            createdAt: now,
            updatedAt: now
          })
          .run()
      } else {
        tx.update(styleProfiles)
          .set({
            name: parsed.name,
            pov: parsed.pov,
            tense: parsed.tense,
            narrativeDistance: parsed.narrativeDistance,
            tone: parsed.tone,
            sentenceRhythm: parsed.sentenceRhythm,
            vocabulary: parsed.vocabulary,
            dialogueStyle: parsed.dialogueStyle,
            bannedPhrasesJson: bannedPhrases,
            sampleText: parsed.sampleText,
            updatedAt: now
          })
          .where(eq(styleProfiles.id, existing.id))
          .run()
      }

      tx.update(project)
        .set({ styleProfileId: id, updatedAt: now })
        .where(eq(project.id, projectRow.id))
        .run()

      const saved = selectProjectStyleRow(tx, id)
      if (saved === undefined) {
        throw new AppError('INTERNAL', '文风档案保存失败')
      }
      return toStyleProfileView(saved)
    })
  }
}
