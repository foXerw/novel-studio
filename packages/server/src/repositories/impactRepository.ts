import {
  AppError,
  ExtractionCandidateSchema,
  newId,
  nowIso,
  type ChangeSetScope,
  type ChangeSetView,
  type ChapterStatus,
  type ConsistencyOverview,
  type ExtractionCandidate,
  type ImpactEvidenceView,
  type ImpactItemView,
  type ImpactSeverity,
  type ImpactStatus,
  type StaleChapterView
} from '@novel-studio/core'
import { and, asc, desc, eq, gt, inArray, ne, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  chapters,
  chapterRevisions,
  changeSets,
  entities,
  extractionRuns,
  factCandidates,
  factDependencies,
  facts,
  foreshadowLinks,
  foreshadows,
  impactEvidence,
  impactItems,
  project
} from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'
import {
  deriveFactDependencyEdges,
  type FactDependencyEdge,
  type FactSnapshot,
  type ImpactItemDraft,
  type LostForeshadowPayoff
} from '../services/impactAnalysis'

/**
 * Minimal structural view of the Drizzle SQLite handle shared by
 * `BetterSQLite3Database` and its transaction object. Existing repositories
 * type transactions as
 * `Parameters<Parameters<BetterSQLite3Database['transaction']>[0]>[0]`; both
 * that handle and the repository's Drizzle database satisfy this subset.
 */
export type ImpactDbExecutor = Pick<
  BetterSQLite3Database,
  'select' | 'insert' | 'update' | 'delete'
>

/** A Drizzle executor or a raw better-sqlite3 handle accepted by loaders. */
export type ImpactDbHandle = ImpactDbExecutor | SqliteDatabase

/** Transaction-compatible handle for the M5 impact helpers. */
export type ImpactTransaction = ImpactDbExecutor

/** Resolves either a Drizzle db/transaction or a raw SQLite connection. */
function resolveExecutor(handle: ImpactDbHandle): ImpactDbExecutor {
  if ('select' in handle) {
    return handle
  }
  return drizzle(handle)
}

/** Loaded ledger and lookup snapshot used by commit and preview impact analysis. */
export interface ImpactSnapshotData {
  facts: FactSnapshot[]
  dependencies: FactDependencyEdge[]
  chaptersById: Map<string, { order: number; title: string }>
  entityNames: Map<string, string>
}

/** Input for `insertChangeSetInTx`. */
export interface InsertChangeSetInput {
  scope: ChangeSetScope
  targetId: string
  baseRevisionId: string | null
  newRevisionId: string | null
  summary: string
  items: readonly ImpactItemDraft[]
}

/** Item resolution actions exposed by the impact UI. */
export type ResolveImpactAction = 'dismiss' | 'exception'

/** Stored when committing a target chapter applies its pending impacts. */
export const CHAPTER_RECOMMITTED_RESOLUTION_REASON = '章节已重新定稿'

/** Candidates at or above this confidence are auto-applied on commit. */
const COMMIT_HIGH_CONFIDENCE = 0.8

const SEVERITY_RANK: Record<ImpactSeverity, number> = {
  blocker: 0,
  high: 1,
  medium: 2,
  low: 3
}

/** Keeps `IN (...)` parameter lists well below SQLite's variable limit. */
const IN_CLAUSE_CHUNK_SIZE = 500

/** Keeps multi-row `VALUES` inserts well below SQLite's variable limit. */
const BULK_INSERT_CHUNK_SIZE = 400

function chunkItems<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

function compareText(left: string, right: string): number {
  if (left === right) {
    return 0
  }
  return left < right ? -1 : 1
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

function loadActiveFactSnapshots(executor: ImpactDbExecutor): FactSnapshot[] {
  return executor
    .select()
    .from(facts)
    .where(eq(facts.status, 'active'))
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

function loadDependencyEdges(executor: ImpactDbExecutor): FactDependencyEdge[] {
  return executor
    .select({
      fromFactId: factDependencies.fromFactId,
      toFactId: factDependencies.toFactId,
      relation: factDependencies.relation,
      confidence: factDependencies.confidence,
      status: factDependencies.status
    })
    .from(factDependencies)
    .orderBy(sql`fact_dependencies.rowid asc`)
    .all()
}

/**
 * Loads the active ledger facts, every stored dependency edge, chapter lookup,
 * and entity-name map for deterministic impact analysis. Works inside a commit
 * transaction, against the repository's db, or with a raw SQLite handle.
 */
export function loadImpactSnapshot(handle: ImpactDbHandle): ImpactSnapshotData {
  const executor = resolveExecutor(handle)
  const chapterRows = executor
    .select({ id: chapters.id, order: chapters.order, title: chapters.title })
    .from(chapters)
    .orderBy(asc(chapters.order))
    .all()
  const entityRows = executor
    .select({ id: entities.id, name: entities.name })
    .from(entities)
    .orderBy(sql`entities.rowid asc`)
    .all()

  return {
    facts: loadActiveFactSnapshots(executor),
    dependencies: loadDependencyEdges(executor),
    chaptersById: new Map(
      chapterRows.map((row) => [row.id, { order: row.order, title: row.title }])
    ),
    entityNames: new Map(entityRows.map((row) => [row.id, row.name]))
  }
}

/**
 * Finds foreshadows planted in `chapterId` that were not re-planted by a
 * revision and still have payoff links in later chapters. Titles are compared
 * with the same trimmed `zh-CN` lowercase normalization callers use.
 */
export function loadLostForeshadowPayoffs(
  handle: ImpactDbHandle,
  chapterId: string,
  replantedTitles: ReadonlySet<string>
): LostForeshadowPayoff[] {
  const executor = resolveExecutor(handle)
  const chapter = executor
    .select({ order: chapters.order })
    .from(chapters)
    .where(eq(chapters.id, chapterId))
    .get()
  if (chapter === undefined) {
    return []
  }

  const rows = executor
    .select({
      foreshadowId: foreshadows.id,
      title: foreshadows.title,
      fallbackQuote: foreshadows.payoffQuote,
      linkQuote: foreshadowLinks.quote,
      payoffChapterId: chapters.id,
      payoffChapterTitle: chapters.title,
      payoffChapterOrder: chapters.order
    })
    .from(foreshadowLinks)
    .innerJoin(foreshadows, eq(foreshadows.id, foreshadowLinks.foreshadowId))
    .innerJoin(chapters, eq(chapters.id, foreshadowLinks.chapterId))
    .where(
      and(
        eq(foreshadows.plantedChapterId, chapterId),
        eq(foreshadowLinks.kind, 'payoff'),
        gt(chapters.order, chapter.order)
      )
    )
    .orderBy(
      asc(chapters.order),
      sql`foreshadows.rowid asc`,
      sql`foreshadow_links.rowid asc`
    )
    .all()

  const result: LostForeshadowPayoff[] = []
  for (const row of rows) {
    const normalizedTitle = row.title.trim().toLocaleLowerCase('zh-CN')
    if (replantedTitles.has(normalizedTitle)) {
      continue
    }
    result.push({
      foreshadowId: row.foreshadowId,
      title: row.title,
      payoffChapterId: row.payoffChapterId,
      payoffChapterTitle: row.payoffChapterTitle,
      payoffChapterOrder: row.payoffChapterOrder,
      payoffQuote: row.linkQuote ?? row.fallbackQuote ?? null
    })
  }
  return result
}

/**
 * Marks chapters stale without resetting the original `stale_since` timestamp,
 * so consistency debt keeps its first occurrence across repeated revisions.
 * Ready analyses of marked chapters' draft revisions are invalidated as well:
 * a draft analyzed against the pre-change ledger may not clear debt on commit.
 * Canon revisions and other chapters' drafts are untouched.
 */
export function markChaptersStaleInTx(
  handle: ImpactDbHandle,
  chapterIds: readonly string[],
  now: string
): void {
  const ids = [...new Set(chapterIds)]
  if (ids.length === 0) {
    return
  }
  const tx = resolveExecutor(handle)
  for (const chunk of chunkItems(ids, IN_CLAUSE_CHUNK_SIZE)) {
    tx.update(chapters)
      .set({
        consistencyStatus: 'stale',
        staleSince: sql`COALESCE(${chapters.staleSince}, ${now})`,
        updatedAt: now
      })
      .where(inArray(chapters.id, chunk))
      .run()
    tx.update(chapterRevisions)
      .set({ analysisStatus: 'stale', analysisError: null })
      .where(
        and(
          inArray(chapterRevisions.chapterId, chunk),
          eq(chapterRevisions.status, 'draft'),
          eq(chapterRevisions.analysisStatus, 'ready')
        )
      )
      .run()
  }
}

/**
 * Persists one revision/fact-correction change set with its impact items and
 * evidence, then marks every distinct downstream target chapter stale. An
 * empty-item change set is recorded directly as applied.
 */
export function insertChangeSetInTx(
  handle: ImpactDbHandle,
  input: InsertChangeSetInput,
  now: string,
  idFactory: () => string = newId
): { changeSetId: string; itemIds: string[] } {
  const tx = resolveExecutor(handle)
  const changeSetId = idFactory()
  const hasItems = input.items.length > 0
  tx.insert(changeSets)
    .values({
      id: changeSetId,
      scope: input.scope,
      targetId: input.targetId,
      baseRevisionId: input.baseRevisionId,
      newRevisionId: input.newRevisionId,
      status: hasItems ? 'ready' : 'applied',
      summary: input.summary,
      createdAt: now,
      appliedAt: hasItems ? null : now
    })
    .run()

  const itemRows = input.items.map((item) => ({ id: idFactory(), item }))
  if (itemRows.length > 0) {
    const itemInsertRows = itemRows.map(({ id, item }) => ({
      id,
      changeSetId,
      targetType: item.targetType,
      targetId: item.targetId,
      severity: item.severity,
      reason: item.reason,
      suggestedFix: item.suggestedFix,
      autoFixable: item.autoFixable,
      status: 'pending' as const,
      createdAt: now,
      updatedAt: now,
      resolutionReason: null,
      resolvedAt: null
    }))
    for (const chunk of chunkItems(itemInsertRows, BULK_INSERT_CHUNK_SIZE)) {
      tx.insert(impactItems).values(chunk).run()
    }

    const evidenceRows = itemRows.flatMap(({ id, item }) =>
      item.evidence.map((evidence) => ({
        id: idFactory(),
        impactItemId: id,
        evidenceType: evidence.evidenceType,
        evidenceId: evidence.evidenceId,
        quote: evidence.quote,
        createdAt: now
      }))
    )
    for (const chunk of chunkItems(evidenceRows, BULK_INSERT_CHUNK_SIZE)) {
      tx.insert(impactEvidence).values(chunk).run()
    }

    const staleChapterIds = [
      ...new Set(itemRows.map(({ item }) => item.targetChapterId))
    ]
    markChaptersStaleInTx(tx, staleChapterIds, now)
  }

  return { changeSetId, itemIds: itemRows.map(({ id }) => id) }
}

interface ChangeSetCounts {
  total: number
  pending: number
  applied: number
}

function countItemsByChangeSet(
  tx: ImpactDbExecutor,
  changeSetIds: readonly string[]
): Map<string, ChangeSetCounts> {
  const counts = new Map<string, ChangeSetCounts>()
  if (changeSetIds.length === 0) {
    return counts
  }
  const grouped = chunkItems([...changeSetIds], IN_CLAUSE_CHUNK_SIZE).flatMap((chunk) =>
    tx
      .select({
        changeSetId: impactItems.changeSetId,
        status: impactItems.status,
        count: sql<number>`count(*)`
      })
      .from(impactItems)
      .where(inArray(impactItems.changeSetId, chunk))
      .groupBy(impactItems.changeSetId, impactItems.status)
      .all()
  )
  for (const row of grouped) {
    const entry = counts.get(row.changeSetId) ?? { total: 0, pending: 0, applied: 0 }
    entry.total += row.count
    if (row.status === 'pending') {
      entry.pending += row.count
    } else if (row.status === 'applied') {
      entry.applied += row.count
    }
    counts.set(row.changeSetId, entry)
  }
  return counts
}

/**
 * Rewrites terminal change-set statuses after items are resolved: a set with
 * no pending items becomes `applied` when at least one item was applied and
 * `dismissed` otherwise. Existing `applied_at` is preserved.
 */
export function refreshChangeSetStatusesInTx(
  handle: ImpactDbHandle,
  changeSetIds: readonly string[],
  now: string
): void {
  const tx = resolveExecutor(handle)
  const ids = [...new Set(changeSetIds)]
  if (ids.length === 0) {
    return
  }
  const rows = chunkItems(ids, IN_CLAUSE_CHUNK_SIZE).flatMap((chunk) =>
    tx
      .select({
        id: changeSets.id,
        status: changeSets.status,
        appliedAt: changeSets.appliedAt
      })
      .from(changeSets)
      .where(inArray(changeSets.id, chunk))
      .all()
  )
  const counts = countItemsByChangeSet(tx, ids)
  for (const row of rows) {
    const entry = counts.get(row.id) ?? { total: 0, pending: 0, applied: 0 }
    if (entry.pending > 0) {
      continue
    }
    // An itemless change set written by insertChangeSetInTx is already applied;
    // keep that terminal state consistent across refreshes.
    const keepApplied = entry.total === 0 && row.status === 'applied'
    const nextStatus = keepApplied || entry.applied > 0 ? 'applied' : 'dismissed'
    const nextAppliedAt =
      nextStatus === 'applied' ? (row.appliedAt ?? now) : row.appliedAt
    tx.update(changeSets)
      .set({ status: nextStatus, appliedAt: nextAppliedAt })
      .where(eq(changeSets.id, row.id))
      .run()
  }
}

/**
 * Applies every pending chapter-targeted impact for a recommitted chapter and
 * refreshes the owning change sets. Returns the number of items changed.
 */
export function markChapterImpactsAppliedInTx(
  handle: ImpactDbHandle,
  chapterId: string,
  now: string
): number {
  const tx = resolveExecutor(handle)
  const pendingRows = tx
    .select({ id: impactItems.id, changeSetId: impactItems.changeSetId })
    .from(impactItems)
    .where(
      and(
        eq(impactItems.targetType, 'chapter'),
        eq(impactItems.targetId, chapterId),
        eq(impactItems.status, 'pending')
      )
    )
    .all()
  if (pendingRows.length === 0) {
    return 0
  }
  let changed = 0
  for (const chunk of chunkItems(
    pendingRows.map((row) => row.id),
    IN_CLAUSE_CHUNK_SIZE
  )) {
    const result = tx
      .update(impactItems)
      .set({
        status: 'applied',
        resolutionReason: CHAPTER_RECOMMITTED_RESOLUTION_REASON,
        resolvedAt: now,
        updatedAt: now
      })
      .where(and(inArray(impactItems.id, chunk), eq(impactItems.status, 'pending')))
      .run()
    changed += result.changes
  }
  refreshChangeSetStatusesInTx(
    tx,
    [...new Set(pendingRows.map((row) => row.changeSetId))],
    now
  )
  return changed
}

function dependencyKey(edge: {
  fromFactId: string
  toFactId: string
  relation: string
}): string {
  return `${edge.fromFactId}\u0000${edge.toFactId}\u0000${edge.relation}`
}

/**
 * Replaces all rule-derived dependency edges from the active ledger, keeping
 * extracted/manual edges and skipping any rule edge whose `(from, to, relation)`
 * key already exists from a non-rule source. Returns the number inserted.
 */
export function rebuildRuleDependenciesInTx(
  handle: ImpactDbHandle,
  now: string,
  idFactory: () => string = newId
): number {
  const tx = resolveExecutor(handle)
  tx.delete(factDependencies).where(eq(factDependencies.source, 'rule')).run()

  const derived = deriveFactDependencyEdges(loadActiveFactSnapshots(tx))
  const existing = tx
    .select({
      fromFactId: factDependencies.fromFactId,
      toFactId: factDependencies.toFactId,
      relation: factDependencies.relation
    })
    .from(factDependencies)
    .where(ne(factDependencies.source, 'rule'))
    .all()
  const present = new Set(existing.map(dependencyKey))
  const toInsert = derived.filter((edge) => !present.has(dependencyKey(edge)))
  if (toInsert.length === 0) {
    return 0
  }

  const insertRows = toInsert.map((edge) => ({
    id: idFactory(),
    fromFactId: edge.fromFactId,
    toFactId: edge.toFactId,
    relation: edge.relation,
    confidence: edge.confidence,
    source: edge.source,
    status: edge.status,
    createdAt: now
  }))
  for (const chunk of chunkItems(insertRows, BULK_INSERT_CHUNK_SIZE)) {
    tx.insert(factDependencies).values(chunk).run()
  }
  return toInsert.length
}

type ImpactItemRow = typeof impactItems.$inferSelect

function toImpactItemViews(
  executor: ImpactDbExecutor,
  rows: readonly ImpactItemRow[]
): ImpactItemView[] {
  if (rows.length === 0) {
    return []
  }

  const factIds = [
    ...new Set(
      rows.filter((row) => row.targetType === 'fact').map((row) => row.targetId)
    )
  ]
  const factChapterIds = new Map<string, string | null>()
  for (const chunk of chunkItems(factIds, IN_CLAUSE_CHUNK_SIZE)) {
    const factRows = executor
      .select({ id: facts.id, assertedInChapterId: facts.assertedInChapterId })
      .from(facts)
      .where(inArray(facts.id, chunk))
      .all()
    for (const fact of factRows) {
      factChapterIds.set(fact.id, fact.assertedInChapterId)
    }
  }

  const chapterIds = new Set<string>()
  for (const row of rows) {
    if (row.targetType === 'chapter') {
      chapterIds.add(row.targetId)
    } else if (row.targetType === 'fact') {
      const chapterId = factChapterIds.get(row.targetId)
      if (chapterId !== null && chapterId !== undefined) {
        chapterIds.add(chapterId)
      }
    }
  }
  const chapterById = new Map<string, { title: string; status: ChapterStatus }>()
  for (const chunk of chunkItems([...chapterIds], IN_CLAUSE_CHUNK_SIZE)) {
    const chapterRows = executor
      .select({ id: chapters.id, title: chapters.title, status: chapters.status })
      .from(chapters)
      .where(inArray(chapters.id, chunk))
      .all()
    for (const chapter of chapterRows) {
      chapterById.set(chapter.id, { title: chapter.title, status: chapter.status })
    }
  }

  const evidenceByItem = new Map<string, ImpactEvidenceView[]>()
  const evidenceRows = chunkItems(
    rows.map((row) => row.id),
    IN_CLAUSE_CHUNK_SIZE
  )
    .flatMap((chunk) =>
      executor
        .select({
          id: impactEvidence.id,
          impactItemId: impactEvidence.impactItemId,
          evidenceType: impactEvidence.evidenceType,
          evidenceId: impactEvidence.evidenceId,
          quote: impactEvidence.quote,
          createdAt: impactEvidence.createdAt,
          sortRowid: sql<number>`impact_evidence.rowid`
        })
        .from(impactEvidence)
        .where(inArray(impactEvidence.impactItemId, chunk))
        .all()
    )
    // Chunked queries lose the global SQL ORDER BY; restore the exact
    // `created_at ASC, rowid ASC` ordering across all chunks.
    .sort(
      (left, right) =>
        compareText(left.createdAt, right.createdAt) ||
        left.sortRowid - right.sortRowid
    )
  for (const evidence of evidenceRows) {
    const view: ImpactEvidenceView = {
      id: evidence.id,
      evidenceType: evidence.evidenceType,
      evidenceId: evidence.evidenceId,
      quote: evidence.quote
    }
    const list = evidenceByItem.get(evidence.impactItemId)
    if (list === undefined) {
      evidenceByItem.set(evidence.impactItemId, [view])
    } else {
      list.push(view)
    }
  }

  return rows.map((row) => {
    let targetChapterId: string | null = null
    if (row.targetType === 'chapter') {
      targetChapterId = row.targetId
    } else if (row.targetType === 'fact') {
      targetChapterId = factChapterIds.get(row.targetId) ?? null
    }
    const targetChapter =
      targetChapterId === null ? undefined : chapterById.get(targetChapterId)
    return {
      id: row.id,
      changeSetId: row.changeSetId,
      targetType: row.targetType,
      targetId: row.targetId,
      targetChapterId,
      targetChapterTitle: targetChapter?.title ?? null,
      targetChapterStatus: targetChapter?.status ?? null,
      severity: row.severity,
      reason: row.reason,
      suggestedFix: row.suggestedFix ?? '',
      autoFixable: row.autoFixable,
      status: row.status,
      resolutionReason: row.resolutionReason,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      evidence: evidenceByItem.get(row.id) ?? []
    }
  })
}

function emptyChangeSetCounts(): ChangeSetView['counts'] {
  return { total: 0, pending: 0, applied: 0, dismissed: 0, exception: 0 }
}

/**
 * M5 impact persistence and read model: rule dependency rebuilds, overview
 * queries over consistency debt/change sets/impacts, and author resolution.
 */
export class ImpactRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  /** Rebuilds rule-derived dependency edges in one transaction. */
  rebuildRuleDependencies(): number {
    const now = nowIso()
    return this.db.transaction((tx) => rebuildRuleDependenciesInTx(tx, now))
  }

  /** Loads the active ledger snapshot used by preview and commit analysis. */
  getImpactSnapshot(): ImpactSnapshotData {
    return loadImpactSnapshot(this.db)
  }

  /** Foreshadows removed by a revision that still have later payoff links. */
  listLostForeshadowPayoffs(
    chapterId: string,
    replantedTitles: ReadonlySet<string>
  ): LostForeshadowPayoff[] {
    return loadLostForeshadowPayoffs(this.db, chapterId, replantedTitles)
  }

  /**
   * Candidates of the latest completed extraction run for a chapter revision
   * that Canon commit would apply: non-rejected rows that were explicitly
   * accepted or reach the 0.8 confidence threshold. Insertion order is kept.
   */
  listAppliedCandidatesForRevision(
    chapterId: string,
    revisionId: string
  ): ExtractionCandidate[] {
    const latestRun = this.db
      .select({ id: extractionRuns.id })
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
      return []
    }

    const rows = this.db
      .select({
        kind: factCandidates.kind,
        // Select raw JSON text: Drizzle's JSON-mode mapper would throw a
        // SyntaxError before the author-facing corrupt-payload error.
        payloadText: sql<string>`fact_candidates.payload_json`,
        confidence: factCandidates.confidence,
        status: factCandidates.status
      })
      .from(factCandidates)
      .where(eq(factCandidates.extractionRunId, latestRun.id))
      .orderBy(sql`fact_candidates.rowid asc`)
      .all()

    const applied: ExtractionCandidate[] = []
    for (const row of rows) {
      // A rejection wins over confidence and is never applied.
      if (row.status === 'rejected') {
        continue
      }
      let candidate: ExtractionCandidate
      try {
        const data: unknown = JSON.parse(row.payloadText)
        candidate = ExtractionCandidateSchema.parse({
          kind: row.kind,
          data
        })
      } catch {
        throw new AppError('INVALID_INPUT', '抽取候选数据损坏，请重新分析')
      }
      if (row.status !== 'accepted') {
        const confidence = row.confidence ?? candidate.data.confidence
        if (confidence < COMMIT_HIGH_CONFIDENCE) {
          continue
        }
      }
      applied.push(candidate)
    }
    return applied
  }

  /** Project-level consistency debt read model for the overview dashboard. */
  getOverview(): ConsistencyOverview {
    const ledgerVersion =
      this.db
        .select({ ledgerVersion: project.ledgerVersion })
        .from(project)
        .limit(1)
        .get()?.ledgerVersion ?? 0

    const chapterRows = this.db
      .select()
      .from(chapters)
      .orderBy(asc(chapters.order))
      .all()

    const pendingGroups = this.db
      .select({
        targetId: impactItems.targetId,
        severity: impactItems.severity,
        count: sql<number>`count(*)`
      })
      .from(impactItems)
      .where(
        and(
          eq(impactItems.targetType, 'chapter'),
          eq(impactItems.status, 'pending')
        )
      )
      .groupBy(impactItems.targetId, impactItems.severity)
      .all()
    const pendingCountByChapter = new Map<string, number>()
    const maxSeverityByChapter = new Map<string, ImpactSeverity>()
    for (const row of pendingGroups) {
      pendingCountByChapter.set(
        row.targetId,
        (pendingCountByChapter.get(row.targetId) ?? 0) + row.count
      )
      const current = maxSeverityByChapter.get(row.targetId)
      if (current === undefined || SEVERITY_RANK[row.severity] < SEVERITY_RANK[current]) {
        maxSeverityByChapter.set(row.targetId, row.severity)
      }
    }
    const staleChapters: StaleChapterView[] = chapterRows
      .filter(
        (row) =>
          row.consistencyStatus === 'stale' || row.consistencyStatus === 'repairing'
      )
      .map((row) => ({
        chapterId: row.id,
        order: row.order,
        title: row.title,
        staleSince: row.staleSince,
        pendingImpacts: pendingCountByChapter.get(row.id) ?? 0,
        maxSeverity: maxSeverityByChapter.get(row.id) ?? null
      }))

    const chapterTitles = new Map(chapterRows.map((row) => [row.id, row.title]))
    const groupedCounts = this.db
      .select({
        changeSetId: impactItems.changeSetId,
        status: impactItems.status,
        count: sql<number>`count(*)`
      })
      .from(impactItems)
      .groupBy(impactItems.changeSetId, impactItems.status)
      .all()
    const countsBySet = new Map<string, ChangeSetView['counts']>()
    for (const row of groupedCounts) {
      const counts = countsBySet.get(row.changeSetId) ?? emptyChangeSetCounts()
      counts.total += row.count
      counts[row.status] += row.count
      countsBySet.set(row.changeSetId, counts)
    }
    const changeSetRows = this.db
      .select()
      .from(changeSets)
      .orderBy(desc(changeSets.createdAt), sql`change_sets.rowid desc`)
      .all()
    const changeSetViews: ChangeSetView[] = changeSetRows.map((row) => ({
      id: row.id,
      scope: row.scope,
      targetId: row.targetId,
      targetTitle: row.scope === 'chapter' ? (chapterTitles.get(row.targetId) ?? null) : null,
      baseRevisionId: row.baseRevisionId,
      newRevisionId: row.newRevisionId,
      status: row.status,
      summary: row.summary ?? '',
      createdAt: row.createdAt,
      appliedAt: row.appliedAt,
      counts: countsBySet.get(row.id) ?? emptyChangeSetCounts()
    }))

    const itemRows = this.db
      .select()
      .from(impactItems)
      .orderBy(
        sql`CASE ${impactItems.status} WHEN 'pending' THEN 0 ELSE 1 END`,
        sql`CASE ${impactItems.severity} WHEN 'blocker' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END`,
        desc(impactItems.createdAt),
        sql`impact_items.rowid desc`
      )
      .all()

    return {
      ledgerVersion,
      staleChapters,
      changeSets: changeSetViews,
      impactItems: toImpactItemViews(this.db, itemRows)
    }
  }

  /** One impact item in overview view shape, or null when it does not exist. */
  getImpactItem(itemId: string): ImpactItemView | null {
    const row = this.db
      .select()
      .from(impactItems)
      .where(eq(impactItems.id, itemId))
      .get()
    if (row === undefined) {
      return null
    }
    return toImpactItemViews(this.db, [row])[0] ?? null
  }

  /**
   * Resolves a pending impact item as dismissed or an author exception and
   * refreshes its change set status in the same transaction.
   */
  resolveImpactItem(itemId: string, action: ResolveImpactAction, reason: string): void {
    const now = nowIso()
    this.db.transaction((tx) => {
      const row = tx
        .select({
          id: impactItems.id,
          status: impactItems.status,
          changeSetId: impactItems.changeSetId
        })
        .from(impactItems)
        .where(eq(impactItems.id, itemId))
        .get()
      if (row === undefined) {
        throw new AppError('NOT_FOUND', '影响项不存在')
      }
      if (row.status !== 'pending') {
        throw new AppError('INVALID_INPUT', '只能处理待处理的影响项')
      }
      const nextStatus: ImpactStatus =
        action === 'dismiss' ? 'dismissed' : 'exception'
      tx.update(impactItems)
        .set({
          status: nextStatus,
          resolutionReason: reason,
          resolvedAt: now,
          updatedAt: now
        })
        .where(eq(impactItems.id, itemId))
        .run()
      refreshChangeSetStatusesInTx(tx, [row.changeSetId], now)
    })
  }
}
