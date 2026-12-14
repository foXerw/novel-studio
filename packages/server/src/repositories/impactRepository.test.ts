import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  ConsistencyOverviewSchema,
  nowIso,
  type CandidateKind,
  type CandidateStatus,
  type ChangeSetScope,
  type ChangeSetStatus,
  type ChapterConsistencyStatus,
  type ChapterStatus,
  type ExtractedFact,
  type FactDependencyRelation,
  type FactDependencySource,
  type FactDependencyStatus,
  type FactPredicate,
  type ForeshadowAction,
  type ImpactEvidenceType,
  type ImpactSeverity,
  type ImpactStatus,
  type ImpactTargetType,
  type NarrativeMode,
  type TruthStatus
} from '@novel-studio/core'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { describe, expect, it } from 'vitest'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import type {
  FactSnapshot,
  ImpactItemDraft,
  LostForeshadowPayoff
} from '../services/impactAnalysis'
import {
  ImpactRepository,
  insertChangeSetInTx,
  loadImpactSnapshot,
  loadLostForeshadowPayoffs,
  markChapterImpactsAppliedInTx,
  markChaptersStaleInTx,
  rebuildRuleDependenciesInTx,
  refreshChangeSetStatusesInTx
} from './impactRepository'

interface Fixture {
  dir: string
  sqlite: SqliteDatabase
  db: BetterSQLite3Database
  repo: ImpactRepository
}

function createFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-impact-repo-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)
  return { dir, sqlite, db: drizzle(sqlite), repo: new ImpactRepository(sqlite) }
}

function dispose(fixture: Fixture): void {
  fixture.sqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function queryRows<T>(
  sqlite: SqliteDatabase,
  sql: string,
  ...params: unknown[]
): T[] {
  return sqlite.prepare<unknown[], T>(sql).all(...params)
}

function queryRow<T>(
  sqlite: SqliteDatabase,
  sql: string,
  ...params: unknown[]
): T | undefined {
  return sqlite.prepare<unknown[], T>(sql).get(...params)
}

function run(sqlite: SqliteDatabase, sql: string, ...params: unknown[]): void {
  sqlite.prepare<unknown[]>(sql).run(...params)
}

function captureError(action: () => unknown): AppError {
  try {
    action()
  } catch (error) {
    if (error instanceof AppError) {
      return error
    }
    throw error
  }
  throw new Error('Expected an AppError')
}

function insertProject(sqlite: SqliteDatabase, ledgerVersion: number): void {
  const now = nowIso()
  run(
    sqlite,
    `INSERT INTO project (id, title, ledger_version, created_at, updated_at)
     VALUES ('project-1', '测试项目', ?, ?, ?)`,
    ledgerVersion,
    now,
    now
  )
}

function insertEntity(sqlite: SqliteDatabase, id: string, name = id, type = 'character'): void {
  const now = nowIso()
  run(
    sqlite,
    `INSERT INTO entities (id, type, name, aliases_json, status, created_at, updated_at)
     VALUES (?, ?, ?, '[]', 'active', ?, ?)`,
    id,
    type,
    name,
    now,
    now
  )
}

interface ChapterSeed {
  id: string
  order: number
  title?: string
  status?: ChapterStatus
  consistencyStatus?: ChapterConsistencyStatus
  staleSince?: string | null
  createdAt?: string
  updatedAt?: string
}

function insertChapter(sqlite: SqliteDatabase, seed: ChapterSeed): void {
  const now = nowIso()
  const title = seed.title ?? seed.id
  run(
    sqlite,
    `INSERT INTO plan_items (id, level, "order", title, status, source, created_at, updated_at)
     VALUES (?, 'chapter', ?, ?, 'approved', 'user', ?, ?)`,
    seed.id,
    seed.order,
    title,
    now,
    now
  )
  run(
    sqlite,
    `INSERT INTO chapters
       (id, "order", title, status, consistency_status, stale_since, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    seed.id,
    seed.order,
    title,
    seed.status ?? 'canon',
    seed.consistencyStatus ?? 'ok',
    seed.staleSince ?? null,
    seed.createdAt ?? now,
    seed.updatedAt ?? now
  )
}

interface RevisionSeed {
  id: string
  chapterId: string
  revisionNo: number
  status?: 'draft' | 'canon'
  analysisStatus?: 'none' | 'running' | 'ready' | 'stale' | 'error'
  analysisError?: string | null
}

function insertRevision(sqlite: SqliteDatabase, seed: RevisionSeed): void {
  const now = nowIso()
  run(
    sqlite,
    `INSERT INTO chapter_revisions
       (id, chapter_id, revision_no, content_text, source, status, word_count,
        analysis_status, analysis_error, created_at)
     VALUES (?, ?, ?, '正文', 'ai', ?, 2, ?, ?, ?)`,
    seed.id,
    seed.chapterId,
    seed.revisionNo,
    seed.status ?? 'draft',
    seed.analysisStatus ?? 'none',
    seed.analysisError ?? null,
    now
  )
}

interface FactSeed {
  id: string
  subjectId?: string | null
  predicate?: FactPredicate
  objectId?: string | null
  value?: string | null
  rawValueJson?: string | null
  validFromTick?: number | null
  validToTick?: number | null
  timePrecision?: 'exact' | 'approx' | 'unknown'
  assertedInChapterId?: string | null
  sourceQuote?: string | null
  sourceRevisionId?: string | null
  narrativeMode?: NarrativeMode
  truthStatus?: TruthStatus
  confidence?: number
  status?: 'active' | 'superseded' | 'retconned'
  createdAt?: string
  updatedAt?: string
}

function insertFact(sqlite: SqliteDatabase, seed: FactSeed): void {
  const now = nowIso()
  let valueJson: string | null
  if (seed.rawValueJson !== undefined) {
    valueJson = seed.rawValueJson
  } else if (seed.value === undefined || seed.value === null) {
    valueJson = null
  } else {
    valueJson = JSON.stringify(seed.value)
  }
  run(
    sqlite,
    `INSERT INTO facts (
       id, subject_id, predicate, object_id, value_json, valid_from_tick, valid_to_tick,
       time_precision, asserted_in_chapter_id, source_revision_id, source_quote,
       narrative_mode, truth_status, confidence, status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    seed.id,
    seed.subjectId ?? null,
    seed.predicate ?? 'status',
    seed.objectId ?? null,
    valueJson,
    seed.validFromTick ?? null,
    seed.validToTick ?? null,
    seed.timePrecision ?? 'unknown',
    seed.assertedInChapterId ?? null,
    seed.sourceRevisionId ?? null,
    seed.sourceQuote ?? null,
    seed.narrativeMode ?? 'reality',
    seed.truthStatus ?? 'true',
    seed.confidence ?? 0.9,
    seed.status ?? 'active',
    seed.createdAt ?? now,
    seed.updatedAt ?? now
  )
}

interface DependencySeed {
  id: string
  fromFactId: string
  toFactId: string
  relation?: FactDependencyRelation
  confidence?: number
  source?: FactDependencySource
  status?: FactDependencyStatus
  createdAt?: string
}

function insertDependency(sqlite: SqliteDatabase, seed: DependencySeed): void {
  run(
    sqlite,
    `INSERT INTO fact_dependencies
       (id, from_fact_id, to_fact_id, relation, confidence, source, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    seed.id,
    seed.fromFactId,
    seed.toFactId,
    seed.relation ?? 'requires',
    seed.confidence ?? 1,
    seed.source ?? 'manual',
    seed.status ?? 'active',
    seed.createdAt ?? nowIso()
  )
}

interface ChangeSetSeed {
  id: string
  scope?: ChangeSetScope
  targetId: string
  baseRevisionId?: string | null
  newRevisionId?: string | null
  status?: ChangeSetStatus
  summary?: string | null
  createdAt?: string
  appliedAt?: string | null
}

function insertChangeSet(sqlite: SqliteDatabase, seed: ChangeSetSeed): void {
  run(
    sqlite,
    `INSERT INTO change_sets
       (id, scope, target_id, base_revision_id, new_revision_id, status, summary,
        created_at, applied_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    seed.id,
    seed.scope ?? 'chapter',
    seed.targetId,
    seed.baseRevisionId ?? null,
    seed.newRevisionId ?? null,
    seed.status ?? 'ready',
    seed.summary ?? null,
    seed.createdAt ?? nowIso(),
    seed.appliedAt ?? null
  )
}

interface ImpactItemSeed {
  id: string
  changeSetId: string
  targetType?: ImpactTargetType
  targetId: string
  severity: ImpactSeverity
  reason?: string
  suggestedFix?: string | null
  autoFixable?: boolean
  status?: ImpactStatus
  createdAt?: string
  updatedAt?: string
  resolutionReason?: string | null
  resolvedAt?: string | null
}

function insertImpactItem(sqlite: SqliteDatabase, seed: ImpactItemSeed): void {
  const createdAt = seed.createdAt ?? nowIso()
  run(
    sqlite,
    `INSERT INTO impact_items (
       id, change_set_id, target_type, target_id, severity, reason, suggested_fix,
       auto_fixable, status, created_at, updated_at, resolution_reason, resolved_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    seed.id,
    seed.changeSetId,
    seed.targetType ?? 'chapter',
    seed.targetId,
    seed.severity,
    seed.reason ?? `原因-${seed.id}`,
    seed.suggestedFix ?? null,
    seed.autoFixable === true ? 1 : 0,
    seed.status ?? 'pending',
    createdAt,
    seed.updatedAt ?? createdAt,
    seed.resolutionReason ?? null,
    seed.resolvedAt ?? null
  )
}

interface EvidenceSeed {
  id: string
  impactItemId: string
  evidenceType?: ImpactEvidenceType
  evidenceId?: string | null
  quote?: string | null
  createdAt?: string
}

function insertEvidence(sqlite: SqliteDatabase, seed: EvidenceSeed): void {
  run(
    sqlite,
    `INSERT INTO impact_evidence
       (id, impact_item_id, evidence_type, evidence_id, quote, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    seed.id,
    seed.impactItemId,
    seed.evidenceType ?? 'fact',
    seed.evidenceId ?? null,
    seed.quote ?? null,
    seed.createdAt ?? nowIso()
  )
}

interface ExtractionRunSeed {
  id: string
  chapterId: string
  revisionId: string
  status?: 'running' | 'done' | 'error' | 'cancelled'
  startedAt?: string | null
  finishedAt?: string | null
}

function insertExtractionRun(sqlite: SqliteDatabase, seed: ExtractionRunSeed): void {
  run(
    sqlite,
    `INSERT INTO extraction_runs
       (id, chapter_id, revision_id, status, started_at, finished_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    seed.id,
    seed.chapterId,
    seed.revisionId,
    seed.status ?? 'done',
    seed.startedAt ?? nowIso(),
    seed.finishedAt ?? null
  )
}

interface CandidateSeed {
  id: string
  extractionRunId: string
  chapterId: string
  revisionId: string
  kind?: CandidateKind
  payload?: unknown
  rawPayloadJson?: string
  confidence?: number | null
  sourceQuote?: string | null
  status?: CandidateStatus
  createdAt?: string
  resolvedAt?: string | null
}

function insertCandidate(sqlite: SqliteDatabase, seed: CandidateSeed): void {
  const payloadJson =
    seed.rawPayloadJson !== undefined ? seed.rawPayloadJson : JSON.stringify(seed.payload)
  run(
    sqlite,
    `INSERT INTO fact_candidates (
       id, extraction_run_id, chapter_id, revision_id, kind, payload_json, confidence,
       source_quote, status, created_at, resolved_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    seed.id,
    seed.extractionRunId,
    seed.chapterId,
    seed.revisionId,
    seed.kind ?? 'fact',
    payloadJson,
    seed.confidence === undefined ? null : seed.confidence,
    seed.sourceQuote ?? null,
    seed.status ?? 'pending',
    seed.createdAt ?? nowIso(),
    seed.resolvedAt ?? null
  )
}

function factPayload(
  confidence: number,
  overrides: Partial<ExtractedFact> = {}
): ExtractedFact {
  return {
    subjectId: 'entity-lin',
    predicate: 'has_ability',
    objectId: null,
    value: '灵视',
    validFromTick: null,
    validToTick: null,
    timePrecision: 'exact',
    narrativeMode: 'reality',
    truthStatus: 'true',
    quote: '林昼拥有灵视',
    confidence,
    ...overrides
  }
}

interface ForeshadowSeed {
  id: string
  title: string
  plantedChapterId?: string | null
  payoffQuote?: string | null
  status?: 'open' | 'resolved' | 'abandoned'
  createdAt?: string
}

function insertForeshadow(sqlite: SqliteDatabase, seed: ForeshadowSeed): void {
  const now = nowIso()
  run(
    sqlite,
    `INSERT INTO foreshadows
       (id, title, planted_chapter_id, status, payoff_quote, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    seed.id,
    seed.title,
    seed.plantedChapterId ?? null,
    seed.status ?? 'open',
    seed.payoffQuote ?? null,
    seed.createdAt ?? now,
    now
  )
}

interface ForeshadowLinkSeed {
  id: string
  foreshadowId: string
  chapterId: string
  kind?: ForeshadowAction
  quote?: string | null
  createdAt?: string
}

function insertForeshadowLink(sqlite: SqliteDatabase, seed: ForeshadowLinkSeed): void {
  run(
    sqlite,
    `INSERT INTO foreshadow_links
       (id, foreshadow_id, chapter_id, kind, quote, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    seed.id,
    seed.foreshadowId,
    seed.chapterId,
    seed.kind ?? 'payoff',
    seed.quote ?? null,
    seed.createdAt ?? nowIso()
  )
}

function impactDraft(
  overrides: Partial<ImpactItemDraft> & { targetChapterId: string }
): ImpactItemDraft {
  return {
    targetType: 'chapter',
    targetId: overrides.targetChapterId,
    targetChapterOrder: 1,
    targetChapterTitle: overrides.targetChapterId,
    severity: 'high',
    reason: '事实不再成立',
    suggestedFix: '修订下游章节',
    autoFixable: true,
    evidence: [],
    ...overrides
  }
}

describe('markChaptersStaleInTx', () => {
  it('marks chapters stale, preserves existing stale_since, and updates timestamps', () => {
    const fixture = createFixture()
    try {
      const old = '2026-01-01T00:00:00.000Z'
      const preserved = '2026-01-02T00:00:00.000Z'
      const now = '2026-01-03T00:00:00.000Z'
      insertChapter(fixture.sqlite, {
        id: 'ch-ok',
        order: 1,
        consistencyStatus: 'ok',
        updatedAt: old
      })
      insertChapter(fixture.sqlite, {
        id: 'ch-stale',
        order: 2,
        consistencyStatus: 'stale',
        staleSince: preserved,
        updatedAt: old
      })
      insertChapter(fixture.sqlite, {
        id: 'ch-other',
        order: 3,
        consistencyStatus: 'ok',
        updatedAt: old
      })

      fixture.db.transaction((tx) => {
        markChaptersStaleInTx(tx, ['ch-ok', 'ch-stale', 'ch-ok'], now)
      })

      const rows = queryRows<{
        id: string
        consistency_status: string
        stale_since: string | null
        updated_at: string
      }>(
        fixture.sqlite,
        `SELECT id, consistency_status, stale_since, updated_at
         FROM chapters ORDER BY "order" ASC`
      )
      expect(rows).toEqual([
        {
          id: 'ch-ok',
          consistency_status: 'stale',
          stale_since: now,
          updated_at: now
        },
        {
          id: 'ch-stale',
          consistency_status: 'stale',
          stale_since: preserved,
          updated_at: now
        },
        {
          id: 'ch-other',
          consistency_status: 'ok',
          stale_since: null,
          updated_at: old
        }
      ])

      fixture.db.transaction((tx) => {
        markChaptersStaleInTx(tx, [], '2026-01-04T00:00:00.000Z')
      })
      const after = queryRow<{ updated_at: string }>(
        fixture.sqlite,
        `SELECT updated_at FROM chapters WHERE id = 'ch-other'`
      )
      expect(after?.updated_at).toBe(old)
    } finally {
      dispose(fixture)
    }
  })

  it('invalidates ready draft revisions of marked chapters without touching canon or other chapters', () => {
    const fixture = createFixture()
    try {
      const now = '2026-01-03T00:00:00.000Z'
      insertChapter(fixture.sqlite, { id: 'ch-marked', order: 1 })
      insertChapter(fixture.sqlite, { id: 'ch-other', order: 2 })
      insertRevision(fixture.sqlite, {
        id: 'marked-canon',
        chapterId: 'ch-marked',
        revisionNo: 1,
        status: 'canon',
        analysisStatus: 'ready',
        analysisError: 'canon旧错误'
      })
      insertRevision(fixture.sqlite, {
        id: 'marked-draft-ready',
        chapterId: 'ch-marked',
        revisionNo: 2,
        status: 'draft',
        analysisStatus: 'ready',
        analysisError: '旧错误'
      })
      insertRevision(fixture.sqlite, {
        id: 'marked-draft-error',
        chapterId: 'ch-marked',
        revisionNo: 3,
        status: 'draft',
        analysisStatus: 'error',
        analysisError: '保留错误'
      })
      insertRevision(fixture.sqlite, {
        id: 'other-draft-ready',
        chapterId: 'ch-other',
        revisionNo: 1,
        status: 'draft',
        analysisStatus: 'ready',
        analysisError: '其他章错误'
      })

      fixture.db.transaction((tx) => {
        markChaptersStaleInTx(tx, ['ch-marked'], now)
      })

      const rows = queryRows<{
        id: string
        analysis_status: string
        analysis_error: string | null
      }>(
        fixture.sqlite,
        `SELECT id, analysis_status, analysis_error
         FROM chapter_revisions ORDER BY id`
      )
      expect(rows).toEqual([
        {
          id: 'marked-canon',
          analysis_status: 'ready',
          analysis_error: 'canon旧错误'
        },
        {
          id: 'marked-draft-error',
          analysis_status: 'error',
          analysis_error: '保留错误'
        },
        {
          id: 'marked-draft-ready',
          analysis_status: 'stale',
          analysis_error: null
        },
        {
          id: 'other-draft-ready',
          analysis_status: 'ready',
          analysis_error: '其他章错误'
        }
      ])
    } finally {
      dispose(fixture)
    }
  })
})

describe('insertChangeSetInTx', () => {
  it('inserts an already-applied change set when there are no impact items', () => {
    const fixture = createFixture()
    try {
      const now = '2026-01-01T00:00:00.000Z'
      insertChapter(fixture.sqlite, { id: 'ch-1', order: 1 })
      let result: { changeSetId: string; itemIds: string[] } | undefined
      fixture.db.transaction((tx) => {
        result = insertChangeSetInTx(
          tx,
          {
            scope: 'chapter',
            targetId: 'ch-1',
            baseRevisionId: 'rev-old',
            newRevisionId: 'rev-new',
            summary: '未影响下游章节',
            items: []
          },
          now
        )
      })
      expect(result?.itemIds).toEqual([])
      const changeSet = queryRow<{
        id: string
        scope: string
        target_id: string
        base_revision_id: string | null
        new_revision_id: string | null
        status: string
        summary: string | null
        created_at: string
        applied_at: string | null
      }>(
        fixture.sqlite,
        `SELECT id, scope, target_id, base_revision_id, new_revision_id, status,
                summary, created_at, applied_at
         FROM change_sets WHERE id = ?`,
        result?.changeSetId
      )
      expect(changeSet).toEqual({
        id: result?.changeSetId,
        scope: 'chapter',
        target_id: 'ch-1',
        base_revision_id: 'rev-old',
        new_revision_id: 'rev-new',
        status: 'applied',
        summary: '未影响下游章节',
        created_at: now,
        applied_at: now
      })
      expect(
        queryRows(fixture.sqlite, 'SELECT id FROM impact_items')
      ).toEqual([])
      expect(
        queryRow<{ consistency_status: string; stale_since: string | null }>(
          fixture.sqlite,
          `SELECT consistency_status, stale_since FROM chapters WHERE id = 'ch-1'`
        )
      ).toEqual({ consistency_status: 'ok', stale_since: null })
    } finally {
      dispose(fixture)
    }
  })

  it('inserts ready change sets with items, evidence, and distinct stale chapter marks', () => {
    const fixture = createFixture()
    try {
      const now = '2026-01-05T00:00:00.000Z'
      const oldStaleSince = '2026-01-02T00:00:00.000Z'
      insertChapter(fixture.sqlite, { id: 'ch-2', order: 2 })
      insertChapter(fixture.sqlite, {
        id: 'ch-3',
        order: 3,
        consistencyStatus: 'stale',
        staleSince: oldStaleSince
      })
      insertChapter(fixture.sqlite, {
        id: 'ch-4',
        order: 4,
        updatedAt: '2026-01-01T00:00:00.000Z'
      })

      const drafts: ImpactItemDraft[] = [
        impactDraft({
          targetChapterId: 'ch-2',
          targetId: 'ch-2',
          targetChapterOrder: 2,
          targetChapterTitle: '第二章',
          severity: 'blocker',
          reason: '能力依赖失效',
          suggestedFix: '修订第二章',
          autoFixable: true,
          evidence: [
            {
              evidenceType: 'fact',
              evidenceId: 'fact-1',
              quote: '林昼拥有灵视'
            },
            { evidenceType: 'chapter', evidenceId: 'ch-2', quote: null }
          ]
        }),
        impactDraft({
          targetChapterId: 'ch-3',
          targetId: 'ch-3',
          targetChapterOrder: 3,
          targetChapterTitle: '第三章',
          severity: 'medium',
          reason: '伏笔回收受影响',
          suggestedFix: '检查伏笔',
          autoFixable: false,
          evidence: [{ evidenceType: 'quote', evidenceId: null, quote: '回收引用' }]
        }),
        impactDraft({
          targetType: 'fact',
          targetChapterId: 'ch-2',
          targetId: 'fact-9',
          targetChapterOrder: 2,
          targetChapterTitle: '第二章',
          severity: 'low',
          reason: '重复目标章节',
          suggestedFix: '提示',
          autoFixable: false,
          evidence: []
        })
      ]

      let result: { changeSetId: string; itemIds: string[] } | undefined
      fixture.db.transaction((tx) => {
        result = insertChangeSetInTx(
          tx,
          {
            scope: 'chapter',
            targetId: 'ch-1',
            baseRevisionId: null,
            newRevisionId: 'rev-new',
            summary: '修订影响 2 个下游章节',
            items: drafts
          },
          now
        )
      })

      expect(result).toBeDefined()
      expect(result?.itemIds).toHaveLength(3)
      expect(new Set(result?.itemIds).size).toBe(3)
      const changeSet = queryRow<{
        status: string
        applied_at: string | null
        summary: string | null
      }>(
        fixture.sqlite,
        `SELECT status, applied_at, summary FROM change_sets WHERE id = ?`,
        result?.changeSetId
      )
      expect(changeSet).toEqual({
        status: 'ready',
        applied_at: null,
        summary: '修订影响 2 个下游章节'
      })

      const items = queryRows<{
        id: string
        change_set_id: string
        target_type: string
        target_id: string
        severity: string
        reason: string
        suggested_fix: string | null
        auto_fixable: number
        status: string
        created_at: string
        updated_at: string
        resolution_reason: string | null
        resolved_at: string | null
      }>(
        fixture.sqlite,
        `SELECT id, change_set_id, target_type, target_id, severity, reason,
                suggested_fix, auto_fixable, status, created_at, updated_at,
                resolution_reason, resolved_at
         FROM impact_items ORDER BY rowid ASC`
      )
      expect(items).toEqual([
        {
          id: result?.itemIds[0],
          change_set_id: result?.changeSetId,
          target_type: 'chapter',
          target_id: 'ch-2',
          severity: 'blocker',
          reason: '能力依赖失效',
          suggested_fix: '修订第二章',
          auto_fixable: 1,
          status: 'pending',
          created_at: now,
          updated_at: now,
          resolution_reason: null,
          resolved_at: null
        },
        {
          id: result?.itemIds[1],
          change_set_id: result?.changeSetId,
          target_type: 'chapter',
          target_id: 'ch-3',
          severity: 'medium',
          reason: '伏笔回收受影响',
          suggested_fix: '检查伏笔',
          auto_fixable: 0,
          status: 'pending',
          created_at: now,
          updated_at: now,
          resolution_reason: null,
          resolved_at: null
        },
        {
          id: result?.itemIds[2],
          change_set_id: result?.changeSetId,
          target_type: 'fact',
          target_id: 'fact-9',
          severity: 'low',
          reason: '重复目标章节',
          suggested_fix: '提示',
          auto_fixable: 0,
          status: 'pending',
          created_at: now,
          updated_at: now,
          resolution_reason: null,
          resolved_at: null
        }
      ])

      const evidence = queryRows<{
        impact_item_id: string
        evidence_type: string
        evidence_id: string | null
        quote: string | null
        created_at: string
      }>(
        fixture.sqlite,
        `SELECT impact_item_id, evidence_type, evidence_id, quote, created_at
         FROM impact_evidence ORDER BY rowid ASC`
      )
      expect(evidence).toEqual([
        {
          impact_item_id: result?.itemIds[0],
          evidence_type: 'fact',
          evidence_id: 'fact-1',
          quote: '林昼拥有灵视',
          created_at: now
        },
        {
          impact_item_id: result?.itemIds[0],
          evidence_type: 'chapter',
          evidence_id: 'ch-2',
          quote: null,
          created_at: now
        },
        {
          impact_item_id: result?.itemIds[1],
          evidence_type: 'quote',
          evidence_id: null,
          quote: '回收引用',
          created_at: now
        }
      ])

      const chapters = queryRows<{
        id: string
        consistency_status: string
        stale_since: string | null
        updated_at: string
      }>(
        fixture.sqlite,
        `SELECT id, consistency_status, stale_since, updated_at
         FROM chapters ORDER BY "order" ASC`
      )
      expect(chapters).toEqual([
        {
          id: 'ch-2',
          consistency_status: 'stale',
          stale_since: now,
          updated_at: now
        },
        {
          id: 'ch-3',
          consistency_status: 'stale',
          stale_since: oldStaleSince,
          updated_at: now
        },
        {
          id: 'ch-4',
          consistency_status: 'ok',
          stale_since: null,
          updated_at: '2026-01-01T00:00:00.000Z'
        }
      ])
    } finally {
      dispose(fixture)
    }
  })
})

describe('refreshChangeSetStatusesInTx', () => {
  it('transitions sets without pending items and preserves applied_at', () => {
    const fixture = createFixture()
    try {
      const now = '2026-01-10T00:00:00.000Z'
      const oldAppliedAt = '2026-01-01T00:00:00.000Z'
      insertChapter(fixture.sqlite, { id: 'ch-1', order: 1 })
      insertChangeSet(fixture.sqlite, { id: 'cs-pending', targetId: 'ch-1', status: 'ready' })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-all-applied',
        targetId: 'ch-1',
        status: 'ready',
        appliedAt: null
      })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-already-applied',
        targetId: 'ch-1',
        status: 'applied',
        appliedAt: oldAppliedAt
      })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-mixed-applied',
        targetId: 'ch-1',
        status: 'ready',
        appliedAt: null
      })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-all-dismissed',
        targetId: 'ch-1',
        status: 'ready',
        appliedAt: null
      })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-already-dismissed',
        targetId: 'ch-1',
        status: 'dismissed',
        appliedAt: null
      })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-applied-exception',
        targetId: 'ch-1',
        status: 'ready',
        appliedAt: null
      })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-empty-applied',
        targetId: 'ch-1',
        status: 'applied',
        appliedAt: oldAppliedAt
      })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-empty-dismissed',
        targetId: 'ch-1',
        status: 'dismissed',
        appliedAt: null
      })

      insertImpactItem(fixture.sqlite, {
        id: 'i-p1',
        changeSetId: 'cs-pending',
        targetId: 'ch-1',
        severity: 'high',
        status: 'pending'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-p2',
        changeSetId: 'cs-pending',
        targetId: 'ch-1',
        severity: 'low',
        status: 'applied'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-a1',
        changeSetId: 'cs-all-applied',
        targetId: 'ch-1',
        severity: 'high',
        status: 'applied'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-a2',
        changeSetId: 'cs-all-applied',
        targetId: 'ch-1',
        severity: 'low',
        status: 'applied'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-aa1',
        changeSetId: 'cs-already-applied',
        targetId: 'ch-1',
        severity: 'blocker',
        status: 'applied'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-m1',
        changeSetId: 'cs-mixed-applied',
        targetId: 'ch-1',
        severity: 'high',
        status: 'applied'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-m2',
        changeSetId: 'cs-mixed-applied',
        targetId: 'ch-1',
        severity: 'low',
        status: 'dismissed'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-d1',
        changeSetId: 'cs-all-dismissed',
        targetId: 'ch-1',
        severity: 'high',
        status: 'dismissed'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-d2',
        changeSetId: 'cs-all-dismissed',
        targetId: 'ch-1',
        severity: 'low',
        status: 'exception'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-ad1',
        changeSetId: 'cs-already-dismissed',
        targetId: 'ch-1',
        severity: 'low',
        status: 'dismissed'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-ae1',
        changeSetId: 'cs-applied-exception',
        targetId: 'ch-1',
        severity: 'high',
        status: 'applied'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-ae2',
        changeSetId: 'cs-applied-exception',
        targetId: 'ch-1',
        severity: 'low',
        status: 'exception'
      })

      fixture.db.transaction((tx) => {
        refreshChangeSetStatusesInTx(
          tx,
          [
            'cs-pending',
            'cs-all-applied',
            'cs-already-applied',
            'cs-mixed-applied',
            'cs-all-dismissed',
            'cs-already-dismissed',
            'cs-applied-exception',
            'cs-empty-applied',
            'cs-empty-dismissed',
            'cs-missing'
          ],
          now
        )
      })

      const rows = queryRows<{ id: string; status: string; applied_at: string | null }>(
        fixture.sqlite,
        `SELECT id, status, applied_at FROM change_sets ORDER BY rowid ASC`
      )
      const byId = new Map(rows.map((row) => [row.id, row]))
      expect(byId.get('cs-pending')).toEqual({
        id: 'cs-pending',
        status: 'ready',
        applied_at: null
      })
      expect(byId.get('cs-all-applied')).toEqual({
        id: 'cs-all-applied',
        status: 'applied',
        applied_at: now
      })
      expect(byId.get('cs-already-applied')).toEqual({
        id: 'cs-already-applied',
        status: 'applied',
        applied_at: oldAppliedAt
      })
      expect(byId.get('cs-mixed-applied')).toEqual({
        id: 'cs-mixed-applied',
        status: 'applied',
        applied_at: now
      })
      expect(byId.get('cs-all-dismissed')).toEqual({
        id: 'cs-all-dismissed',
        status: 'dismissed',
        applied_at: null
      })
      expect(byId.get('cs-already-dismissed')).toEqual({
        id: 'cs-already-dismissed',
        status: 'dismissed',
        applied_at: null
      })
      expect(byId.get('cs-applied-exception')).toEqual({
        id: 'cs-applied-exception',
        status: 'applied',
        applied_at: now
      })
      expect(byId.get('cs-empty-applied')).toEqual({
        id: 'cs-empty-applied',
        status: 'applied',
        applied_at: oldAppliedAt
      })
      expect(byId.get('cs-empty-dismissed')).toEqual({
        id: 'cs-empty-dismissed',
        status: 'dismissed',
        applied_at: null
      })
      expect(byId.has('cs-missing')).toBe(false)
    } finally {
      dispose(fixture)
    }
  })
})

describe('markChapterImpactsAppliedInTx', () => {
  it('marks pending chapter impacts applied and refreshes their change sets', () => {
    const fixture = createFixture()
    try {
      const now = '2026-01-12T00:00:00.000Z'
      const old = '2026-01-01T00:00:00.000Z'
      insertChapter(fixture.sqlite, { id: 'ch-target', order: 2 })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-all-target',
        targetId: 'ch-target',
        status: 'ready'
      })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-other-pending',
        targetId: 'ch-target',
        status: 'ready'
      })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-with-exception',
        targetId: 'ch-target',
        status: 'ready'
      })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-fact-target',
        targetId: 'ch-target',
        status: 'ready'
      })

      insertImpactItem(fixture.sqlite, {
        id: 'i-1',
        changeSetId: 'cs-all-target',
        targetId: 'ch-target',
        severity: 'high',
        createdAt: old,
        updatedAt: old
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-2',
        changeSetId: 'cs-all-target',
        targetId: 'ch-target',
        severity: 'blocker',
        createdAt: old,
        updatedAt: old
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-3',
        changeSetId: 'cs-other-pending',
        targetId: 'ch-target',
        severity: 'high',
        createdAt: old,
        updatedAt: old
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-4',
        changeSetId: 'cs-other-pending',
        targetId: 'ch-other',
        severity: 'low',
        createdAt: old,
        updatedAt: old
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-5',
        changeSetId: 'cs-with-exception',
        targetId: 'ch-target',
        severity: 'medium',
        createdAt: old,
        updatedAt: old
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-6',
        changeSetId: 'cs-with-exception',
        targetId: 'ch-target',
        severity: 'medium',
        status: 'exception',
        createdAt: old,
        updatedAt: old,
        resolutionReason: '作者例外',
        resolvedAt: old
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-7',
        changeSetId: 'cs-fact-target',
        targetType: 'fact',
        targetId: 'ch-target',
        severity: 'high',
        createdAt: old,
        updatedAt: old
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-8',
        changeSetId: 'cs-all-target',
        targetType: 'fact',
        targetId: 'fact-x',
        severity: 'low',
        status: 'applied',
        createdAt: old,
        updatedAt: old,
        resolutionReason: '已处理',
        resolvedAt: old
      })

      let changed = 0
      fixture.db.transaction((tx) => {
        changed = markChapterImpactsAppliedInTx(tx, 'ch-target', now)
      })
      expect(changed).toBe(4)

      const items = queryRows<{
        id: string
        status: string
        resolution_reason: string | null
        resolved_at: string | null
        updated_at: string
      }>(
        fixture.sqlite,
        `SELECT id, status, resolution_reason, resolved_at, updated_at
         FROM impact_items ORDER BY rowid ASC`
      )
      const byId = new Map(items.map((item) => [item.id, item]))
      for (const id of ['i-1', 'i-2', 'i-3', 'i-5']) {
        expect(byId.get(id)).toEqual({
          id,
          status: 'applied',
          resolution_reason: '章节已重新定稿',
          resolved_at: now,
          updated_at: now
        })
      }
      expect(byId.get('i-4')).toEqual({
        id: 'i-4',
        status: 'pending',
        resolution_reason: null,
        resolved_at: null,
        updated_at: old
      })
      expect(byId.get('i-6')).toEqual({
        id: 'i-6',
        status: 'exception',
        resolution_reason: '作者例外',
        resolved_at: old,
        updated_at: old
      })
      expect(byId.get('i-7')).toEqual({
        id: 'i-7',
        status: 'pending',
        resolution_reason: null,
        resolved_at: null,
        updated_at: old
      })
      expect(byId.get('i-8')).toEqual({
        id: 'i-8',
        status: 'applied',
        resolution_reason: '已处理',
        resolved_at: old,
        updated_at: old
      })

      const changeSets = queryRows<{
        id: string
        status: string
        applied_at: string | null
      }>(
        fixture.sqlite,
        `SELECT id, status, applied_at FROM change_sets ORDER BY rowid ASC`
      )
      expect(changeSets).toEqual([
        { id: 'cs-all-target', status: 'applied', applied_at: now },
        { id: 'cs-other-pending', status: 'ready', applied_at: null },
        { id: 'cs-with-exception', status: 'applied', applied_at: now },
        { id: 'cs-fact-target', status: 'ready', applied_at: null }
      ])

      let second = -1
      fixture.db.transaction((tx) => {
        second = markChapterImpactsAppliedInTx(tx, 'ch-target', '2026-02-01T00:00:00.000Z')
      })
      expect(second).toBe(0)
      const preserved = queryRow<{ applied_at: string | null }>(
        fixture.sqlite,
        `SELECT applied_at FROM change_sets WHERE id = 'cs-all-target'`
      )
      expect(preserved?.applied_at).toBe(now)
    } finally {
      dispose(fixture)
    }
  })
})

describe('rebuildRuleDependenciesInTx', () => {
  it('derives rule edges over active world facts and replaces prior rule rows', () => {
    const fixture = createFixture()
    try {
      const now = '2026-01-20T00:00:00.000Z'
      const later = '2026-01-21T00:00:00.000Z'
      insertEntity(fixture.sqlite, 'entity-lin', '林昼')
      insertEntity(fixture.sqlite, 'entity-item', '青铜钥匙', 'item')
      insertFact(fixture.sqlite, {
        id: 'fact-have',
        subjectId: 'entity-lin',
        predicate: 'has_ability',
        value: '灵视'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-use',
        subjectId: 'entity-lin',
        predicate: 'uses_ability',
        value: '灵视'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-own',
        subjectId: 'entity-lin',
        predicate: 'owns',
        objectId: 'entity-item'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-use-item',
        subjectId: 'entity-lin',
        predicate: 'uses_item',
        objectId: 'entity-item'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-superseded-use',
        subjectId: 'entity-lin',
        predicate: 'uses_ability',
        value: '灵视',
        status: 'superseded'
      })

      let inserted = 0
      fixture.db.transaction((tx) => {
        inserted = rebuildRuleDependenciesInTx(tx, now)
      })
      expect(inserted).toBe(2)

      const rows = queryRows<{
        id: string
        from_fact_id: string
        to_fact_id: string
        relation: string
        confidence: number
        source: string
        status: string
        created_at: string
      }>(
        fixture.sqlite,
        `SELECT id, from_fact_id, to_fact_id, relation, confidence, source, status,
                created_at
         FROM fact_dependencies ORDER BY rowid ASC`
      )
      expect(
        rows.map((row) => ({
          from_fact_id: row.from_fact_id,
          to_fact_id: row.to_fact_id,
          relation: row.relation,
          confidence: row.confidence,
          source: row.source,
          status: row.status,
          created_at: row.created_at
        }))
      ).toEqual([
        {
          from_fact_id: 'fact-use',
          to_fact_id: 'fact-have',
          relation: 'requires',
          confidence: 1,
          source: 'rule',
          status: 'active',
          created_at: now
        },
        {
          from_fact_id: 'fact-use-item',
          to_fact_id: 'fact-own',
          relation: 'requires',
          confidence: 1,
          source: 'rule',
          status: 'active',
          created_at: now
        }
      ])

      const firstIds = rows.map((row) => row.id)
      let second = -1
      fixture.db.transaction((tx) => {
        second = rebuildRuleDependenciesInTx(tx, later)
      })
      expect(second).toBe(2)
      const replaced = queryRows<{ id: string; created_at: string }>(
        fixture.sqlite,
        `SELECT id, created_at FROM fact_dependencies ORDER BY rowid ASC`
      )
      expect(replaced).toHaveLength(2)
      expect(replaced.map((row) => row.created_at)).toEqual([later, later])
      expect(replaced.some((row) => firstIds.includes(row.id))).toBe(false)
    } finally {
      dispose(fixture)
    }
  })

  it('preserves manual and extraction edges and skips duplicate keys from non-rule sources', () => {
    const fixture = createFixture()
    try {
      const now = '2026-01-20T00:00:00.000Z'
      insertEntity(fixture.sqlite, 'entity-lin', '林昼')
      insertEntity(fixture.sqlite, 'entity-item', '青铜钥匙', 'item')
      insertFact(fixture.sqlite, {
        id: 'fact-have',
        subjectId: 'entity-lin',
        predicate: 'has_ability',
        value: '灵视'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-use',
        subjectId: 'entity-lin',
        predicate: 'uses_ability',
        value: '灵视'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-own',
        subjectId: 'entity-lin',
        predicate: 'owns',
        objectId: 'entity-item'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-use-item',
        subjectId: 'entity-lin',
        predicate: 'uses_item',
        objectId: 'entity-item'
      })

      insertDependency(fixture.sqlite, {
        id: 'manual-collision',
        fromFactId: 'fact-use',
        toFactId: 'fact-have',
        relation: 'requires',
        confidence: 0.5,
        source: 'manual',
        status: 'uncertain',
        createdAt: '2026-01-01T00:00:00.000Z'
      })
      insertDependency(fixture.sqlite, {
        id: 'extraction-collision',
        fromFactId: 'fact-use-item',
        toFactId: 'fact-own',
        relation: 'requires',
        confidence: 0.7,
        source: 'extraction',
        status: 'uncertain',
        createdAt: '2026-01-02T00:00:00.000Z'
      })
      insertDependency(fixture.sqlite, {
        id: 'manual-other-relation',
        fromFactId: 'fact-have',
        toFactId: 'fact-use',
        relation: 'produces',
        confidence: 0.4,
        source: 'manual',
        status: 'active',
        createdAt: '2026-01-03T00:00:00.000Z'
      })

      let inserted = -1
      fixture.db.transaction((tx) => {
        inserted = rebuildRuleDependenciesInTx(tx, now)
      })
      expect(inserted).toBe(0)

      const rows = queryRows<{
        id: string
        from_fact_id: string
        to_fact_id: string
        relation: string
        confidence: number
        source: string
        status: string
        created_at: string
      }>(
        fixture.sqlite,
        `SELECT id, from_fact_id, to_fact_id, relation, confidence, source, status,
                created_at
         FROM fact_dependencies ORDER BY rowid ASC`
      )
      expect(rows).toEqual([
        {
          id: 'manual-collision',
          from_fact_id: 'fact-use',
          to_fact_id: 'fact-have',
          relation: 'requires',
          confidence: 0.5,
          source: 'manual',
          status: 'uncertain',
          created_at: '2026-01-01T00:00:00.000Z'
        },
        {
          id: 'extraction-collision',
          from_fact_id: 'fact-use-item',
          to_fact_id: 'fact-own',
          relation: 'requires',
          confidence: 0.7,
          source: 'extraction',
          status: 'uncertain',
          created_at: '2026-01-02T00:00:00.000Z'
        },
        {
          id: 'manual-other-relation',
          from_fact_id: 'fact-have',
          to_fact_id: 'fact-use',
          relation: 'produces',
          confidence: 0.4,
          source: 'manual',
          status: 'active',
          created_at: '2026-01-03T00:00:00.000Z'
        }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('inserts more than 4096 derived edges across chunked statements', () => {
    const fixture = createFixture()
    try {
      const now = '2026-01-20T00:00:00.000Z'
      insertEntity(fixture.sqlite, 'entity-lin', '林昼')
      const abilityCount = 100
      const useCount = 45
      fixture.sqlite.transaction(() => {
        for (let index = 0; index < abilityCount; index += 1) {
          const suffix = String(index).padStart(3, '0')
          insertFact(fixture.sqlite, {
            id: `fact-have-${suffix}`,
            subjectId: 'entity-lin',
            predicate: 'has_ability',
            value: '灵视'
          })
        }
        for (let index = 0; index < useCount; index += 1) {
          const suffix = String(index).padStart(3, '0')
          insertFact(fixture.sqlite, {
            id: `fact-use-${suffix}`,
            subjectId: 'entity-lin',
            predicate: 'uses_ability',
            value: '灵视'
          })
        }
      })()

      let inserted = 0
      fixture.db.transaction((tx) => {
        inserted = rebuildRuleDependenciesInTx(tx, now)
      })

      const expected = abilityCount * useCount
      expect(expected).toBe(4500)
      expect(inserted).toBe(expected)
      const count = queryRow<{ count: number }>(
        fixture.sqlite,
        "SELECT COUNT(*) AS count FROM fact_dependencies WHERE source = 'rule'"
      )
      expect(count?.count).toBe(expected)
      const sample = queryRow<{
        relation: string
        confidence: number
        source: string
        status: string
        created_at: string
      }>(
        fixture.sqlite,
        `SELECT relation, confidence, source, status, created_at
         FROM fact_dependencies
         WHERE from_fact_id = 'fact-use-000' AND to_fact_id = 'fact-have-099'`
      )
      expect(sample).toEqual({
        relation: 'requires',
        confidence: 1,
        source: 'rule',
        status: 'active',
        created_at: now
      })
    } finally {
      dispose(fixture)
    }
  })
})

describe('loadImpactSnapshot', () => {
  it('loads active fact snapshots, dependencies, chapters, and entity names from tx, db, or raw sqlite', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-lin', '林昼')
      insertEntity(fixture.sqlite, 'entity-sight', '灵视', 'ability')
      insertChapter(fixture.sqlite, { id: 'ch-1', order: 1, title: '开端' })
      insertChapter(fixture.sqlite, { id: 'ch-2', order: 2, title: '转折' })
      insertFact(fixture.sqlite, {
        id: 'fact-1',
        subjectId: 'entity-lin',
        predicate: 'has_ability',
        value: '灵视',
        validFromTick: 1,
        validToTick: 5,
        timePrecision: 'approx',
        assertedInChapterId: 'ch-1',
        sourceQuote: '他能看见灵光',
        narrativeMode: 'flashback',
        truthStatus: 'true'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-superseded',
        subjectId: 'entity-lin',
        predicate: 'has_ability',
        value: '旧能力',
        assertedInChapterId: 'ch-2',
        status: 'superseded'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-raw-value',
        subjectId: 'entity-lin',
        predicate: 'status',
        rawValueJson: '不是JSON',
        assertedInChapterId: 'ch-2'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-null-value',
        subjectId: 'entity-lin',
        predicate: 'alive',
        value: null,
        assertedInChapterId: null
      })
      insertDependency(fixture.sqlite, {
        id: 'dep-1',
        fromFactId: 'fact-1',
        toFactId: 'fact-raw-value',
        relation: 'knows',
        confidence: 0.65,
        source: 'extraction',
        status: 'uncertain'
      })

      const expectedFacts: FactSnapshot[] = [
        {
          id: 'fact-1',
          subjectId: 'entity-lin',
          predicate: 'has_ability',
          objectId: null,
          value: '灵视',
          validFromTick: 1,
          validToTick: 5,
          timePrecision: 'approx',
          truthStatus: 'true',
          narrativeMode: 'flashback',
          assertedInChapterId: 'ch-1',
          sourceQuote: '他能看见灵光',
          sourceRevisionId: null
        },
        {
          id: 'fact-raw-value',
          subjectId: 'entity-lin',
          predicate: 'status',
          objectId: null,
          value: '不是JSON',
          validFromTick: null,
          validToTick: null,
          timePrecision: 'unknown',
          truthStatus: 'true',
          narrativeMode: 'reality',
          assertedInChapterId: 'ch-2',
          sourceQuote: null,
          sourceRevisionId: null
        },
        {
          id: 'fact-null-value',
          subjectId: 'entity-lin',
          predicate: 'alive',
          objectId: null,
          value: null,
          validFromTick: null,
          validToTick: null,
          timePrecision: 'unknown',
          truthStatus: 'true',
          narrativeMode: 'reality',
          assertedInChapterId: null,
          sourceQuote: null,
          sourceRevisionId: null
        }
      ]
      const expectedDependencies = [
        {
          fromFactId: 'fact-1',
          toFactId: 'fact-raw-value',
          relation: 'knows',
          confidence: 0.65,
          status: 'uncertain'
        }
      ]

      const fromDb = loadImpactSnapshot(fixture.db)
      expect(fromDb.facts).toEqual(expectedFacts)
      expect(fromDb.dependencies).toEqual(expectedDependencies)
      expect([...fromDb.chaptersById.entries()]).toEqual([
        ['ch-1', { order: 1, title: '开端' }],
        ['ch-2', { order: 2, title: '转折' }]
      ])
      expect([...fromDb.entityNames.entries()]).toEqual([
        ['entity-lin', '林昼'],
        ['entity-sight', '灵视']
      ])

      expect(loadImpactSnapshot(fixture.sqlite)).toEqual(fromDb)
      expect(fixture.db.transaction((tx) => loadImpactSnapshot(tx))).toEqual(fromDb)
      expect(fixture.repo.getImpactSnapshot()).toEqual(fromDb)
    } finally {
      dispose(fixture)
    }
  })
})

describe('loadLostForeshadowPayoffs', () => {
  it('returns unreplanted foreshadows with downstream payoff links in payoff order', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, { id: 'ch-1', order: 1, title: '第一章' })
      insertChapter(fixture.sqlite, { id: 'ch-2', order: 2, title: '第二章' })
      insertChapter(fixture.sqlite, { id: 'ch-3', order: 3, title: '第三章' })
      insertChapter(fixture.sqlite, { id: 'ch-4', order: 4, title: '第四章' })
      insertChapter(fixture.sqlite, { id: 'ch-5', order: 5, title: '第五章' })
      insertChapter(fixture.sqlite, { id: 'ch-6', order: 6, title: '第六章' })

      insertForeshadow(fixture.sqlite, {
        id: 'fs-replanted',
        title: ' 重植伏笔 ',
        plantedChapterId: 'ch-2',
        payoffQuote: '伏笔引用'
      })
      insertForeshadowLink(fixture.sqlite, {
        id: 'link-replanted',
        foreshadowId: 'fs-replanted',
        chapterId: 'ch-3',
        kind: 'payoff',
        quote: '第三章回收'
      })
      insertForeshadow(fixture.sqlite, {
        id: 'fs-before',
        title: '早章回收',
        plantedChapterId: 'ch-2',
        payoffQuote: '早期引用'
      })
      insertForeshadowLink(fixture.sqlite, {
        id: 'link-before',
        foreshadowId: 'fs-before',
        chapterId: 'ch-1',
        kind: 'payoff',
        quote: '第一章回收'
      })
      insertForeshadow(fixture.sqlite, {
        id: 'fs-same',
        title: '本章回收',
        plantedChapterId: 'ch-2',
        payoffQuote: '本章引用'
      })
      insertForeshadowLink(fixture.sqlite, {
        id: 'link-same',
        foreshadowId: 'fs-same',
        chapterId: 'ch-2',
        kind: 'payoff',
        quote: '本章回收'
      })
      insertForeshadow(fixture.sqlite, {
        id: 'fs-non-payoff',
        title: '仅提及',
        plantedChapterId: 'ch-2',
        payoffQuote: '不应计入'
      })
      insertForeshadowLink(fixture.sqlite, {
        id: 'link-non-payoff',
        foreshadowId: 'fs-non-payoff',
        chapterId: 'ch-5',
        kind: 'mention',
        quote: '第五章提及'
      })
      insertForeshadow(fixture.sqlite, {
        id: 'fs-other-plant',
        title: '别处埋设',
        plantedChapterId: 'ch-1',
        payoffQuote: '引用'
      })
      insertForeshadowLink(fixture.sqlite, {
        id: 'link-other-plant',
        foreshadowId: 'fs-other-plant',
        chapterId: 'ch-5',
        kind: 'payoff',
        quote: '第五章回收'
      })
      insertForeshadow(fixture.sqlite, {
        id: 'fs-link-quote',
        title: '链接引用',
        plantedChapterId: 'ch-2',
        payoffQuote: '伏笔引用'
      })
      insertForeshadowLink(fixture.sqlite, {
        id: 'link-link-quote',
        foreshadowId: 'fs-link-quote',
        chapterId: 'ch-5',
        kind: 'payoff',
        quote: '回收引用'
      })
      insertForeshadow(fixture.sqlite, {
        id: 'fs-fallback-quote',
        title: '回退引用',
        plantedChapterId: 'ch-2',
        payoffQuote: '伏笔回退'
      })
      insertForeshadowLink(fixture.sqlite, {
        id: 'link-fallback-quote',
        foreshadowId: 'fs-fallback-quote',
        chapterId: 'ch-3',
        kind: 'payoff',
        quote: null
      })
      insertForeshadow(fixture.sqlite, {
        id: 'fs-null-quote',
        title: '无引用',
        plantedChapterId: 'ch-2',
        payoffQuote: null
      })
      insertForeshadowLink(fixture.sqlite, {
        id: 'link-null-quote',
        foreshadowId: 'fs-null-quote',
        chapterId: 'ch-4',
        kind: 'payoff',
        quote: null
      })
      insertForeshadow(fixture.sqlite, {
        id: 'fs-multi',
        title: '双重回收',
        plantedChapterId: 'ch-2',
        payoffQuote: null
      })
      insertForeshadowLink(fixture.sqlite, {
        id: 'link-multi-six',
        foreshadowId: 'fs-multi',
        chapterId: 'ch-6',
        kind: 'payoff',
        quote: '第六章回收'
      })
      insertForeshadowLink(fixture.sqlite, {
        id: 'link-multi-three',
        foreshadowId: 'fs-multi',
        chapterId: 'ch-3',
        kind: 'payoff',
        quote: '第三章回收'
      })

      const replantedTitles = new Set(['重植伏笔'])
      const expected: LostForeshadowPayoff[] = [
        {
          foreshadowId: 'fs-fallback-quote',
          title: '回退引用',
          payoffChapterId: 'ch-3',
          payoffChapterTitle: '第三章',
          payoffChapterOrder: 3,
          payoffQuote: '伏笔回退'
        },
        {
          foreshadowId: 'fs-multi',
          title: '双重回收',
          payoffChapterId: 'ch-3',
          payoffChapterTitle: '第三章',
          payoffChapterOrder: 3,
          payoffQuote: '第三章回收'
        },
        {
          foreshadowId: 'fs-null-quote',
          title: '无引用',
          payoffChapterId: 'ch-4',
          payoffChapterTitle: '第四章',
          payoffChapterOrder: 4,
          payoffQuote: null
        },
        {
          foreshadowId: 'fs-link-quote',
          title: '链接引用',
          payoffChapterId: 'ch-5',
          payoffChapterTitle: '第五章',
          payoffChapterOrder: 5,
          payoffQuote: '回收引用'
        },
        {
          foreshadowId: 'fs-multi',
          title: '双重回收',
          payoffChapterId: 'ch-6',
          payoffChapterTitle: '第六章',
          payoffChapterOrder: 6,
          payoffQuote: '第六章回收'
        }
      ]

      const fromDb = loadLostForeshadowPayoffs(fixture.db, 'ch-2', replantedTitles)
      expect(fromDb).toEqual(expected)
      expect(
        fixture.db.transaction((tx) => loadLostForeshadowPayoffs(tx, 'ch-2', replantedTitles))
      ).toEqual(expected)
      expect(loadLostForeshadowPayoffs(fixture.sqlite, 'ch-2', replantedTitles)).toEqual(
        expected
      )
      expect(fixture.repo.listLostForeshadowPayoffs('ch-2', replantedTitles)).toEqual(expected)
      expect(loadLostForeshadowPayoffs(fixture.db, 'ch-missing', replantedTitles)).toEqual([])
      expect(fixture.repo.listLostForeshadowPayoffs('ch-missing', replantedTitles)).toEqual([])
    } finally {
      dispose(fixture)
    }
  })
})

describe('ImpactRepository.listAppliedCandidatesForRevision', () => {
  it('applies the latest completed run selection rules in insertion order', () => {
    const fixture = createFixture()
    try {
      insertExtractionRun(fixture.sqlite, {
        id: 'run-old',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        startedAt: '2026-01-01T00:00:00.000Z'
      })
      insertCandidate(fixture.sqlite, {
        id: 'old-accepted',
        extractionRunId: 'run-old',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        payload: factPayload(0.99),
        confidence: 0.99,
        status: 'accepted'
      })
      insertExtractionRun(fixture.sqlite, {
        id: 'run-running',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        status: 'running',
        startedAt: '2026-01-05T00:00:00.000Z'
      })
      insertCandidate(fixture.sqlite, {
        id: 'running-high',
        extractionRunId: 'run-running',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        payload: factPayload(0.99),
        confidence: 0.99
      })
      insertExtractionRun(fixture.sqlite, {
        id: 'run-error',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        status: 'error',
        startedAt: '2026-01-04T00:00:00.000Z'
      })
      insertCandidate(fixture.sqlite, {
        id: 'error-high',
        extractionRunId: 'run-error',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        payload: factPayload(0.99),
        confidence: 0.99
      })
      insertExtractionRun(fixture.sqlite, {
        id: 'run-done',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        startedAt: '2026-01-03T00:00:00.000Z'
      })

      const createdAt = '2026-01-03T01:00:00.000Z'
      insertCandidate(fixture.sqlite, {
        id: 'c-accepted-low',
        extractionRunId: 'run-done',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        payload: factPayload(0.1, { value: '接受低置信' }),
        confidence: 0.1,
        status: 'accepted',
        createdAt
      })
      insertCandidate(fixture.sqlite, {
        id: 'c-wrapper-high',
        extractionRunId: 'run-done',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        payload: factPayload(0.2, { value: '包装高置信' }),
        confidence: 0.9,
        createdAt
      })
      insertCandidate(fixture.sqlite, {
        id: 'c-rejected-high',
        extractionRunId: 'run-done',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        payload: factPayload(0.99, { value: '已拒绝' }),
        confidence: 0.99,
        status: 'rejected',
        createdAt
      })
      insertCandidate(fixture.sqlite, {
        id: 'c-payload-boundary',
        extractionRunId: 'run-done',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        payload: factPayload(0.8, { value: '载荷边界' }),
        confidence: null,
        createdAt
      })
      insertCandidate(fixture.sqlite, {
        id: 'c-payload-low',
        extractionRunId: 'run-done',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        payload: factPayload(0.79, { value: '载荷低置信' }),
        confidence: null,
        createdAt
      })
      insertCandidate(fixture.sqlite, {
        id: 'c-wrapper-low',
        extractionRunId: 'run-done',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        payload: factPayload(0.95, { value: '包装低置信' }),
        confidence: 0.5,
        createdAt
      })
      insertCandidate(fixture.sqlite, {
        id: 'c-merged',
        extractionRunId: 'run-done',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        kind: 'foreshadow',
        payload: {
          action: 'plant',
          title: '神秘钥匙',
          description: '钥匙出现',
          relatedEntityIds: [],
          dueByChapterOrder: null,
          quote: '一把钥匙',
          confidence: 0.85
        },
        confidence: 0.85,
        status: 'merged',
        createdAt
      })
      insertCandidate(fixture.sqlite, {
        id: 'c-pending-high',
        extractionRunId: 'run-done',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        payload: factPayload(0.95, { value: '高置信待定' }),
        confidence: 0.95,
        createdAt
      })

      const candidates = fixture.repo.listAppliedCandidatesForRevision('ch-1', 'rev-1')
      expect(candidates).toEqual([
        { kind: 'fact', data: factPayload(0.1, { value: '接受低置信' }) },
        { kind: 'fact', data: factPayload(0.2, { value: '包装高置信' }) },
        { kind: 'fact', data: factPayload(0.8, { value: '载荷边界' }) },
        {
          kind: 'foreshadow',
          data: {
            action: 'plant',
            title: '神秘钥匙',
            description: '钥匙出现',
            relatedEntityIds: [],
            dueByChapterOrder: null,
            quote: '一把钥匙',
            confidence: 0.85
          }
        },
        { kind: 'fact', data: factPayload(0.95, { value: '高置信待定' }) }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('prefers the later inserted run when completed runs share started_at', () => {
    const fixture = createFixture()
    try {
      const startedAt = '2026-01-03T00:00:00.000Z'
      insertExtractionRun(fixture.sqlite, {
        id: 'run-first',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        startedAt
      })
      insertCandidate(fixture.sqlite, {
        id: 'c-first',
        extractionRunId: 'run-first',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        payload: factPayload(0.9, { value: '旧批次' }),
        confidence: 0.9
      })
      insertExtractionRun(fixture.sqlite, {
        id: 'run-second',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        startedAt
      })
      insertCandidate(fixture.sqlite, {
        id: 'c-second',
        extractionRunId: 'run-second',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        payload: factPayload(0.9, { value: '新批次' }),
        confidence: 0.9
      })
      expect(fixture.repo.listAppliedCandidatesForRevision('ch-1', 'rev-1')).toEqual([
        { kind: 'fact', data: factPayload(0.9, { value: '新批次' }) }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('returns no candidates without a completed extraction run', () => {
    const fixture = createFixture()
    try {
      expect(fixture.repo.listAppliedCandidatesForRevision('ch-1', 'rev-1')).toEqual([])
      insertExtractionRun(fixture.sqlite, {
        id: 'run-running',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        status: 'running'
      })
      expect(fixture.repo.listAppliedCandidatesForRevision('ch-1', 'rev-1')).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('throws INVALID_INPUT when a selected candidate payload is corrupt', () => {
    const fixture = createFixture()
    try {
      insertExtractionRun(fixture.sqlite, {
        id: 'run-done',
        chapterId: 'ch-1',
        revisionId: 'rev-1'
      })
      insertCandidate(fixture.sqlite, {
        id: 'c-rejected-corrupt',
        extractionRunId: 'run-done',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        rawPayloadJson: '{"kind":"fact","data":',
        confidence: 0.9,
        status: 'rejected'
      })
      insertCandidate(fixture.sqlite, {
        id: 'c-pending-corrupt',
        extractionRunId: 'run-done',
        chapterId: 'ch-1',
        revisionId: 'rev-1',
        rawPayloadJson: '{"kind":"fact","data":{"subjectId":',
        confidence: 0.9
      })
      const error = captureError(() =>
        fixture.repo.listAppliedCandidatesForRevision('ch-1', 'rev-1')
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('抽取候选数据损坏，请重新分析')
    } finally {
      dispose(fixture)
    }
  })
})

describe('ImpactRepository.getOverview', () => {
  it('returns ledger version and stale chapter debt ordered by chapter order', () => {
    const fixture = createFixture()
    try {
      insertProject(fixture.sqlite, 7)
      insertChapter(fixture.sqlite, {
        id: 'ch-5',
        order: 5,
        title: '第五章',
        consistencyStatus: 'stale',
        staleSince: null
      })
      insertChapter(fixture.sqlite, {
        id: 'ch-3',
        order: 3,
        title: '第三章',
        status: 'canon',
        consistencyStatus: 'repairing',
        staleSince: null
      })
      insertChapter(fixture.sqlite, {
        id: 'ch-2',
        order: 2,
        title: '第二章',
        status: 'drafting',
        consistencyStatus: 'stale',
        staleSince: '2026-01-02T00:00:00.000Z'
      })
      insertChapter(fixture.sqlite, {
        id: 'ch-4',
        order: 4,
        title: '第四章',
        consistencyStatus: 'ok'
      })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-1',
        targetId: 'ch-1',
        status: 'ready'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-ch2',
        assertedInChapterId: 'ch-2'
      })

      insertImpactItem(fixture.sqlite, {
        id: 'stale-1',
        changeSetId: 'cs-1',
        targetId: 'ch-2',
        severity: 'medium'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'stale-2',
        changeSetId: 'cs-1',
        targetId: 'ch-2',
        severity: 'blocker'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'stale-3',
        changeSetId: 'cs-1',
        targetId: 'ch-2',
        severity: 'low'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'stale-applied',
        changeSetId: 'cs-1',
        targetId: 'ch-2',
        severity: 'blocker',
        status: 'applied'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'stale-dismissed',
        changeSetId: 'cs-1',
        targetId: 'ch-2',
        severity: 'high',
        status: 'dismissed'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'stale-fact-target',
        changeSetId: 'cs-1',
        targetType: 'fact',
        targetId: 'fact-ch2',
        severity: 'blocker'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'repairing-medium',
        changeSetId: 'cs-1',
        targetId: 'ch-3',
        severity: 'medium'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'repairing-high',
        changeSetId: 'cs-1',
        targetId: 'ch-3',
        severity: 'high'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'ch4-pending',
        changeSetId: 'cs-1',
        targetId: 'ch-4',
        severity: 'blocker'
      })

      const overview = fixture.repo.getOverview()
      expect(overview.ledgerVersion).toBe(7)
      expect(overview.staleChapters).toEqual([
        {
          chapterId: 'ch-2',
          order: 2,
          title: '第二章',
          staleSince: '2026-01-02T00:00:00.000Z',
          pendingImpacts: 3,
          maxSeverity: 'blocker'
        },
        {
          chapterId: 'ch-3',
          order: 3,
          title: '第三章',
          staleSince: null,
          pendingImpacts: 2,
          maxSeverity: 'high'
        },
        {
          chapterId: 'ch-5',
          order: 5,
          title: '第五章',
          staleSince: null,
          pendingImpacts: 0,
          maxSeverity: null
        }
      ])
      expect(() => ConsistencyOverviewSchema.parse(overview)).not.toThrow()
    } finally {
      dispose(fixture)
    }
  })

  it('orders change sets newest first with item counts and chapter target titles', () => {
    const fixture = createFixture()
    try {
      insertProject(fixture.sqlite, 2)
      insertChapter(fixture.sqlite, { id: 'ch-1', order: 1, title: '第一章' })
      insertChapter(fixture.sqlite, { id: 'ch-3', order: 3, title: '第三章' })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-old',
        scope: 'chapter',
        targetId: 'ch-1',
        baseRevisionId: 'rev-base',
        newRevisionId: 'rev-new',
        status: 'applied',
        summary: '旧变更',
        createdAt: '2026-01-01T00:00:00.000Z',
        appliedAt: '2026-01-01T01:00:00.000Z'
      })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-new',
        scope: 'fact',
        targetId: 'fact-1',
        status: 'ready',
        summary: '新变更',
        createdAt: '2026-01-03T00:00:00.000Z'
      })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-tie',
        scope: 'chapter',
        targetId: 'ch-3',
        status: 'ready',
        summary: '同刻后插入',
        createdAt: '2026-01-03T00:00:00.000Z'
      })

      insertImpactItem(fixture.sqlite, {
        id: 'old-pending',
        changeSetId: 'cs-old',
        targetId: 'ch-1',
        severity: 'low'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'old-applied-1',
        changeSetId: 'cs-old',
        targetId: 'ch-1',
        severity: 'high',
        status: 'applied'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'old-applied-2',
        changeSetId: 'cs-old',
        targetId: 'ch-1',
        severity: 'low',
        status: 'applied'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'old-dismissed',
        changeSetId: 'cs-old',
        targetId: 'ch-1',
        severity: 'medium',
        status: 'dismissed'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'new-pending',
        changeSetId: 'cs-new',
        targetType: 'fact',
        targetId: 'fact-1',
        severity: 'high'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'new-exception',
        changeSetId: 'cs-new',
        targetType: 'fact',
        targetId: 'fact-1',
        severity: 'medium',
        status: 'exception'
      })

      const overview = fixture.repo.getOverview()
      expect(overview.changeSets).toEqual([
        {
          id: 'cs-tie',
          scope: 'chapter',
          targetId: 'ch-3',
          targetTitle: '第三章',
          baseRevisionId: null,
          newRevisionId: null,
          status: 'ready',
          summary: '同刻后插入',
          createdAt: '2026-01-03T00:00:00.000Z',
          appliedAt: null,
          counts: { total: 0, pending: 0, applied: 0, dismissed: 0, exception: 0 }
        },
        {
          id: 'cs-new',
          scope: 'fact',
          targetId: 'fact-1',
          targetTitle: null,
          baseRevisionId: null,
          newRevisionId: null,
          status: 'ready',
          summary: '新变更',
          createdAt: '2026-01-03T00:00:00.000Z',
          appliedAt: null,
          counts: { total: 2, pending: 1, applied: 0, dismissed: 0, exception: 1 }
        },
        {
          id: 'cs-old',
          scope: 'chapter',
          targetId: 'ch-1',
          targetTitle: '第一章',
          baseRevisionId: 'rev-base',
          newRevisionId: 'rev-new',
          status: 'applied',
          summary: '旧变更',
          createdAt: '2026-01-01T00:00:00.000Z',
          appliedAt: '2026-01-01T01:00:00.000Z',
          counts: { total: 4, pending: 1, applied: 2, dismissed: 1, exception: 0 }
        }
      ])
      expect(() => ConsistencyOverviewSchema.parse(overview)).not.toThrow()
    } finally {
      dispose(fixture)
    }
  })

  it('orders impact items pending first by severity and recency, resolves fact targets, and maps evidence', () => {
    const fixture = createFixture()
    try {
      insertProject(fixture.sqlite, 1)
      insertChapter(fixture.sqlite, {
        id: 'ch-2',
        order: 2,
        title: '第二章',
        status: 'drafting'
      })
      insertChapter(fixture.sqlite, {
        id: 'ch-3',
        order: 3,
        title: '第三章',
        status: 'canon'
      })
      insertChapter(fixture.sqlite, {
        id: 'ch-4',
        order: 4,
        title: '第四章',
        status: 'canon'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-in-ch2',
        assertedInChapterId: 'ch-2'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-no-chapter',
        assertedInChapterId: null
      })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-order',
        targetId: 'ch-2',
        status: 'ready'
      })

      insertImpactItem(fixture.sqlite, {
        id: 'i-blocker-old',
        changeSetId: 'cs-order',
        targetId: 'ch-2',
        severity: 'blocker',
        reason: '旧阻断',
        suggestedFix: '修订第二章',
        autoFixable: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-medium',
        changeSetId: 'cs-order',
        targetId: 'ch-2',
        severity: 'medium',
        createdAt: '2026-01-04T00:00:00.000Z'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-low',
        changeSetId: 'cs-order',
        targetId: 'ch-2',
        severity: 'low',
        createdAt: '2026-01-03T00:00:00.000Z'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-fact-ch2',
        changeSetId: 'cs-order',
        targetType: 'fact',
        targetId: 'fact-in-ch2',
        severity: 'blocker',
        createdAt: '2026-01-05T00:00:00.000Z'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-high-a',
        changeSetId: 'cs-order',
        targetId: 'ch-3',
        severity: 'high',
        createdAt: '2026-01-02T00:00:00.000Z'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-high-b',
        changeSetId: 'cs-order',
        targetId: 'ch-3',
        severity: 'high',
        createdAt: '2026-01-02T00:00:00.000Z'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-applied-blocker',
        changeSetId: 'cs-order',
        targetId: 'ch-2',
        severity: 'blocker',
        status: 'applied',
        resolutionReason: '已修复',
        createdAt: '2026-01-06T00:00:00.000Z'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-dismissed-high',
        changeSetId: 'cs-order',
        targetId: 'ch-2',
        severity: 'high',
        status: 'dismissed',
        createdAt: '2026-01-07T00:00:00.000Z'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-ch4-blocker',
        changeSetId: 'cs-order',
        targetId: 'ch-4',
        severity: 'blocker',
        createdAt: '2026-01-06T00:00:00.000Z'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-exception-missing-fact',
        changeSetId: 'cs-order',
        targetType: 'fact',
        targetId: 'missing-fact',
        severity: 'high',
        status: 'exception',
        suggestedFix: null,
        autoFixable: false,
        resolutionReason: '例外理由',
        createdAt: '2026-01-01T00:00:00.000Z'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-ghost-chapter',
        changeSetId: 'cs-order',
        targetId: 'ghost-chapter',
        severity: 'medium',
        status: 'applied',
        createdAt: '2026-01-02T00:00:00.000Z'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-fact-no-chapter',
        changeSetId: 'cs-order',
        targetType: 'fact',
        targetId: 'fact-no-chapter',
        severity: 'low',
        createdAt: '2026-01-02T00:00:00.000Z'
      })

      insertEvidence(fixture.sqlite, {
        id: 'ev-a',
        impactItemId: 'i-blocker-old',
        evidenceType: 'fact',
        evidenceId: 'fact-x',
        quote: '事实引用',
        createdAt: '2026-01-02T00:00:00.000Z'
      })
      insertEvidence(fixture.sqlite, {
        id: 'ev-b',
        impactItemId: 'i-blocker-old',
        evidenceType: 'chapter',
        evidenceId: 'ch-2',
        quote: null,
        createdAt: '2026-01-01T00:00:00.000Z'
      })
      insertEvidence(fixture.sqlite, {
        id: 'ev-c',
        impactItemId: 'i-blocker-old',
        evidenceType: 'quote',
        evidenceId: null,
        quote: '同刻引用',
        createdAt: '2026-01-02T00:00:00.000Z'
      })
      insertEvidence(fixture.sqlite, {
        id: 'ev-fact',
        impactItemId: 'i-fact-ch2',
        evidenceType: 'fact',
        evidenceId: 'fact-in-ch2',
        quote: '依赖事实',
        createdAt: '2026-01-01T00:00:00.000Z'
      })

      const overview = fixture.repo.getOverview()
      expect(overview.impactItems.map((item) => item.id)).toEqual([
        'i-ch4-blocker',
        'i-fact-ch2',
        'i-blocker-old',
        'i-high-b',
        'i-high-a',
        'i-medium',
        'i-low',
        'i-fact-no-chapter',
        'i-applied-blocker',
        'i-dismissed-high',
        'i-exception-missing-fact',
        'i-ghost-chapter'
      ])

      const byId = new Map(overview.impactItems.map((item) => [item.id, item]))
      expect(byId.get('i-ch4-blocker')).toMatchObject({
        targetType: 'chapter',
        targetId: 'ch-4',
        targetChapterId: 'ch-4',
        targetChapterTitle: '第四章',
        targetChapterStatus: 'canon',
        severity: 'blocker',
        status: 'pending',
        autoFixable: false,
        suggestedFix: '',
        resolutionReason: null,
        evidence: []
      })
      expect(byId.get('i-fact-ch2')).toMatchObject({
        targetType: 'fact',
        targetId: 'fact-in-ch2',
        targetChapterId: 'ch-2',
        targetChapterTitle: '第二章',
        targetChapterStatus: 'drafting',
        severity: 'blocker',
        status: 'pending',
        evidence: [
          {
            id: 'ev-fact',
            evidenceType: 'fact',
            evidenceId: 'fact-in-ch2',
            quote: '依赖事实'
          }
        ]
      })
      expect(byId.get('i-blocker-old')).toMatchObject({
        targetType: 'chapter',
        targetId: 'ch-2',
        targetChapterId: 'ch-2',
        targetChapterTitle: '第二章',
        targetChapterStatus: 'drafting',
        reason: '旧阻断',
        suggestedFix: '修订第二章',
        autoFixable: true,
        status: 'pending',
        evidence: [
          {
            id: 'ev-b',
            evidenceType: 'chapter',
            evidenceId: 'ch-2',
            quote: null
          },
          {
            id: 'ev-a',
            evidenceType: 'fact',
            evidenceId: 'fact-x',
            quote: '事实引用'
          },
          {
            id: 'ev-c',
            evidenceType: 'quote',
            evidenceId: null,
            quote: '同刻引用'
          }
        ]
      })
      expect(byId.get('i-fact-no-chapter')).toMatchObject({
        targetType: 'fact',
        targetId: 'fact-no-chapter',
        targetChapterId: null,
        targetChapterTitle: null,
        targetChapterStatus: null
      })
      expect(byId.get('i-exception-missing-fact')).toEqual({
        id: 'i-exception-missing-fact',
        changeSetId: 'cs-order',
        targetType: 'fact',
        targetId: 'missing-fact',
        targetChapterId: null,
        targetChapterTitle: null,
        targetChapterStatus: null,
        severity: 'high',
        reason: '原因-i-exception-missing-fact',
        suggestedFix: '',
        autoFixable: false,
        status: 'exception',
        resolutionReason: '例外理由',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        evidence: []
      })
      expect(byId.get('i-ghost-chapter')).toMatchObject({
        targetType: 'chapter',
        targetId: 'ghost-chapter',
        targetChapterId: 'ghost-chapter',
        targetChapterTitle: null,
        targetChapterStatus: null
      })
      expect(byId.get('i-applied-blocker')).toMatchObject({
        status: 'applied',
        resolutionReason: '已修复',
        targetChapterId: 'ch-2',
        targetChapterTitle: '第二章',
        targetChapterStatus: 'drafting'
      })

      expect(() => ConsistencyOverviewSchema.parse(overview)).not.toThrow()
    } finally {
      dispose(fixture)
    }
  })

  it('supports empty overviews with default ledger version and getImpactItem lookups', () => {
    const fixture = createFixture()
    try {
      const empty = fixture.repo.getOverview()
      expect(empty).toEqual({
        ledgerVersion: 0,
        staleChapters: [],
        changeSets: [],
        impactItems: []
      })
      expect(fixture.repo.getImpactItem('missing')).toBeNull()

      insertProject(fixture.sqlite, 3)
      insertChapter(fixture.sqlite, { id: 'ch-1', order: 1, title: '第一章' })
      insertChangeSet(fixture.sqlite, { id: 'cs-single', targetId: 'ch-1' })
      insertFact(fixture.sqlite, {
        id: 'fact-single',
        assertedInChapterId: 'ch-1'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-single',
        changeSetId: 'cs-single',
        targetType: 'fact',
        targetId: 'fact-single',
        severity: 'high',
        autoFixable: true
      })
      insertEvidence(fixture.sqlite, {
        id: 'ev-single',
        impactItemId: 'i-single',
        evidenceType: 'fact',
        evidenceId: 'fact-single',
        quote: '引用'
      })

      const single = fixture.repo.getImpactItem('i-single')
      expect(single).not.toBeNull()
      expect(single?.targetChapterId).toBe('ch-1')
      expect(single?.targetChapterTitle).toBe('第一章')
      expect(single?.targetChapterStatus).toBe('canon')
      expect(single?.autoFixable).toBe(true)
      expect(single?.evidence).toHaveLength(1)
      expect(fixture.repo.getOverview().impactItems).toEqual([single])
    } finally {
      dispose(fixture)
    }
  })

  it('returns a full overview with more than 500 chapters, facts, change sets, items, and evidence rows', () => {
    const fixture = createFixture()
    try {
      const count = 510
      const timestamp = '2026-01-01T00:00:00.000Z'
      insertProject(fixture.sqlite, 9)
      fixture.sqlite.transaction(() => {
        for (let index = 1; index <= count; index += 1) {
          const suffix = String(index).padStart(3, '0')
          const chapterId = `ch-${suffix}`
          const factId = `fact-${suffix}`
          const changeSetId = `cs-${suffix}`
          insertChapter(fixture.sqlite, {
            id: chapterId,
            order: index,
            title: `第${index}章`,
            createdAt: timestamp,
            updatedAt: timestamp
          })
          insertFact(fixture.sqlite, {
            id: factId,
            assertedInChapterId: chapterId,
            createdAt: timestamp,
            updatedAt: timestamp
          })
          insertChangeSet(fixture.sqlite, {
            id: changeSetId,
            scope: 'chapter',
            targetId: chapterId,
            status: 'ready',
            createdAt: timestamp
          })
          insertImpactItem(fixture.sqlite, {
            id: `item-ch-${suffix}`,
            changeSetId,
            targetType: 'chapter',
            targetId: chapterId,
            severity: 'high',
            createdAt: timestamp
          })
          insertImpactItem(fixture.sqlite, {
            id: `item-fact-${suffix}`,
            changeSetId,
            targetType: 'fact',
            targetId: factId,
            severity: 'high',
            createdAt: timestamp
          })
          insertEvidence(fixture.sqlite, {
            id: `ev-ch-${suffix}`,
            impactItemId: `item-ch-${suffix}`,
            evidenceType: 'chapter',
            evidenceId: chapterId,
            createdAt: timestamp
          })
          insertEvidence(fixture.sqlite, {
            id: `ev-fact-${suffix}`,
            impactItemId: `item-fact-${suffix}`,
            evidenceType: 'fact',
            evidenceId: factId,
            createdAt: timestamp
          })
        }
      })()

      const overview = fixture.repo.getOverview()
      expect(overview.changeSets).toHaveLength(count)
      expect(overview.impactItems).toHaveLength(count * 2)
      expect(overview.impactItems[0]).toMatchObject({
        id: 'item-fact-510',
        targetChapterId: 'ch-510',
        targetChapterTitle: '第510章',
        targetChapterStatus: 'canon',
        evidence: [
          {
            id: 'ev-fact-510',
            evidenceType: 'fact',
            evidenceId: 'fact-510',
            quote: null
          }
        ]
      })
      const factItem = overview.impactItems.find((item) => item.id === 'item-fact-001')!
      expect(factItem).toMatchObject({
        targetType: 'fact',
        targetId: 'fact-001',
        targetChapterId: 'ch-001',
        targetChapterTitle: '第1章',
        targetChapterStatus: 'canon'
      })
      expect(factItem.evidence).toEqual([
        {
          id: 'ev-fact-001',
          evidenceType: 'fact',
          evidenceId: 'fact-001',
          quote: null
        }
      ])
      expect(overview.changeSets[0]).toMatchObject({
        id: 'cs-510',
        targetTitle: '第510章',
        counts: { total: 2, pending: 2, applied: 0, dismissed: 0, exception: 0 }
      })
      expect(() => ConsistencyOverviewSchema.parse(overview)).not.toThrow()
    } finally {
      dispose(fixture)
    }
  })
})

describe('ImpactRepository.resolveImpactItem', () => {
  it('rejects missing and non-pending items with typed errors', () => {
    const fixture = createFixture()
    try {
      const missing = captureError(() => fixture.repo.resolveImpactItem('missing', 'dismiss', '原因'))
      expect(missing.code).toBe('NOT_FOUND')
      expect(missing.message).toBe('影响项不存在')

      insertChapter(fixture.sqlite, { id: 'ch-1', order: 1 })
      insertChangeSet(fixture.sqlite, { id: 'cs-1', targetId: 'ch-1', status: 'applied' })
      insertImpactItem(fixture.sqlite, {
        id: 'i-applied',
        changeSetId: 'cs-1',
        targetId: 'ch-1',
        severity: 'high',
        status: 'applied'
      })
      const notPending = captureError(() =>
        fixture.repo.resolveImpactItem('i-applied', 'dismiss', '原因')
      )
      expect(notPending.code).toBe('INVALID_INPUT')
      expect(notPending.message).toBe('只能处理待处理的影响项')
      expect(
        queryRow<{ status: string }>(
          fixture.sqlite,
          `SELECT status FROM impact_items WHERE id = 'i-applied'`
        )?.status
      ).toBe('applied')
    } finally {
      dispose(fixture)
    }
  })

  it('resolves dismiss and exception actions and refreshes the change set status', () => {
    const fixture = createFixture()
    try {
      const old = '2026-01-01T00:00:00.000Z'
      insertChapter(fixture.sqlite, { id: 'ch-1', order: 1 })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-a',
        targetId: 'ch-1',
        status: 'ready',
        appliedAt: null
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-dismiss',
        changeSetId: 'cs-a',
        targetId: 'ch-1',
        severity: 'high',
        createdAt: old,
        updatedAt: old
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-exception',
        changeSetId: 'cs-a',
        targetId: 'ch-1',
        severity: 'medium',
        createdAt: old,
        updatedAt: old
      })

      fixture.repo.resolveImpactItem('i-dismiss', 'dismiss', '不影响主线')
      const dismissed = queryRow<{
        status: string
        resolution_reason: string | null
        resolved_at: string | null
        updated_at: string
      }>(
        fixture.sqlite,
        `SELECT status, resolution_reason, resolved_at, updated_at
         FROM impact_items WHERE id = 'i-dismiss'`
      )
      expect(dismissed?.status).toBe('dismissed')
      expect(dismissed?.resolution_reason).toBe('不影响主线')
      expect(dismissed?.resolved_at).not.toBeNull()
      expect(dismissed?.resolved_at).not.toBe(old)
      expect(dismissed?.updated_at).toBe(dismissed?.resolved_at)

      const midway = queryRow<{ status: string; applied_at: string | null }>(
        fixture.sqlite,
        `SELECT status, applied_at FROM change_sets WHERE id = 'cs-a'`
      )
      expect(midway).toEqual({ status: 'ready', applied_at: null })

      fixture.repo.resolveImpactItem('i-exception', 'exception', '作者例外')
      const exception = queryRow<{
        status: string
        resolution_reason: string | null
        resolved_at: string | null
      }>(
        fixture.sqlite,
        `SELECT status, resolution_reason, resolved_at
         FROM impact_items WHERE id = 'i-exception'`
      )
      expect(exception?.status).toBe('exception')
      expect(exception?.resolution_reason).toBe('作者例外')
      expect(exception?.resolved_at).not.toBeNull()

      const finalSet = queryRow<{ status: string; applied_at: string | null }>(
        fixture.sqlite,
        `SELECT status, applied_at FROM change_sets WHERE id = 'cs-a'`
      )
      expect(finalSet).toEqual({ status: 'dismissed', applied_at: null })
    } finally {
      dispose(fixture)
    }
  })

  it('marks the change set applied when resolving the last pending item after an applied item', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, { id: 'ch-1', order: 1 })
      insertChangeSet(fixture.sqlite, {
        id: 'cs-b',
        targetId: 'ch-1',
        status: 'ready',
        appliedAt: null
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-applied',
        changeSetId: 'cs-b',
        targetId: 'ch-1',
        severity: 'blocker',
        status: 'applied',
        resolutionReason: '章节已重新定稿',
        resolvedAt: '2026-01-01T00:00:00.000Z'
      })
      insertImpactItem(fixture.sqlite, {
        id: 'i-pending',
        changeSetId: 'cs-b',
        targetId: 'ch-1',
        severity: 'low'
      })

      fixture.repo.resolveImpactItem('i-pending', 'dismiss', '可以忽略')

      const changeSet = queryRow<{ status: string; applied_at: string | null }>(
        fixture.sqlite,
        `SELECT status, applied_at FROM change_sets WHERE id = 'cs-b'`
      )
      expect(changeSet?.status).toBe('applied')
      expect(changeSet?.applied_at).not.toBeNull()
      const applied = queryRow<{
        status: string
        resolution_reason: string | null
        resolved_at: string | null
      }>(
        fixture.sqlite,
        `SELECT status, resolution_reason, resolved_at
         FROM impact_items WHERE id = 'i-applied'`
      )
      expect(applied).toEqual({
        status: 'applied',
        resolution_reason: '章节已重新定稿',
        resolved_at: '2026-01-01T00:00:00.000Z'
      })
    } finally {
      dispose(fixture)
    }
  })
})

describe('ImpactRepository.rebuildRuleDependencies', () => {
  it('rebuilds rule dependencies through the repository transaction', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-lin', '林昼')
      insertFact(fixture.sqlite, {
        id: 'fact-have',
        subjectId: 'entity-lin',
        predicate: 'has_ability',
        value: '灵视'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-use',
        subjectId: 'entity-lin',
        predicate: 'uses_ability',
        value: '灵视'
      })
      expect(fixture.repo.rebuildRuleDependencies()).toBe(1)
      const rows = queryRows<{ from_fact_id: string; to_fact_id: string; source: string }>(
        fixture.sqlite,
        `SELECT from_fact_id, to_fact_id, source FROM fact_dependencies`
      )
      expect(rows).toEqual([
        { from_fact_id: 'fact-use', to_fact_id: 'fact-have', source: 'rule' }
      ])
    } finally {
      dispose(fixture)
    }
  })
})

describe('transaction helper atomicity', () => {
  it('rolls back inserted change set rows when the transaction throws', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, { id: 'ch-1', order: 1 })
      expect(() =>
        fixture.db.transaction((tx) => {
          insertChangeSetInTx(
            tx,
            {
              scope: 'chapter',
              targetId: 'ch-1',
              baseRevisionId: null,
              newRevisionId: 'rev-new',
              summary: '会回滚',
              items: [impactDraft({ targetChapterId: 'ch-1', evidence: [] })]
            },
            nowIso()
          )
          throw new Error('boom')
        })
      ).toThrow('boom')
      expect(queryRows(fixture.sqlite, 'SELECT id FROM change_sets')).toEqual([])
      expect(queryRows(fixture.sqlite, 'SELECT id FROM impact_items')).toEqual([])
      expect(queryRows(fixture.sqlite, 'SELECT id FROM impact_evidence')).toEqual([])
      expect(
        queryRow<{ consistency_status: string; stale_since: string | null }>(
          fixture.sqlite,
          `SELECT consistency_status, stale_since FROM chapters WHERE id = 'ch-1'`
        )
      ).toEqual({ consistency_status: 'ok', stale_since: null })
    } finally {
      dispose(fixture)
    }
  })
})
