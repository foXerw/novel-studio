import {
  AppError,
  type AnchorHardness,
  type AnchorStatus,
  type AnchorType,
  type BibleEntryStatus,
  type DraftBibleKind,
  type EntityStatus,
  type EntityType,
  type FactPredicate,
  type NarrativeMode,
  type PlanItemStatus,
  type PlanLevel,
  type TruthStatus
} from '@novel-studio/core'
import { and, asc, eq, isNotNull, or, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  anchors,
  bibleEntries,
  chapters,
  chapterRevisions,
  entities,
  facts,
  foreshadows,
  planItems,
  project,
  summaries,
  volumes,
  type ForeshadowStatus
} from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'

/** Project metadata included in an export snapshot. */
export interface ExportSnapshotProject {
  id: string
  title: string
  genre: string | null
  premise: string | null
  targetLength: number | null
}

export interface ExportSnapshotVolume {
  id: string
  title: string
  order: number
  summary: string | null
}

export interface ExportSnapshotPlanItem {
  id: string
  parentId: string | null
  level: PlanLevel
  order: number
  title: string
  summary: string | null
  beats: string[]
  status: PlanItemStatus
}

export interface ExportSnapshotEntity {
  id: string
  type: EntityType
  name: string
  aliases: string[]
  summary: string
  status: EntityStatus
}

export interface ExportSnapshotBibleEntry {
  id: string
  entityId: string | null
  kind: DraftBibleKind
  title: string
  content: string
  status: BibleEntryStatus
}

export interface ExportSnapshotAnchor {
  id: string
  title: string
  description: string
  type: AnchorType
  hardness: AnchorHardness
  status: AnchorStatus
  approvedAt: string | null
}

export interface ExportSnapshotChapter {
  id: string
  order: number
  title: string
  volumeId: string | null
  volumeTitle: string | null
  wordCount: number
  summary: string | null
  content: string
}

export interface ExportSnapshotFact {
  id: string
  subjectId: string | null
  predicate: FactPredicate
  objectId: string | null
  value: string | null
  truthStatus: TruthStatus
  narrativeMode: NarrativeMode
  validFromTick: number | null
  validToTick: number | null
  assertedInChapterId: string | null
  revealedInOrder: number | null
  sourceQuote: string | null
}

export interface ExportSnapshotForeshadow {
  id: string
  title: string
  description: string | null
  status: ForeshadowStatus
  plantedChapterId: string | null
  resolvedChapterId: string | null
  dueByChapterId: string | null
  setupQuote: string | null
  payoffQuote: string | null
}

export interface ExportSnapshotSummary {
  chapterId: string
  order: number
  title: string
  content: string
  version: number
}

/** Complete canon snapshot assembled from `project.db` for export. */
export interface ExportSnapshotData {
  project: ExportSnapshotProject
  volumes: ExportSnapshotVolume[]
  planItems: ExportSnapshotPlanItem[]
  entities: ExportSnapshotEntity[]
  bibleEntries: ExportSnapshotBibleEntry[]
  anchors: ExportSnapshotAnchor[]
  chapters: ExportSnapshotChapter[]
  facts: ExportSnapshotFact[]
  foreshadows: ExportSnapshotForeshadow[]
  summaries: ExportSnapshotSummary[]
}

/** Corrupt or non-array JSON degrades to an empty string list. */
function decodeStringArray(raw: string | null): string[] {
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

/**
 * Read model for canon export snapshots. Every collection has a deterministic
 * order so repeated exports of the same project state produce identical files.
 */
export class ExportRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  /** Collects project metadata, canon chapters (with body), and ledgers. */
  collectSnapshot(): ExportSnapshotData {
    const projectRow = this.db
      .select({
        id: project.id,
        title: project.title,
        genre: project.genre,
        premise: project.premise,
        targetLength: project.targetLength
      })
      .from(project)
      .limit(1)
      .get()
    if (projectRow === undefined) {
      throw new AppError('NOT_FOUND', '项目不存在')
    }

    const volumeRows = this.db
      .select({
        id: volumes.id,
        title: volumes.title,
        order: volumes.order,
        summary: volumes.summary
      })
      .from(volumes)
      .orderBy(asc(volumes.order), sql`volumes.rowid asc`)
      .all()

    const planItemRows = this.db
      .select({
        id: planItems.id,
        parentId: planItems.parentId,
        level: planItems.level,
        order: planItems.order,
        title: planItems.title,
        summary: planItems.summary,
        beatsText: sql<string | null>`plan_items.beats_json`,
        status: planItems.status
      })
      .from(planItems)
      .orderBy(asc(planItems.order), sql`plan_items.rowid asc`)
      .all()

    const entityRows = this.db
      .select({
        id: entities.id,
        type: entities.type,
        name: entities.name,
        aliasesText: sql<string | null>`entities.aliases_json`,
        summary: entities.summary,
        status: entities.status
      })
      .from(entities)
      .orderBy(sql`entities.rowid asc`)
      .all()

    const bibleEntryRows = this.db
      .select({
        id: bibleEntries.id,
        entityId: bibleEntries.entityId,
        kind: bibleEntries.kind,
        title: bibleEntries.title,
        content: bibleEntries.content,
        status: bibleEntries.status
      })
      .from(bibleEntries)
      .orderBy(sql`bible_entries.rowid asc`)
      .all()

    const anchorRows = this.db
      .select({
        id: anchors.id,
        title: anchors.title,
        description: anchors.description,
        type: anchors.type,
        hardness: anchors.hardness,
        status: anchors.status,
        approvedAt: anchors.approvedAt
      })
      .from(anchors)
      .orderBy(sql`anchors.rowid asc`)
      .all()

    const summaryRows = this.db
      .select({
        chapterId: summaries.targetId,
        order: chapters.order,
        title: chapters.title,
        content: summaries.content,
        version: summaries.version
      })
      .from(summaries)
      .innerJoin(chapters, eq(chapters.id, summaries.targetId))
      .where(
        and(
          eq(summaries.scope, 'chapter'),
          eq(summaries.level, 1),
          eq(summaries.status, 'active'),
          isNotNull(chapters.canonRevisionId)
        )
      )
      .orderBy(asc(chapters.order), sql`summaries.rowid asc`)
      .all()
    const summaryByChapter = new Map(
      summaryRows.map((row) => [row.chapterId, row.content])
    )

    const chapterRows = this.db
      .select({
        id: chapters.id,
        order: chapters.order,
        title: chapters.title,
        volumeId: chapters.volumeId,
        volumeTitle: volumes.title,
        wordCount: sql<number>`case when ${chapters.status} = 'canon'
          then ${chapters.wordCount} else ${chapterRevisions.wordCount} end`,
        canonRevisionId: chapters.canonRevisionId,
        contentText: chapterRevisions.contentText
      })
      .from(chapters)
      .leftJoin(volumes, eq(volumes.id, chapters.volumeId))
      .leftJoin(chapterRevisions, and(
        eq(chapterRevisions.id, chapters.canonRevisionId),
        eq(chapterRevisions.chapterId, chapters.id),
        eq(chapterRevisions.status, 'canon')
      ))
      // A revision draft leaves the previous canon pointer valid until promotion.
      .where(or(eq(chapters.status, 'canon'), isNotNull(chapters.canonRevisionId)))
      .orderBy(asc(chapters.order), sql`chapters.rowid asc`)
      .all()

    const chapterSnapshots: ExportSnapshotChapter[] = chapterRows.map((row) => {
      if (row.canonRevisionId === null || row.contentText === null) {
        throw new AppError('INTERNAL', '定稿章节缺少定稿正文')
      }
      return {
        id: row.id,
        order: row.order,
        title: row.title,
        volumeId: row.volumeId,
        volumeTitle: row.volumeTitle,
        wordCount: row.wordCount,
        summary: summaryByChapter.get(row.id) ?? null,
        content: row.contentText
      }
    })

    const factRows = this.db
      .select({
        id: facts.id,
        subjectId: facts.subjectId,
        predicate: facts.predicate,
        objectId: facts.objectId,
        valueJson: facts.valueJson,
        truthStatus: facts.truthStatus,
        narrativeMode: facts.narrativeMode,
        validFromTick: facts.validFromTick,
        validToTick: facts.validToTick,
        assertedInChapterId: facts.assertedInChapterId,
        revealedInOrder: facts.revealedInOrder,
        sourceQuote: facts.sourceQuote
      })
      .from(facts)
      .where(eq(facts.status, 'active'))
      .orderBy(asc(facts.revealedInOrder), sql`facts.rowid asc`)
      .all()

    const foreshadowRows = this.db
      .select({
        id: foreshadows.id,
        title: foreshadows.title,
        description: foreshadows.description,
        status: foreshadows.status,
        plantedChapterId: foreshadows.plantedChapterId,
        resolvedChapterId: foreshadows.resolvedChapterId,
        dueByChapterId: foreshadows.dueByChapterId,
        setupQuote: foreshadows.setupQuote,
        payoffQuote: foreshadows.payoffQuote
      })
      .from(foreshadows)
      .orderBy(asc(foreshadows.createdAt), sql`foreshadows.rowid asc`)
      .all()

    return {
      project: projectRow,
      volumes: volumeRows.map((row) => ({
        id: row.id,
        title: row.title,
        order: row.order,
        summary: row.summary
      })),
      planItems: planItemRows.map((row) => ({
        id: row.id,
        parentId: row.parentId,
        level: row.level,
        order: row.order,
        title: row.title,
        summary: row.summary,
        beats: decodeStringArray(row.beatsText),
        status: row.status
      })),
      entities: entityRows.map((row) => ({
        id: row.id,
        type: row.type,
        name: row.name,
        aliases: decodeStringArray(row.aliasesText),
        summary: row.summary ?? '',
        status: row.status
      })),
      bibleEntries: bibleEntryRows.map((row) => ({
        id: row.id,
        entityId: row.entityId,
        kind: row.kind,
        title: row.title ?? '',
        content: row.content,
        status: row.status
      })),
      anchors: anchorRows.map((row) => ({
        id: row.id,
        title: row.title,
        description: row.description ?? '',
        type: row.type,
        hardness: row.hardness,
        status: row.status,
        approvedAt: row.approvedAt
      })),
      chapters: chapterSnapshots,
      facts: factRows.map((row) => ({
        id: row.id,
        subjectId: row.subjectId,
        predicate: row.predicate,
        objectId: row.objectId,
        value: decodeFactValue(row.valueJson),
        truthStatus: row.truthStatus,
        narrativeMode: row.narrativeMode,
        validFromTick: row.validFromTick,
        validToTick: row.validToTick,
        assertedInChapterId: row.assertedInChapterId,
        revealedInOrder: row.revealedInOrder,
        sourceQuote: row.sourceQuote
      })),
      foreshadows: foreshadowRows.map((row) => ({
        id: row.id,
        title: row.title,
        description: row.description,
        status: row.status,
        plantedChapterId: row.plantedChapterId,
        resolvedChapterId: row.resolvedChapterId,
        dueByChapterId: row.dueByChapterId,
        setupQuote: row.setupQuote,
        payoffQuote: row.payoffQuote
      })),
      summaries: summaryRows.map((row) => ({
        chapterId: row.chapterId,
        order: row.order,
        title: row.title,
        content: row.content,
        version: row.version
      }))
    }
  }
}
