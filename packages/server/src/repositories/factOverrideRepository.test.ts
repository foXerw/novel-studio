import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  nowIso,
  type FactOverrideAction,
  type FactOverridePayload,
  type FactPredicate,
  type NarrativeMode,
  type TruthStatus
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { ChapterFactsService } from '../services/chapterFactsService'
import { factSemanticKey, type FactSnapshot } from '../services/impactAnalysis'
import { ChapterRepository } from './chapterRepository'
import { FactOverrideRepository } from './factOverrideRepository'
import { ImpactRepository } from './impactRepository'

interface Fixture {
  dir: string
  sqlite: SqliteDatabase
  repo: FactOverrideRepository
  impact: ImpactRepository
  heroId: string
  cityId: string
  keyId: string
  shadowId: string
  chapterId: string
  revisionId: string
  otherChapterId: string
  otherRevisionId: string
}

const HERO_ID = 'entity-hero'
const CITY_ID = 'entity-city'
const KEY_ID = 'entity-key'
const SHADOW_ID = 'entity-shadow'
const CHAPTER_ID = 'chapter-1'
const REVISION_ID = 'revision-1'
const OTHER_CHAPTER_ID = 'chapter-2'
const OTHER_REVISION_ID = 'revision-2'
const BASE_TIME = '2026-01-01T00:00:00.000Z'

function createFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-fact-overrides-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)
  insertProject(sqlite, 4)
  insertEntity(sqlite, { id: HERO_ID, name: '林昼', type: 'character' })
  insertEntity(sqlite, { id: CITY_ID, name: '无光之城', type: 'location' })
  insertEntity(sqlite, { id: KEY_ID, name: '青铜钥匙', type: 'item' })
  insertEntity(sqlite, { id: SHADOW_ID, name: '影', type: 'character' })
  const chapter = insertChapter(sqlite, {
    id: CHAPTER_ID,
    order: 1,
    title: '雨夜',
    status: 'canon',
    withCanonRevision: true
  })
  const other = insertChapter(sqlite, {
    id: OTHER_CHAPTER_ID,
    order: 2,
    title: '无光之城',
    status: 'canon',
    withCanonRevision: true
  })
  const revisionId = chapter.revisionId!
  const otherRevisionId = other.revisionId!
  // Re-anchor the fixture revision ids to stable constants referenced in assertions.
  sqlite
    .prepare<[string, string]>('UPDATE chapter_revisions SET id = ? WHERE id = ?')
    .run(REVISION_ID, revisionId)
  sqlite
    .prepare<[string, string]>('UPDATE chapters SET canon_revision_id = ? WHERE id = ?')
    .run(REVISION_ID, CHAPTER_ID)
  sqlite
    .prepare<[string, string]>('UPDATE chapter_revisions SET id = ? WHERE id = ?')
    .run(OTHER_REVISION_ID, otherRevisionId)
  sqlite
    .prepare<[string, string]>('UPDATE chapters SET canon_revision_id = ? WHERE id = ?')
    .run(OTHER_REVISION_ID, OTHER_CHAPTER_ID)

  return {
    dir,
    sqlite,
    repo: new FactOverrideRepository(sqlite),
    impact: new ImpactRepository(sqlite),
    heroId: HERO_ID,
    cityId: CITY_ID,
    keyId: KEY_ID,
    shadowId: SHADOW_ID,
    chapterId: CHAPTER_ID,
    revisionId: REVISION_ID,
    otherChapterId: OTHER_CHAPTER_ID,
    otherRevisionId: OTHER_REVISION_ID
  }
}

function dispose(fixture: Fixture): void {
  fixture.sqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function run(sqlite: SqliteDatabase, sql: string, ...params: unknown[]): void {
  sqlite.prepare<unknown[]>(sql).run(...params)
}

function queryRows<T>(sqlite: SqliteDatabase, sql: string, ...params: unknown[]): T[] {
  return sqlite.prepare<unknown[], T>(sql).all(...params)
}

function queryRow<T>(
  sqlite: SqliteDatabase,
  sql: string,
  ...params: unknown[]
): T | undefined {
  return sqlite.prepare<unknown[], T>(sql).get(...params)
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

function insertEntity(
  sqlite: SqliteDatabase,
  seed: { id: string; name: string; type: string }
): void {
  const now = nowIso()
  run(
    sqlite,
    `INSERT INTO entities (id, type, name, aliases_json, status, created_at, updated_at)
     VALUES (?, ?, ?, '[]', 'active', ?, ?)`,
    seed.id,
    seed.type,
    seed.name,
    now,
    now
  )
}

function insertChapter(
  sqlite: SqliteDatabase,
  seed: {
    id: string
    order: number
    title: string
    status?: 'planned' | 'drafting' | 'reviewing' | 'canon'
    withCanonRevision?: boolean
    consistencyStatus?: 'ok' | 'stale' | 'repairing'
  }
): { revisionId: string | null } {
  const now = nowIso()
  run(
    sqlite,
    `INSERT INTO plan_items (id, level, "order", title, status, source, created_at, updated_at)
     VALUES (?, 'chapter', ?, ?, 'approved', 'user', ?, ?)`,
    seed.id,
    seed.order,
    seed.title,
    now,
    now
  )
  run(
    sqlite,
    `INSERT INTO chapters
       (id, "order", title, status, consistency_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    seed.id,
    seed.order,
    seed.title,
    seed.status ?? 'canon',
    seed.consistencyStatus ?? 'ok',
    now,
    now
  )
  if (seed.withCanonRevision !== true) {
    return { revisionId: null }
  }
  const revisionId = `rev-${seed.id}`
  run(
    sqlite,
    `INSERT INTO chapter_revisions
       (id, chapter_id, revision_no, content_text, source, status, word_count,
        created_at, approved_at)
     VALUES (?, ?, 1, '正文', 'human', 'canon', 2, ?, ?)`,
    revisionId,
    seed.id,
    now,
    now
  )
  run(
    sqlite,
    'UPDATE chapters SET canon_revision_id = ? WHERE id = ?',
    revisionId,
    seed.id
  )
  return { revisionId }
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
  revealedInChapterId?: string | null
  revealedInOrder?: number | null
  assertedInChapterId?: string | null
  sourceRevisionId?: string | null
  sourceQuote?: string | null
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
       time_precision, revealed_in_chapter_id, revealed_in_order, asserted_in_chapter_id,
       source_revision_id, source_quote, narrative_mode, truth_status, confidence, status,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    seed.id,
    seed.subjectId ?? null,
    seed.predicate ?? 'status',
    seed.objectId ?? null,
    valueJson,
    seed.validFromTick ?? null,
    seed.validToTick ?? null,
    seed.timePrecision ?? 'unknown',
    seed.revealedInChapterId ?? null,
    seed.revealedInOrder ?? null,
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

function insertReveal(
  sqlite: SqliteDatabase,
  seed: {
    id: string
    factId: string
    chapterId: string
    order: number
    truthStatus?: TruthStatus
    narrativeMode?: NarrativeMode
    note?: string | null
    sourceRevisionId?: string | null
    createdAt?: string
  }
): void {
  run(
    sqlite,
    `INSERT INTO fact_reveals
       (id, fact_id, chapter_id, "order", truth_status, narrative_mode, note,
        source_revision_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    seed.id,
    seed.factId,
    seed.chapterId,
    seed.order,
    seed.truthStatus ?? 'true',
    seed.narrativeMode ?? 'reality',
    seed.note ?? null,
    seed.sourceRevisionId ?? null,
    seed.createdAt ?? nowIso()
  )
}

function insertOverrideRow(
  sqlite: SqliteDatabase,
  seed: {
    id: string
    chapterId: string
    action: FactOverrideAction
    matchKey: string
    payloadJson: string | null
    scope?: 'revision' | 'chapter' | 'project'
    reason?: string
    status?: 'active' | 'revoked'
    targetFactId?: string | null
    revisionId?: string | null
    createdAt?: string
    updatedAt?: string
  }
): void {
  const now = nowIso()
  run(
    sqlite,
    `INSERT INTO fact_overrides
       (id, chapter_id, revision_id, target_fact_id, match_key, action, payload_json,
        scope, reason, status, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'user', ?, ?)`,
    seed.id,
    seed.chapterId,
    seed.revisionId ?? null,
    seed.targetFactId ?? null,
    seed.matchKey,
    seed.action,
    seed.payloadJson,
    seed.scope ?? 'chapter',
    seed.reason ?? '说明',
    seed.status ?? 'active',
    seed.createdAt ?? now,
    seed.updatedAt ?? now
  )
}

function factSnapshot(seed: {
  id: string
  subjectId: string | null
  predicate: FactPredicate
  objectId: string | null
  value: string | null
}): FactSnapshot {
  return {
    ...seed,
    validFromTick: null,
    validToTick: null,
    timePrecision: 'unknown',
    truthStatus: 'true',
    narrativeMode: 'reality',
    assertedInChapterId: null,
    sourceQuote: null,
    sourceRevisionId: null
  }
}

interface LedgerFactRow {
  id: string
  subject_id: string | null
  predicate: string
  object_id: string | null
  value_json: string | null
  valid_from_tick: number | null
  valid_to_tick: number | null
  time_precision: string
  revealed_in_chapter_id: string | null
  revealed_in_order: number | null
  asserted_in_chapter_id: string | null
  source_revision_id: string | null
  source_quote: string | null
  narrative_mode: string
  truth_status: string
  confidence: number
  status: string
  superseded_by_id: string | null
  created_at: string
  updated_at: string
}

interface OverrideRow {
  id: string
  chapter_id: string
  revision_id: string | null
  target_fact_id: string | null
  match_key: string
  action: string
  payload_json: string | null
  scope: string
  reason: string
  status: string
  created_by: string
  created_at: string
  updated_at: string
}

interface ChangeSetRow {
  id: string
  scope: string
  target_id: string
  base_revision_id: string | null
  new_revision_id: string | null
  status: string
  summary: string
  created_at: string
  applied_at: string | null
}

interface ImpactItemRow {
  id: string
  change_set_id: string
  target_type: string
  target_id: string
  severity: string
  reason: string
  suggested_fix: string
  auto_fixable: number
  status: string
  created_at: string
  updated_at: string
}

interface ImpactEvidenceRow {
  id: string
  impact_item_id: string
  evidence_type: string
  evidence_id: string | null
  quote: string | null
}

interface AuditRow {
  entity_type: string
  entity_id: string | null
  action: string
  actor: string
  reason: string | null
  after_json: string | null
}

function getLedgerVersion(sqlite: SqliteDatabase): number {
  return (
    queryRow<{ ledger_version: number }>(sqlite, 'SELECT ledger_version FROM project')
      ?.ledger_version ?? -1
  )
}

function readAuditRows(sqlite: SqliteDatabase): AuditRow[] {
  return queryRows<AuditRow>(
    sqlite,
    `SELECT entity_type, entity_id, action, actor, reason, after_json
       FROM audit_log ORDER BY rowid`
  )
}

function readFacts(sqlite: SqliteDatabase): LedgerFactRow[] {
  return queryRows<LedgerFactRow>(sqlite, 'SELECT * FROM facts ORDER BY rowid')
}

function readOverrides(sqlite: SqliteDatabase): OverrideRow[] {
  return queryRows<OverrideRow>(sqlite, 'SELECT * FROM fact_overrides ORDER BY rowid')
}

function readChangeSets(sqlite: SqliteDatabase): ChangeSetRow[] {
  return queryRows<ChangeSetRow>(sqlite, 'SELECT * FROM change_sets ORDER BY rowid')
}

function readImpactItems(sqlite: SqliteDatabase): ImpactItemRow[] {
  return queryRows<ImpactItemRow>(sqlite, 'SELECT * FROM impact_items ORDER BY rowid')
}

function readEvidence(sqlite: SqliteDatabase): ImpactEvidenceRow[] {
  return queryRows<ImpactEvidenceRow>(
    sqlite,
    `SELECT id, impact_item_id, evidence_type, evidence_id, quote
       FROM impact_evidence ORDER BY rowid`
  )
}

const OWN_SUGGESTED_FIX = '修订本章正文使其与事实修正一致后重新定稿，或进行新的修正。'

describe('FactOverrideRepository.getChapterFacts', () => {
  it('returns editable canon facts with entity names, decoded values, overrides newest first, and entity options', () => {
    const fixture = createFixture()
    try {
      insertFact(fixture.sqlite, {
        id: 'fact-1',
        subjectId: fixture.heroId,
        predicate: 'has_ability',
        objectId: null,
        value: '灵视',
        assertedInChapterId: fixture.chapterId,
        revealedInChapterId: fixture.chapterId,
        revealedInOrder: 1,
        sourceRevisionId: fixture.revisionId,
        sourceQuote: '林昼拥有灵视。',
        createdAt: '2026-01-01T00:00:01.000Z'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-2',
        subjectId: fixture.heroId,
        predicate: 'located_at',
        objectId: fixture.cityId,
        value: null,
        rawValueJson: '{"note":"raw"}',
        assertedInChapterId: fixture.chapterId,
        revealedInChapterId: fixture.chapterId,
        revealedInOrder: 1,
        sourceRevisionId: fixture.revisionId,
        sourceQuote: '林昼在无光之城。',
        createdAt: '2026-01-01T00:00:02.000Z'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-retconned',
        subjectId: fixture.heroId,
        predicate: 'has_ability',
        value: '旧能力',
        assertedInChapterId: fixture.chapterId,
        status: 'retconned'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-other-chapter',
        subjectId: fixture.heroId,
        predicate: 'has_ability',
        value: '别章能力',
        assertedInChapterId: fixture.otherChapterId
      })
      insertOverrideRow(fixture.sqlite, {
        id: 'override-old',
        chapterId: fixture.chapterId,
        action: 'suppress',
        matchKey: 'hero|has_ability||灵视',
        payloadJson: null,
        reason: '旧修正',
        createdAt: '2026-01-01T00:00:01.000Z'
      })
      insertOverrideRow(fixture.sqlite, {
        id: 'override-new',
        chapterId: fixture.chapterId,
        action: 'replace',
        matchKey: 'hero|has_ability||灵视',
        payloadJson: JSON.stringify({ value: '预知' }),
        reason: '新修正',
        createdAt: '2026-01-01T00:00:02.000Z'
      })
      insertOverrideRow(fixture.sqlite, {
        id: 'override-revoked',
        chapterId: fixture.chapterId,
        action: 'suppress',
        matchKey: 'x',
        payloadJson: null,
        status: 'revoked'
      })
      insertOverrideRow(fixture.sqlite, {
        id: 'override-other',
        chapterId: fixture.otherChapterId,
        action: 'suppress',
        matchKey: 'x',
        payloadJson: null
      })

      const view = fixture.repo.getChapterFacts(fixture.chapterId)

      expect(view.chapterId).toBe(fixture.chapterId)
      expect(view.canonRevisionId).toBe(fixture.revisionId)
      expect(view.editable).toBe(true)
      expect(view.facts).toEqual([
        {
          id: 'fact-1',
          subjectId: fixture.heroId,
          subjectName: '林昼',
          predicate: 'has_ability',
          objectId: null,
          objectName: null,
          value: '灵视',
          truthStatus: 'true',
          narrativeMode: 'reality',
          validFromTick: null,
          validToTick: null,
          timePrecision: 'unknown',
          quote: '林昼拥有灵视。',
          createdAt: '2026-01-01T00:00:01.000Z'
        },
        {
          id: 'fact-2',
          subjectId: fixture.heroId,
          subjectName: '林昼',
          predicate: 'located_at',
          objectId: fixture.cityId,
          objectName: '无光之城',
          value: '{"note":"raw"}',
          truthStatus: 'true',
          narrativeMode: 'reality',
          validFromTick: null,
          validToTick: null,
          timePrecision: 'unknown',
          quote: '林昼在无光之城。',
          createdAt: '2026-01-01T00:00:02.000Z'
        }
      ])
      expect(view.overrides).toEqual([
        {
          id: 'override-new',
          chapterId: fixture.chapterId,
          revisionId: null,
          targetFactId: null,
          matchKey: 'hero|has_ability||灵视',
          action: 'replace',
          payload: { value: '预知' },
          scope: 'chapter',
          reason: '新修正',
          status: 'active',
          createdAt: '2026-01-01T00:00:02.000Z',
          updatedAt: expect.any(String)
        },
        {
          id: 'override-old',
          chapterId: fixture.chapterId,
          revisionId: null,
          targetFactId: null,
          matchKey: 'hero|has_ability||灵视',
          action: 'suppress',
          payload: null,
          scope: 'chapter',
          reason: '旧修正',
          status: 'active',
          createdAt: '2026-01-01T00:00:01.000Z',
          updatedAt: expect.any(String)
        }
      ])
      expect(view.entities.map((entity) => entity.name)).toEqual(
        ['影', '无光之城', '林昼', '青铜钥匙'].sort()
      )
      expect(view.entities).toContainEqual({
        id: fixture.heroId,
        name: '林昼',
        type: 'character'
      })
    } finally {
      dispose(fixture)
    }
  })

  it('marks non-canon chapters and canon chapters without a canon revision non-editable and rejects missing chapters', () => {
    const fixture = createFixture()
    try {
      const drafting = insertChapter(fixture.sqlite, {
        id: 'chapter-drafting',
        order: 3,
        title: '草稿',
        status: 'drafting',
        withCanonRevision: false
      })
      expect(drafting.revisionId).toBeNull()
      const draftingView = fixture.repo.getChapterFacts('chapter-drafting')
      expect(draftingView).toMatchObject({
        chapterId: 'chapter-drafting',
        canonRevisionId: null,
        editable: false
      })

      insertChapter(fixture.sqlite, {
        id: 'chapter-canon-no-rev',
        order: 4,
        title: '无版本定稿',
        status: 'canon',
        withCanonRevision: false
      })
      const canonNoRevision = fixture.repo.getChapterFacts('chapter-canon-no-rev')
      expect(canonNoRevision).toMatchObject({
        canonRevisionId: null,
        editable: false
      })

      const error = captureError(() => fixture.repo.getChapterFacts('missing'))
      expect(error.code).toBe('NOT_FOUND')
      expect(error.message).toBe('章节不存在')
    } finally {
      dispose(fixture)
    }
  })
})

describe('FactOverrideRepository.listActiveForChapter', () => {
  it('loads active chapter and project scope overrides in rowid order and skips revision scope or corrupt payloads', () => {
    const fixture = createFixture()
    try {
      const projectPayload = {
        subjectId: fixture.heroId,
        predicate: 'has_ability',
        objectId: null,
        value: '预知',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        truthStatus: 'true',
        narrativeMode: 'reality'
      } satisfies FactOverridePayload
      insertOverrideRow(fixture.sqlite, {
        id: 'row-1',
        chapterId: fixture.chapterId,
        action: 'suppress',
        matchKey: 'k1',
        payloadJson: null,
        reason: '一'
      })
      insertOverrideRow(fixture.sqlite, {
        id: 'row-2',
        chapterId: fixture.otherChapterId,
        action: 'replace',
        matchKey: 'k2',
        payloadJson: JSON.stringify({ value: '别章' }),
        reason: '二'
      })
      insertOverrideRow(fixture.sqlite, {
        id: 'row-3',
        chapterId: fixture.chapterId,
        action: 'suppress',
        matchKey: 'k3',
        payloadJson: null,
        status: 'revoked',
        reason: '三'
      })
      insertOverrideRow(fixture.sqlite, {
        id: 'row-4',
        chapterId: fixture.otherChapterId,
        action: 'assert',
        matchKey: 'k4',
        payloadJson: JSON.stringify(projectPayload),
        scope: 'project',
        reason: '四'
      })
      insertOverrideRow(fixture.sqlite, {
        id: 'row-5',
        chapterId: fixture.chapterId,
        action: 'replace',
        matchKey: 'k5',
        payloadJson: JSON.stringify({ value: '版本' }),
        scope: 'revision',
        reason: '五'
      })
      insertOverrideRow(fixture.sqlite, {
        id: 'row-6',
        chapterId: fixture.chapterId,
        action: 'replace',
        matchKey: 'k6',
        payloadJson: 'not-json',
        reason: '六'
      })
      insertOverrideRow(fixture.sqlite, {
        id: 'row-7',
        chapterId: fixture.chapterId,
        action: 'replace',
        matchKey: 'k7',
        payloadJson: JSON.stringify({ predicate: 'teleports' }),
        reason: '七'
      })
      insertOverrideRow(fixture.sqlite, {
        id: 'row-8',
        chapterId: fixture.chapterId,
        action: 'replace',
        matchKey: 'k8',
        payloadJson: JSON.stringify({ value: '有效' }),
        reason: '八'
      })

      const active = fixture.repo.listActiveForChapter(fixture.chapterId)

      expect(active).toEqual([
        {
          id: 'row-1',
          chapterId: fixture.chapterId,
          action: 'suppress',
          matchKey: 'k1',
          payload: null,
          reason: '一',
          scope: 'chapter'
        },
        {
          id: 'row-4',
          chapterId: fixture.otherChapterId,
          action: 'assert',
          matchKey: 'k4',
          payload: projectPayload,
          reason: '四',
          scope: 'project'
        },
        {
          id: 'row-8',
          chapterId: fixture.chapterId,
          action: 'replace',
          matchKey: 'k8',
          payload: { value: '有效' },
          reason: '八',
          scope: 'chapter'
        }
      ])
    } finally {
      dispose(fixture)
    }
  })
})

describe('FactOverrideRepository.applyCorrection validation', () => {
  it('rejects missing/non-canon chapters and empty reasons with exact Chinese errors', () => {
    const fixture = createFixture()
    try {
      const missing = captureError(() =>
        fixture.repo.applyCorrection({
          chapterId: 'missing',
          action: 'assert',
          assertion: { subjectId: fixture.heroId, predicate: 'has_ability' },
          reason: '补'
        })
      )
      expect(missing.code).toBe('NOT_FOUND')
      expect(missing.message).toBe('章节不存在')

      insertChapter(fixture.sqlite, {
        id: 'chapter-drafting',
        order: 3,
        title: '草稿',
        status: 'drafting',
        withCanonRevision: false
      })
      const nonCanon = captureError(() =>
        fixture.repo.applyCorrection({
          chapterId: 'chapter-drafting',
          action: 'assert',
          assertion: { subjectId: fixture.heroId, predicate: 'has_ability' },
          reason: '补'
        })
      )
      expect(nonCanon.code).toBe('INVALID_INPUT')
      expect(nonCanon.message).toBe('只有已定稿章节可以纠正事实')

      insertChapter(fixture.sqlite, {
        id: 'chapter-canon-no-rev',
        order: 4,
        title: '无版本定稿',
        status: 'canon',
        withCanonRevision: false
      })
      const noRevision = captureError(() =>
        fixture.repo.applyCorrection({
          chapterId: 'chapter-canon-no-rev',
          action: 'assert',
          assertion: { subjectId: fixture.heroId, predicate: 'has_ability' },
          reason: '补'
        })
      )
      expect(noRevision.code).toBe('INVALID_INPUT')
      expect(noRevision.message).toBe('只有已定稿章节可以纠正事实')

      const blankReason = captureError(() =>
        fixture.repo.applyCorrection({
          chapterId: fixture.chapterId,
          action: 'assert',
          assertion: { subjectId: fixture.heroId, predicate: 'has_ability' },
          reason: '   '
        })
      )
      expect(blankReason.code).toBe('INVALID_INPUT')
      expect(blankReason.message).toBe('修正理由不能为空')
    } finally {
      dispose(fixture)
    }
  })

  it('validates fact lookup and replace/assert shapes before writing', () => {
    const fixture = createFixture()
    try {
      insertFact(fixture.sqlite, {
        id: 'fact-old',
        subjectId: fixture.heroId,
        predicate: 'has_ability',
        value: '灵视',
        assertedInChapterId: fixture.chapterId,
        sourceRevisionId: fixture.revisionId
      })
      insertFact(fixture.sqlite, {
        id: 'fact-other',
        subjectId: fixture.heroId,
        predicate: 'has_ability',
        value: '别章',
        assertedInChapterId: fixture.otherChapterId
      })
      insertFact(fixture.sqlite, {
        id: 'fact-retconned',
        subjectId: fixture.heroId,
        predicate: 'has_ability',
        value: '旧',
        assertedInChapterId: fixture.chapterId,
        status: 'retconned'
      })

      const unknownFact = captureError(() =>
        fixture.repo.applyCorrection({
          chapterId: fixture.chapterId,
          action: 'suppress',
          factId: 'missing-fact',
          reason: '删除'
        })
      )
      expect(unknownFact.code).toBe('NOT_FOUND')
      expect(unknownFact.message).toBe('事实不存在')

      for (const factId of ['fact-other', 'fact-retconned']) {
        const error = captureError(() =>
          fixture.repo.applyCorrection({
            chapterId: fixture.chapterId,
            action: 'suppress',
            factId,
            reason: '删除'
          })
        )
        expect(error.code).toBe('NOT_FOUND')
        expect(error.message).toBe('事实不存在')
      }

      const emptyPatch = captureError(() =>
        fixture.repo.applyCorrection({
          chapterId: fixture.chapterId,
          action: 'replace',
          factId: 'fact-old',
          patch: {},
          reason: '替换'
        })
      )
      expect(emptyPatch.code).toBe('INVALID_INPUT')
      expect(emptyPatch.message).toBe('请提供要替换的内容')

      const forbiddenPatch = captureError(() =>
        fixture.repo.applyCorrection({
          chapterId: fixture.chapterId,
          action: 'replace',
          factId: 'fact-old',
          patch: { subjectId: fixture.shadowId, value: '预知' },
          reason: '替换'
        })
      )
      expect(forbiddenPatch.code).toBe('INVALID_INPUT')
      expect(forbiddenPatch.message).toBe('替换只能修改对象、值、真值或叙事模式')

      const unknownObject = captureError(() =>
        fixture.repo.applyCorrection({
          chapterId: fixture.chapterId,
          action: 'replace',
          factId: 'fact-old',
          patch: { objectId: 'missing-entity' },
          reason: '替换'
        })
      )
      expect(unknownObject.code).toBe('NOT_FOUND')
      expect(unknownObject.message).toBe('实体不存在')

      const missingAssertion = captureError(() =>
        fixture.repo.applyCorrection({
          chapterId: fixture.chapterId,
          action: 'assert',
          reason: '补充'
        })
      )
      expect(missingAssertion.code).toBe('INVALID_INPUT')

      const missingSubject = captureError(() =>
        fixture.repo.applyCorrection({
          chapterId: fixture.chapterId,
          action: 'assert',
          assertion: { predicate: 'has_ability', value: '预知' },
          reason: '补充'
        })
      )
      expect(missingSubject.code).toBe('INVALID_INPUT')
      expect(missingSubject.message).toBe('补充事实需要提供主体和谓词')

      const missingPredicate = captureError(() =>
        fixture.repo.applyCorrection({
          chapterId: fixture.chapterId,
          action: 'assert',
          assertion: { subjectId: fixture.heroId, value: '预知' },
          reason: '补充'
        })
      )
      expect(missingPredicate.code).toBe('INVALID_INPUT')

      const unknownAssertEntity = captureError(() =>
        fixture.repo.applyCorrection({
          chapterId: fixture.chapterId,
          action: 'assert',
          assertion: { subjectId: 'missing-entity', predicate: 'has_ability' },
          reason: '补充'
        })
      )
      expect(unknownAssertEntity.code).toBe('NOT_FOUND')
      expect(unknownAssertEntity.message).toBe('实体不存在')

      const unknownAssertObject = captureError(() =>
        fixture.repo.applyCorrection({
          chapterId: fixture.chapterId,
          action: 'assert',
          assertion: {
            subjectId: fixture.heroId,
            predicate: 'located_at',
            objectId: 'missing-entity'
          },
          reason: '补充'
        })
      )
      expect(unknownAssertObject.code).toBe('NOT_FOUND')
      expect(unknownAssertObject.message).toBe('实体不存在')

      // Failed validations wrote nothing and kept the original fact active.
      expect(readOverrides(fixture.sqlite)).toHaveLength(0)
      expect(readChangeSets(fixture.sqlite)).toHaveLength(0)
      expect(readFacts(fixture.sqlite).find((row) => row.id === 'fact-old')?.status).toBe(
        'active'
      )
      expect(getLedgerVersion(fixture.sqlite)).toBe(4)
      expect(
        queryRow<{ consistency_status: string }>(
          fixture.sqlite,
          'SELECT consistency_status FROM chapters WHERE id = ?',
          fixture.chapterId
        )?.consistency_status
      ).toBe('ok')
    } finally {
      dispose(fixture)
    }
  })
})

describe('FactOverrideRepository.applyCorrection ledger mutations and impacts', () => {
  it('suppresses a chapter fact by retconning it and recording own-chapter mismatch impacts', () => {
    const fixture = createFixture()
    try {
      insertFact(fixture.sqlite, {
        id: 'fact-ability',
        subjectId: fixture.heroId,
        predicate: 'has_ability',
        objectId: null,
        value: '灵视',
        validFromTick: 2,
        validToTick: 8,
        timePrecision: 'exact',
        revealedInChapterId: fixture.chapterId,
        revealedInOrder: 1,
        assertedInChapterId: fixture.chapterId,
        sourceRevisionId: fixture.revisionId,
        sourceQuote: '林昼拥有灵视。',
        confidence: 0.85,
        createdAt: BASE_TIME,
        updatedAt: BASE_TIME
      })
      insertReveal(fixture.sqlite, {
        id: 'reveal-old',
        factId: 'fact-ability',
        chapterId: fixture.chapterId,
        order: 1,
        truthStatus: 'true',
        narrativeMode: 'reality',
        sourceRevisionId: fixture.revisionId
      })

      fixture.repo.applyCorrection({
        chapterId: fixture.chapterId,
        action: 'suppress',
        factId: 'fact-ability',
        reason: '  正文并未写出该能力  '
      })

      const oldFact = queryRow<LedgerFactRow>(
        fixture.sqlite,
        'SELECT * FROM facts WHERE id = ?',
        'fact-ability'
      )!
      expect(oldFact.status).toBe('retconned')
      expect(oldFact.superseded_by_id).toBeNull()
      expect(oldFact.updated_at).not.toBe(BASE_TIME)
      expect(readFacts(fixture.sqlite)).toHaveLength(1)

      const overrides = readOverrides(fixture.sqlite)
      expect(overrides).toHaveLength(1)
      const override = overrides[0]!
      expect(override).toMatchObject({
        chapter_id: fixture.chapterId,
        revision_id: null,
        target_fact_id: 'fact-ability',
        action: 'suppress',
        payload_json: null,
        scope: 'chapter',
        reason: '正文并未写出该能力',
        status: 'active',
        created_by: 'user'
      })
      expect(override.match_key).toBe(
        factSemanticKey(factSnapshot({
          id: 'fact-ability',
          subjectId: fixture.heroId,
          predicate: 'has_ability',
          objectId: null,
          value: '灵视'
        }))
      )

      expect(readChangeSets(fixture.sqlite)).toEqual([
        {
          id: expect.any(String),
          scope: 'fact',
          target_id: 'fact-ability',
          base_revision_id: null,
          new_revision_id: null,
          status: 'ready',
          summary: '事实修正：抑制事实「林昼 拥有能力：灵视」',
          created_at: expect.any(String),
          applied_at: null
        }
      ])

      const items = readImpactItems(fixture.sqlite)
      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({
        target_type: 'chapter',
        target_id: fixture.chapterId,
        severity: 'high',
        reason: '正文与作者修正不一致：正文仍支持「林昼 拥有能力：灵视」，账本已按修正更新。',
        suggested_fix: OWN_SUGGESTED_FIX,
        auto_fixable: 1,
        status: 'pending'
      })
      expect(readEvidence(fixture.sqlite)).toEqual([
        {
          id: expect.any(String),
          impact_item_id: items[0]!.id,
          evidence_type: 'fact',
          evidence_id: 'fact-ability',
          quote: '林昼拥有灵视。'
        },
        {
          id: expect.any(String),
          impact_item_id: items[0]!.id,
          evidence_type: 'chapter',
          evidence_id: fixture.chapterId,
          quote: null
        }
      ])

      const chapter = queryRow<{
        status: string
        consistency_status: string
        stale_since: string | null
      }>(
        fixture.sqlite,
        'SELECT status, consistency_status, stale_since FROM chapters WHERE id = ?',
        fixture.chapterId
      )!
      expect(chapter.status).toBe('canon')
      expect(chapter.consistency_status).toBe('stale')
      expect(chapter.stale_since).not.toBeNull()

      expect(queryRows(fixture.sqlite, 'SELECT * FROM fact_reveals')).toHaveLength(1)
      expect(getLedgerVersion(fixture.sqlite)).toBe(5)

      const audits = readAuditRows(fixture.sqlite)
      expect(audits).toHaveLength(1)
      expect(audits[0]).toMatchObject({
        entity_type: 'fact',
        entity_id: 'fact-ability',
        action: 'update',
        actor: 'user',
        reason: '正文并未写出该能力'
      })
      expect(JSON.parse(audits[0]!.after_json!)).toEqual({
        overrideId: override.id,
        action: 'suppress',
        matchKey: override.match_key
      })
    } finally {
      dispose(fixture)
    }
  })

  it('replaces a chapter fact by superseding it and inserting a patched active fact with a correction reveal', () => {
    const fixture = createFixture()
    try {
      insertFact(fixture.sqlite, {
        id: 'fact-ability',
        subjectId: fixture.heroId,
        predicate: 'has_ability',
        objectId: null,
        value: '灵视',
        validFromTick: 3,
        validToTick: 8,
        timePrecision: 'approx',
        revealedInChapterId: fixture.chapterId,
        revealedInOrder: 1,
        assertedInChapterId: fixture.chapterId,
        sourceRevisionId: fixture.revisionId,
        sourceQuote: '林昼拥有灵视。',
        narrativeMode: 'reality',
        truthStatus: 'true',
        confidence: 0.7,
        createdAt: BASE_TIME,
        updatedAt: BASE_TIME
      })
      insertReveal(fixture.sqlite, {
        id: 'reveal-old',
        factId: 'fact-ability',
        chapterId: fixture.chapterId,
        order: 1,
        sourceRevisionId: fixture.revisionId
      })
      const patch: FactOverridePayload = {
        value: '预知',
        truthStatus: 'claim',
        narrativeMode: 'vision'
      }

      fixture.repo.applyCorrection({
        chapterId: fixture.chapterId,
        action: 'replace',
        factId: 'fact-ability',
        patch,
        reason: '改为预知'
      })

      const facts = readFacts(fixture.sqlite)
      expect(facts).toHaveLength(2)
      const oldFact = facts.find((row) => row.id === 'fact-ability')!
      const newFact = facts.find((row) => row.id !== 'fact-ability')!
      expect(oldFact.status).toBe('superseded')
      expect(oldFact.superseded_by_id).toBe(newFact.id)
      expect(oldFact.updated_at).not.toBe(BASE_TIME)

      expect(newFact).toMatchObject({
        subject_id: fixture.heroId,
        predicate: 'has_ability',
        object_id: null,
        value_json: JSON.stringify('预知'),
        valid_from_tick: 3,
        valid_to_tick: 8,
        time_precision: 'approx',
        revealed_in_chapter_id: fixture.chapterId,
        revealed_in_order: 1,
        asserted_in_chapter_id: fixture.chapterId,
        source_revision_id: fixture.revisionId,
        source_quote: '林昼拥有灵视。',
        narrative_mode: 'vision',
        truth_status: 'claim',
        confidence: 0.7,
        status: 'active',
        superseded_by_id: null
      })
      expect(newFact.created_at).not.toBe(BASE_TIME)

      const reveals = queryRows<{
        fact_id: string
        chapter_id: string
        order: number
        truth_status: string
        narrative_mode: string
        note: string | null
        source_revision_id: string | null
      }>(
        fixture.sqlite,
        `SELECT fact_id, chapter_id, "order", truth_status, narrative_mode, note,
                source_revision_id
           FROM fact_reveals ORDER BY rowid`
      )
      expect(reveals).toHaveLength(2)
      expect(reveals[1]).toMatchObject({
        fact_id: newFact.id,
        chapter_id: fixture.chapterId,
        order: 1,
        truth_status: 'claim',
        narrative_mode: 'vision',
        note: '作者修正',
        source_revision_id: fixture.revisionId
      })

      const overrides = readOverrides(fixture.sqlite)
      expect(overrides).toHaveLength(1)
      const override = overrides[0]!
      expect(override).toMatchObject({
        chapter_id: fixture.chapterId,
        target_fact_id: 'fact-ability',
        action: 'replace',
        scope: 'chapter',
        reason: '改为预知',
        status: 'active',
        created_by: 'user'
      })
      expect(JSON.parse(override.payload_json!)).toEqual(patch)
      expect(override.match_key).toBe(
        factSemanticKey({
          subjectId: fixture.heroId,
          predicate: 'has_ability',
          objectId: null,
          value: '灵视'
        })
      )

      expect(readChangeSets(fixture.sqlite)).toEqual([
        {
          id: expect.any(String),
          scope: 'fact',
          target_id: 'fact-ability',
          base_revision_id: null,
          new_revision_id: null,
          status: 'ready',
          summary: '事实修正：替换事实「林昼 拥有能力：灵视」',
          created_at: expect.any(String),
          applied_at: null
        }
      ])
      const items = readImpactItems(fixture.sqlite)
      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({
        target_type: 'chapter',
        target_id: fixture.chapterId,
        severity: 'high',
        reason: '正文与作者修正不一致：正文仍支持「林昼 拥有能力：灵视」，账本已按修正更新。',
        suggested_fix: OWN_SUGGESTED_FIX,
        auto_fixable: 1,
        status: 'pending'
      })
      expect(readEvidence(fixture.sqlite)).toMatchObject([
        { evidence_type: 'fact', evidence_id: 'fact-ability', quote: '林昼拥有灵视。' },
        { evidence_type: 'chapter', evidence_id: fixture.chapterId, quote: null }
      ])

      expect(
        queryRow<{ consistency_status: string }>(
          fixture.sqlite,
          'SELECT consistency_status FROM chapters WHERE id = ?',
          fixture.chapterId
        )?.consistency_status
      ).toBe('stale')
      expect(getLedgerVersion(fixture.sqlite)).toBe(5)
      const audits = readAuditRows(fixture.sqlite)
      expect(audits).toHaveLength(1)
      expect(audits[0]).toMatchObject({
        entity_type: 'fact',
        entity_id: 'fact-ability',
        action: 'update',
        actor: 'user',
        reason: '改为预知'
      })
      expect(JSON.parse(audits[0]!.after_json!)).toEqual({
        overrideId: override.id,
        action: 'replace',
        matchKey: override.match_key
      })
    } finally {
      dispose(fixture)
    }
  })

  it('replaces an objectId with an existing entity and clears value explicitly', () => {
    const fixture = createFixture()
    try {
      insertFact(fixture.sqlite, {
        id: 'fact-location',
        subjectId: fixture.heroId,
        predicate: 'located_at',
        objectId: null,
        value: '旧地点',
        assertedInChapterId: fixture.chapterId,
        revealedInChapterId: fixture.chapterId,
        revealedInOrder: 1,
        sourceRevisionId: fixture.revisionId,
        sourceQuote: '林昼在旧地点。',
        confidence: 0.9
      })

      fixture.repo.applyCorrection({
        chapterId: fixture.chapterId,
        action: 'replace',
        factId: 'fact-location',
        patch: { objectId: fixture.cityId, value: null },
        reason: '改为无光之城'
      })

      const newFact = queryRow<LedgerFactRow>(
        fixture.sqlite,
        "SELECT * FROM facts WHERE status = 'active' AND asserted_in_chapter_id = ?",
        fixture.chapterId
      )!
      expect(newFact.object_id).toBe(fixture.cityId)
      expect(newFact.value_json).toBeNull()
      const view = fixture.repo.getChapterFacts(fixture.chapterId)
      expect(view.facts).toMatchObject([
        {
          id: newFact.id,
          objectId: fixture.cityId,
          objectName: '无光之城',
          value: null
        }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('asserts a new fact with normalized defaults, reveal, applied change set, and no stale mark', () => {
    const fixture = createFixture()
    try {
      fixture.repo.applyCorrection({
        chapterId: fixture.chapterId,
        action: 'assert',
        assertion: {
          subjectId: fixture.heroId,
          predicate: 'located_at',
          objectId: fixture.cityId,
          truthStatus: 'belief',
          narrativeMode: 'vision'
        },
        reason: '补写位置'
      })

      const facts = readFacts(fixture.sqlite)
      expect(facts).toHaveLength(1)
      const newFact = facts[0]!
      expect(newFact).toMatchObject({
        subject_id: fixture.heroId,
        predicate: 'located_at',
        object_id: fixture.cityId,
        value_json: null,
        valid_from_tick: null,
        valid_to_tick: null,
        time_precision: 'unknown',
        revealed_in_chapter_id: fixture.chapterId,
        revealed_in_order: 1,
        asserted_in_chapter_id: fixture.chapterId,
        source_revision_id: fixture.revisionId,
        source_quote: '作者修正：补写位置',
        narrative_mode: 'vision',
        truth_status: 'belief',
        confidence: 1,
        status: 'active',
        superseded_by_id: null
      })

      const reveals = queryRows<{
        fact_id: string
        chapter_id: string
        order: number
        truth_status: string
        narrative_mode: string
        note: string | null
        source_revision_id: string | null
      }>(
        fixture.sqlite,
        `SELECT fact_id, chapter_id, "order", truth_status, narrative_mode, note,
                source_revision_id
           FROM fact_reveals ORDER BY rowid`
      )
      expect(reveals).toEqual([
        {
          fact_id: newFact.id,
          chapter_id: fixture.chapterId,
          order: 1,
          truth_status: 'belief',
          narrative_mode: 'vision',
          note: '作者修正',
          source_revision_id: fixture.revisionId
        }
      ])

      const normalizedPayload: FactOverridePayload = {
        subjectId: fixture.heroId,
        predicate: 'located_at',
        objectId: fixture.cityId,
        value: null,
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        truthStatus: 'belief',
        narrativeMode: 'vision'
      }
      const overrides = readOverrides(fixture.sqlite)
      expect(overrides).toHaveLength(1)
      const override = overrides[0]!
      expect(override).toMatchObject({
        chapter_id: fixture.chapterId,
        target_fact_id: null,
        match_key: factSemanticKey({
          subjectId: fixture.heroId,
          predicate: 'located_at',
          objectId: fixture.cityId,
          value: null
        }),
        action: 'assert',
        scope: 'chapter',
        reason: '补写位置',
        status: 'active',
        created_by: 'user'
      })
      expect(JSON.parse(override.payload_json!)).toEqual(normalizedPayload)

      expect(readChangeSets(fixture.sqlite)).toEqual([
        {
          id: expect.any(String),
          scope: 'fact',
          target_id: newFact.id,
          base_revision_id: null,
          new_revision_id: null,
          status: 'applied',
          summary: '事实修正：补充事实「林昼 位于：无光之城」',
          created_at: expect.any(String),
          applied_at: expect.any(String)
        }
      ])
      expect(readImpactItems(fixture.sqlite)).toHaveLength(0)
      expect(readEvidence(fixture.sqlite)).toHaveLength(0)
      const chapter = queryRow<{
        consistency_status: string
        stale_since: string | null
      }>(
        fixture.sqlite,
        'SELECT consistency_status, stale_since FROM chapters WHERE id = ?',
        fixture.chapterId
      )!
      expect(chapter).toEqual({ consistency_status: 'ok', stale_since: null })
      expect(getLedgerVersion(fixture.sqlite)).toBe(5)

      const audits = readAuditRows(fixture.sqlite)
      expect(audits).toHaveLength(1)
      expect(audits[0]).toMatchObject({
        entity_type: 'fact',
        entity_id: newFact.id,
        action: 'update',
        actor: 'user',
        reason: '补写位置'
      })
      expect(JSON.parse(audits[0]!.after_json!)).toEqual({
        overrideId: override.id,
        action: 'assert',
        matchKey: override.match_key
      })
    } finally {
      dispose(fixture)
    }
  })

  it('fills assert defaults from a minimal assertion payload', () => {
    const fixture = createFixture()
    try {
      fixture.repo.applyCorrection({
        chapterId: fixture.chapterId,
        action: 'assert',
        assertion: {
          subjectId: fixture.heroId,
          predicate: 'has_ability',
          value: '预知'
        },
        reason: '补能力'
      })

      const override = readOverrides(fixture.sqlite)[0]!
      expect(JSON.parse(override.payload_json!)).toEqual({
        subjectId: fixture.heroId,
        predicate: 'has_ability',
        objectId: null,
        value: '预知',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        truthStatus: 'true',
        narrativeMode: 'reality'
      })
      const fact = readFacts(fixture.sqlite)[0]!
      expect(fact).toMatchObject({
        truth_status: 'true',
        narrative_mode: 'reality',
        time_precision: 'unknown',
        value_json: JSON.stringify('预知'),
        confidence: 1
      })
    } finally {
      dispose(fixture)
    }
  })

  it('marks the corrected chapter and downstream dependents stale, reports both impacts, and rebuilds rule dependencies', () => {
    const fixture = createFixture()
    try {
      insertFact(fixture.sqlite, {
        id: 'fact-ability',
        subjectId: fixture.heroId,
        predicate: 'has_ability',
        objectId: null,
        value: '灵视',
        revealedInChapterId: fixture.chapterId,
        revealedInOrder: 1,
        assertedInChapterId: fixture.chapterId,
        sourceRevisionId: fixture.revisionId,
        sourceQuote: '林昼拥有灵视。'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-use',
        subjectId: fixture.heroId,
        predicate: 'uses_ability',
        objectId: null,
        value: '灵视',
        revealedInChapterId: fixture.otherChapterId,
        revealedInOrder: 2,
        assertedInChapterId: fixture.otherChapterId,
        sourceRevisionId: fixture.otherRevisionId,
        sourceQuote: '林昼使用灵视。'
      })
      expect(fixture.impact.rebuildRuleDependencies()).toBe(1)

      fixture.repo.applyCorrection({
        chapterId: fixture.chapterId,
        action: 'suppress',
        factId: 'fact-ability',
        reason: '删除能力'
      })

      const chapters = queryRows<{
        id: string
        consistency_status: string
        stale_since: string | null
      }>(fixture.sqlite, 'SELECT id, consistency_status, stale_since FROM chapters ORDER BY id')
      expect(chapters).toEqual([
        {
          id: fixture.chapterId,
          consistency_status: 'stale',
          stale_since: expect.any(String)
        },
        {
          id: fixture.otherChapterId,
          consistency_status: 'stale',
          stale_since: expect.any(String)
        }
      ])

      const items = readImpactItems(fixture.sqlite)
      expect(items).toHaveLength(2)
      const byTarget = new Map(items.map((item) => [item.target_id, item]))
      expect(byTarget.get(fixture.chapterId)).toMatchObject({
        severity: 'high',
        reason: '正文与作者修正不一致：正文仍支持「林昼 拥有能力：灵视」，账本已按修正更新。',
        suggested_fix: OWN_SUGGESTED_FIX
      })
      const downstream = byTarget.get(fixture.otherChapterId)!
      expect(downstream).toMatchObject({
        severity: 'blocker',
        status: 'pending',
        auto_fixable: 1
      })
      expect(downstream.reason).toContain('第1章《雨夜》的修订使事实「林昼 拥有能力：灵视」不再成立')
      expect(downstream.reason).toContain('第2章《无光之城》仍依赖它（林昼 使用能力：灵视）')

      const evidenceByItem = new Map<string, ImpactEvidenceRow[]>()
      for (const evidence of readEvidence(fixture.sqlite)) {
        const list = evidenceByItem.get(evidence.impact_item_id) ?? []
        list.push(evidence)
        evidenceByItem.set(evidence.impact_item_id, list)
      }
      expect(evidenceByItem.get(downstream.id)?.map((row) => row.evidence_id)).toEqual([
        'fact-ability',
        'fact-use',
        fixture.otherChapterId
      ])

      const changeSet = readChangeSets(fixture.sqlite)[0]!
      expect(changeSet).toMatchObject({
        scope: 'fact',
        target_id: 'fact-ability',
        status: 'ready'
      })
      expect(readChangeSets(fixture.sqlite)).toHaveLength(1)

      // Rebuilding after the correction drops the rule edge to the retconned fact.
      expect(
        queryRows(fixture.sqlite, 'SELECT * FROM fact_dependencies')
      ).toHaveLength(0)
      expect(
        queryRows(fixture.sqlite, 'SELECT * FROM fact_reveals')
      ).toHaveLength(0)
      expect(getLedgerVersion(fixture.sqlite)).toBe(5)
    } finally {
      dispose(fixture)
    }
  })

  it('rolls back every write when the project row is missing during the transaction', () => {
    const fixture = createFixture()
    try {
      insertFact(fixture.sqlite, {
        id: 'fact-ability',
        subjectId: fixture.heroId,
        predicate: 'has_ability',
        value: '灵视',
        assertedInChapterId: fixture.chapterId,
        sourceRevisionId: fixture.revisionId
      })
      run(fixture.sqlite, 'DELETE FROM project')

      const error = captureError(() =>
        fixture.repo.applyCorrection({
          chapterId: fixture.chapterId,
          action: 'suppress',
          factId: 'fact-ability',
          reason: '删除'
        })
      )
      expect(error.code).toBe('INTERNAL')

      expect(readOverrides(fixture.sqlite)).toHaveLength(0)
      expect(readChangeSets(fixture.sqlite)).toHaveLength(0)
      expect(readImpactItems(fixture.sqlite)).toHaveLength(0)
      expect(readAuditRows(fixture.sqlite)).toHaveLength(0)
      expect(queryRows(fixture.sqlite, 'SELECT * FROM fact_reveals')).toHaveLength(0)
      expect(
        queryRow<{ status: string }>(
          fixture.sqlite,
          'SELECT status FROM facts WHERE id = ?',
          'fact-ability'
        )?.status
      ).toBe('active')
      expect(
        queryRow<{ consistency_status: string }>(
          fixture.sqlite,
          'SELECT consistency_status FROM chapters WHERE id = ?',
          fixture.chapterId
        )?.consistency_status
      ).toBe('ok')
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterFactsService', () => {
  it('returns the facts view and reflects immediate corrections after apply', () => {
    const fixture = createFixture()
    try {
      insertFact(fixture.sqlite, {
        id: 'fact-ability',
        subjectId: fixture.heroId,
        predicate: 'has_ability',
        value: '灵视',
        assertedInChapterId: fixture.chapterId,
        revealedInChapterId: fixture.chapterId,
        revealedInOrder: 1,
        sourceRevisionId: fixture.revisionId,
        sourceQuote: '林昼拥有灵视。'
      })
      const service = new ChapterFactsService({
        chapters: new ChapterRepository(fixture.sqlite),
        overrides: fixture.repo
      })

      const before = service.getFacts(fixture.chapterId)
      expect(before.editable).toBe(true)
      expect(before.facts.map((fact) => fact.id)).toEqual(['fact-ability'])

      const after = service.correct({
        chapterId: fixture.chapterId,
        action: 'suppress',
        factId: 'fact-ability',
        reason: '正文没写'
      })
      expect(after.facts).toEqual([])
      expect(after.overrides).toHaveLength(1)
      expect(after.overrides[0]).toMatchObject({
        action: 'suppress',
        targetFactId: 'fact-ability',
        reason: '正文没写'
      })
      expect(after.editable).toBe(true)
    } finally {
      dispose(fixture)
    }
  })
})
