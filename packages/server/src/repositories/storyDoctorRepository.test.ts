import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  type FactOverrideAction,
  type FactPredicate,
  type NarrativeMode,
  type TruthStatus
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import {
  StoryDoctorRepository,
  type StoryDoctorCreateRunInput,
  type StoryDoctorProposalInput
} from './storyDoctorRepository'

const HERO_ID = 'entity-hero'
const CITY_ID = 'entity-city'
const KEY_ID = 'entity-key'
const SHADOW_ID = 'entity-shadow'
const VOLUME_ID = 'volume-1'
const CHAPTER_1 = 'chapter-1'
const CHAPTER_2 = 'chapter-2'
const CHAPTER_3 = 'chapter-3'
const CHAPTER_4 = 'chapter-4'
const REV_1 = 'rev-chapter-1'
const REV_2 = 'rev-chapter-2'
const BASE_TIME = '2026-01-01T00:00:00.000Z'
const UNDO_RESOLUTION_REASON = '故事医生修正已撤销'

interface Fixture {
  dir: string
  sqlite: SqliteDatabase
  repo: StoryDoctorRepository
}

interface RunRow {
  id: string
  message: string
  interpretation: string
  status: string
  model: string | null
  prompt_version_id: string | null
  input_tokens: number
  output_tokens: number
  created_at: string
  resolved_at: string | null
}

interface ProposalRow {
  id: string
  run_id: string
  chapter_id: string
  action: string
  fact_id: string | null
  payload_json: string
  reason: string
  explanation: string
  confidence: number
  status: string
  override_id: string | null
  change_set_id: string | null
  created_at: string
  resolved_at: string | null
}

interface PersistedFactRow {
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

interface PersistedOverrideRow {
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

interface PersistedChangeSetRow {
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

interface PersistedImpactItemRow {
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
}

interface PersistedAuditRow {
  id: string
  entity_type: string
  entity_id: string | null
  action: string
  before_json: string | null
  after_json: string | null
  actor: string
  model: string | null
  prompt_version_id: string | null
  reason: string | null
  created_at: string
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

function createFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-story-doctor-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)
  insertProject(sqlite, 4)
  insertEntity(sqlite, {
    id: HERO_ID,
    type: 'character',
    name: '林昼',
    aliases: ['昼哥', '猎人']
  })
  insertEntity(sqlite, { id: CITY_ID, type: 'location', name: '无光之城' })
  insertEntity(sqlite, { id: KEY_ID, type: 'item', name: '青铜钥匙' })
  insertEntity(sqlite, {
    id: SHADOW_ID,
    type: 'character',
    name: '影',
    aliases: ['暗影']
  })
  insertVolume(sqlite, { id: VOLUME_ID, order: 1, title: '第一卷' })
  // Deliberately insert chapter 2 before chapter 1 to prove order ASC sorting.
  insertChapter(sqlite, {
    id: CHAPTER_2,
    order: 2,
    title: '无光之城',
    status: 'canon',
    withCanonRevision: true,
    volumeId: VOLUME_ID
  })
  insertChapter(sqlite, {
    id: CHAPTER_1,
    order: 1,
    title: '雨夜',
    status: 'canon',
    withCanonRevision: true,
    volumeId: VOLUME_ID
  })
  insertChapter(sqlite, {
    id: CHAPTER_4,
    order: 4,
    title: '空摘要章',
    status: 'canon',
    withCanonRevision: true,
    volumeId: VOLUME_ID
  })
  insertChapter(sqlite, {
    id: CHAPTER_3,
    order: 3,
    title: '草稿章',
    status: 'drafting',
    withCanonRevision: false,
    volumeId: VOLUME_ID
  })
  insertSummary(sqlite, {
    id: 'summary-ch1-draft',
    scope: 'chapter',
    targetId: CHAPTER_1,
    level: 1,
    content: '草稿摘要',
    status: 'draft'
  })
  insertSummary(sqlite, {
    id: 'summary-ch1-active',
    scope: 'chapter',
    targetId: CHAPTER_1,
    level: 1,
    content: '林昼在雨夜觉醒灵视。',
    status: 'active'
  })
  insertSummary(sqlite, {
    id: 'summary-ch1-level2',
    scope: 'chapter',
    targetId: CHAPTER_1,
    level: 2,
    content: '林昼的二级摘要。',
    status: 'active'
  })
  insertSummary(sqlite, {
    id: 'summary-ch1-volume-scope',
    scope: 'volume',
    targetId: CHAPTER_1,
    level: 1,
    content: '错误范围摘要',
    status: 'active'
  })
  insertSummary(sqlite, {
    id: 'summary-ch2-active',
    scope: 'chapter',
    targetId: CHAPTER_2,
    level: 1,
    content: '林昼来到无光之城。',
    status: 'active'
  })
  insertSummary(sqlite, {
    id: 'summary-ch3-active',
    scope: 'chapter',
    targetId: CHAPTER_3,
    level: 1,
    content: '草稿章摘要。',
    status: 'active'
  })
  return { dir, sqlite, repo: new StoryDoctorRepository(sqlite) }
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

function expectIsoTimestamp(value: string | null): string {
  expect(value).toEqual(expect.any(String))
  if (value === null) {
    throw new Error('Expected an ISO timestamp')
  }
  expect(new Date(value).toISOString()).toBe(value)
  return value
}

function insertProject(sqlite: SqliteDatabase, ledgerVersion: number): void {
  run(
    sqlite,
    `INSERT INTO project (id, title, ledger_version, created_at, updated_at)
     VALUES ('project-1', '测试项目', ?, ?, ?)`,
    ledgerVersion,
    BASE_TIME,
    BASE_TIME
  )
}

function insertEntity(
  sqlite: SqliteDatabase,
  seed: {
    id: string
    type: string
    name: string
    aliases?: string[]
    aliasesJson?: string
  }
): void {
  const aliasesJson = seed.aliasesJson ?? JSON.stringify(seed.aliases ?? [])
  run(
    sqlite,
    `INSERT INTO entities (id, type, name, aliases_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?)`,
    seed.id,
    seed.type,
    seed.name,
    aliasesJson,
    BASE_TIME,
    BASE_TIME
  )
}

function insertVolume(
  sqlite: SqliteDatabase,
  seed: { id: string; order: number; title: string }
): void {
  run(
    sqlite,
    `INSERT INTO plan_items
       (id, level, "order", title, status, source, created_at, updated_at)
     VALUES (?, 'volume', ?, ?, 'approved', 'user', ?, ?)`,
    seed.id,
    seed.order,
    seed.title,
    BASE_TIME,
    BASE_TIME
  )
  run(
    sqlite,
    `INSERT INTO volumes (id, title, "order", summary, status, created_at, updated_at)
     VALUES (?, ?, ?, '第一卷摘要', 'drafting', ?, ?)`,
    seed.id,
    seed.title,
    seed.order,
    BASE_TIME,
    BASE_TIME
  )
}

function insertChapter(
  sqlite: SqliteDatabase,
  seed: {
    id: string
    order: number
    title: string
    status: 'planned' | 'drafting' | 'reviewing' | 'canon'
    withCanonRevision: boolean
    volumeId: string | null
  }
): { revisionId: string | null } {
  run(
    sqlite,
    `INSERT INTO plan_items
       (id, level, "order", title, status, source, volume_id, created_at, updated_at)
     VALUES (?, 'chapter', ?, ?, 'approved', 'user', ?, ?, ?)`,
    seed.id,
    seed.order,
    seed.title,
    seed.volumeId,
    BASE_TIME,
    BASE_TIME
  )
  run(
    sqlite,
    `INSERT INTO chapters
       (id, volume_id, "order", title, status, consistency_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'ok', ?, ?)`,
    seed.id,
    seed.volumeId,
    seed.order,
    seed.title,
    seed.status,
    BASE_TIME,
    BASE_TIME
  )
  if (!seed.withCanonRevision) {
    return { revisionId: null }
  }
  const revisionId = `rev-${seed.id}`
  run(
    sqlite,
    `INSERT INTO chapter_revisions
       (id, chapter_id, revision_no, content_text, source, status, word_count,
        created_at, approved_at)
     VALUES (?, ?, 1, ?, 'human', 'canon', ?, ?, ?)`,
    revisionId,
    seed.id,
    `第${seed.order}章《${seed.title}》正文。`,
    seed.title.length + 4,
    BASE_TIME,
    BASE_TIME
  )
  run(
    sqlite,
    'UPDATE chapters SET canon_revision_id = ? WHERE id = ?',
    revisionId,
    seed.id
  )
  return { revisionId }
}

function insertSummary(
  sqlite: SqliteDatabase,
  seed: {
    id: string
    scope: 'chapter' | 'volume' | 'arc' | 'book'
    targetId: string
    level: number
    content: string
    status: 'draft' | 'active' | 'superseded'
  }
): void {
  run(
    sqlite,
    `INSERT INTO summaries
       (id, scope, target_id, level, content, version, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    seed.id,
    seed.scope,
    seed.targetId,
    seed.level,
    seed.content,
    seed.status,
    BASE_TIME,
    BASE_TIME
  )
}

function insertFact(sqlite: SqliteDatabase, seed: FactSeed): void {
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
    seed.createdAt ?? BASE_TIME,
    seed.updatedAt ?? BASE_TIME
  )
}

function insertFactWithMissingReferences(sqlite: SqliteDatabase, seed: FactSeed): void {
  sqlite.pragma('foreign_keys = OFF')
  try {
    insertFact(sqlite, seed)
  } finally {
    sqlite.pragma('foreign_keys = ON')
  }
}

function seedLedgerFacts(fixture: Fixture): void {
  insertFact(fixture.sqlite, {
    id: 'fact-ability',
    subjectId: HERO_ID,
    predicate: 'has_ability',
    objectId: null,
    value: '灵视',
    revealedInChapterId: CHAPTER_1,
    revealedInOrder: 1,
    assertedInChapterId: CHAPTER_1,
    sourceRevisionId: REV_1,
    sourceQuote: '林昼拥有灵视。'
  })
  insertFact(fixture.sqlite, {
    id: 'fact-located',
    subjectId: HERO_ID,
    predicate: 'located_at',
    objectId: CITY_ID,
    value: null,
    revealedInChapterId: CHAPTER_2,
    revealedInOrder: 2,
    assertedInChapterId: CHAPTER_2,
    sourceRevisionId: REV_2,
    sourceQuote: '林昼在无光之城。'
  })
  insertFact(fixture.sqlite, {
    id: 'fact-status',
    subjectId: HERO_ID,
    predicate: 'status',
    objectId: null,
    value: '受伤',
    revealedInChapterId: CHAPTER_2,
    revealedInOrder: 2,
    assertedInChapterId: CHAPTER_2,
    sourceRevisionId: REV_2,
    sourceQuote: '林昼受了伤。'
  })
}

function makeProposal(
  overrides: Partial<StoryDoctorProposalInput> & { action: FactOverrideAction }
): StoryDoctorProposalInput {
  return {
    chapterId: CHAPTER_1,
    factId: null,
    patch: null,
    assertion: null,
    reason: '修正理由',
    explanation: '修正说明',
    confidence: 0.9,
    ...overrides
  }
}

function makeRunInput(
  proposals: StoryDoctorProposalInput[],
  overrides: Partial<StoryDoctorCreateRunInput> = {}
): StoryDoctorCreateRunInput {
  return {
    message: '作者描述',
    interpretation: '故事医生解读',
    model: 'test-model',
    promptVersionId: 'story.doctor.v1',
    inputTokens: 100,
    outputTokens: 50,
    proposals,
    ...overrides
  }
}

function readRun(sqlite: SqliteDatabase, runId: string): RunRow | undefined {
  return queryRow<RunRow>(sqlite, 'SELECT * FROM story_doctor_runs WHERE id = ?', runId)
}

function readProposals(sqlite: SqliteDatabase, runId: string): ProposalRow[] {
  return queryRows<ProposalRow>(
    sqlite,
    'SELECT * FROM fact_corrections WHERE run_id = ? ORDER BY rowid',
    runId
  )
}

function readFacts(sqlite: SqliteDatabase): PersistedFactRow[] {
  return queryRows<PersistedFactRow>(sqlite, 'SELECT * FROM facts ORDER BY rowid')
}

function findFactById(facts: PersistedFactRow[], factId: string): PersistedFactRow {
  const row = facts.find((fact) => fact.id === factId)
  if (row === undefined) {
    throw new Error(`Missing fact ${factId}`)
  }
  return row
}

function readOverrides(sqlite: SqliteDatabase): PersistedOverrideRow[] {
  return queryRows<PersistedOverrideRow>(
    sqlite,
    'SELECT * FROM fact_overrides ORDER BY rowid'
  )
}

function readChangeSets(sqlite: SqliteDatabase): PersistedChangeSetRow[] {
  return queryRows<PersistedChangeSetRow>(sqlite, 'SELECT * FROM change_sets ORDER BY rowid')
}

function readChangeSet(sqlite: SqliteDatabase, changeSetId: string): PersistedChangeSetRow | undefined {
  return queryRow<PersistedChangeSetRow>(
    sqlite,
    'SELECT * FROM change_sets WHERE id = ?',
    changeSetId
  )
}

function readImpactItems(sqlite: SqliteDatabase): PersistedImpactItemRow[] {
  return queryRows<PersistedImpactItemRow>(
    sqlite,
    'SELECT * FROM impact_items ORDER BY rowid'
  )
}

function readEvidenceIds(sqlite: SqliteDatabase): string[] {
  return queryRows<{ id: string }>(sqlite, 'SELECT id FROM impact_evidence ORDER BY rowid').map(
    (row) => row.id
  )
}

function readAudits(sqlite: SqliteDatabase): PersistedAuditRow[] {
  return queryRows<PersistedAuditRow>(sqlite, 'SELECT * FROM audit_log ORDER BY rowid')
}

function getLedgerVersion(sqlite: SqliteDatabase): number {
  return (
    queryRow<{ ledger_version: number }>(sqlite, 'SELECT ledger_version FROM project')
      ?.ledger_version ?? -1
  )
}

function ledgerSnapshot(sqlite: SqliteDatabase) {
  return {
    project: queryRows<Record<string, unknown>>(sqlite, 'SELECT * FROM project ORDER BY rowid'),
    facts: queryRows<Record<string, unknown>>(sqlite, 'SELECT * FROM facts ORDER BY rowid'),
    factReveals: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM fact_reveals ORDER BY rowid'
    ),
    factOverrides: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM fact_overrides ORDER BY rowid'
    ),
    changeSets: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM change_sets ORDER BY rowid'
    ),
    impactItems: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM impact_items ORDER BY rowid'
    ),
    impactEvidence: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM impact_evidence ORDER BY rowid'
    ),
    factDependencies: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM fact_dependencies ORDER BY rowid'
    ),
    auditLog: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM audit_log ORDER BY rowid'
    ),
    chapters: queryRows<Record<string, unknown>>(sqlite, 'SELECT * FROM chapters ORDER BY rowid'),
    chapterRevisions: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM chapter_revisions ORDER BY rowid'
    ),
    summaries: queryRows<Record<string, unknown>>(sqlite, 'SELECT * FROM summaries ORDER BY rowid')
  }
}

function snapshotAll(sqlite: SqliteDatabase) {
  return {
    ...ledgerSnapshot(sqlite),
    storyDoctorRuns: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM story_doctor_runs ORDER BY rowid'
    ),
    factCorrections: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM fact_corrections ORDER BY rowid'
    )
  }
}

function chapterContentSnapshot(sqlite: SqliteDatabase) {
  return {
    chapters: queryRows<Record<string, unknown>>(
      sqlite,
      `SELECT id, "order", title, status, canon_revision_id, word_count, summary_id
         FROM chapters ORDER BY rowid`
    ),
    chapterRevisions: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM chapter_revisions ORDER BY rowid'
    ),
    summaries: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM summaries ORDER BY rowid'
    )
  }
}

describe('StoryDoctorRepository.loadSnapshot', () => {
  it('loads entities in rowid order with parsed aliases and safe fallbacks', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, {
        id: 'entity-broken',
        type: 'concept',
        name: '破损别名',
        aliasesJson: 'not-json'
      })
      insertEntity(fixture.sqlite, {
        id: 'entity-non-array',
        type: 'other',
        name: '非数组别名',
        aliasesJson: '{"alias":"x"}'
      })
      const snapshot = fixture.repo.loadSnapshot()
      expect(snapshot.entities).toEqual([
        { id: HERO_ID, type: 'character', name: '林昼', aliases: ['昼哥', '猎人'] },
        { id: CITY_ID, type: 'location', name: '无光之城', aliases: [] },
        { id: KEY_ID, type: 'item', name: '青铜钥匙', aliases: [] },
        { id: SHADOW_ID, type: 'character', name: '影', aliases: ['暗影'] },
        { id: 'entity-broken', type: 'concept', name: '破损别名', aliases: [] },
        { id: 'entity-non-array', type: 'other', name: '非数组别名', aliases: [] }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('loads canon chapters in order with only active level-1 chapter summaries', () => {
    const fixture = createFixture()
    try {
      const snapshot = fixture.repo.loadSnapshot()
      expect(snapshot.chapters).toEqual([
        { id: CHAPTER_1, order: 1, title: '雨夜', summary: '林昼在雨夜觉醒灵视。' },
        { id: CHAPTER_2, order: 2, title: '无光之城', summary: '林昼来到无光之城。' },
        { id: CHAPTER_4, order: 4, title: '空摘要章', summary: null }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('loads active facts asserted in canon chapters ordered by reveal order (nulls last)', () => {
    const fixture = createFixture()
    try {
      const sqlite = fixture.sqlite
      insertFact(sqlite, {
        id: 'fact-superseded',
        subjectId: HERO_ID,
        predicate: 'has_ability',
        value: '旧能力',
        revealedInOrder: 0,
        assertedInChapterId: CHAPTER_1,
        status: 'superseded'
      })
      insertFact(sqlite, {
        id: 'fact-retconned',
        subjectId: HERO_ID,
        predicate: 'has_ability',
        value: '删除能力',
        revealedInOrder: 0,
        assertedInChapterId: CHAPTER_1,
        status: 'retconned'
      })
      insertFact(sqlite, {
        id: 'fact-unrevealed',
        subjectId: KEY_ID,
        predicate: 'owns',
        value: '钥匙',
        revealedInChapterId: null,
        revealedInOrder: null,
        assertedInChapterId: CHAPTER_1,
        sourceQuote: null
      })
      insertFact(sqlite, {
        id: 'fact-world',
        subjectId: null,
        predicate: 'status',
        objectId: null,
        value: '混沌',
        revealedInChapterId: CHAPTER_1,
        revealedInOrder: 1,
        assertedInChapterId: CHAPTER_1,
        truthStatus: 'unknown',
        narrativeMode: 'vision',
        sourceQuote: '世界陷入混沌。'
      })
      insertFact(sqlite, {
        id: 'fact-ability',
        subjectId: HERO_ID,
        predicate: 'has_ability',
        objectId: null,
        value: '灵视',
        revealedInChapterId: CHAPTER_1,
        revealedInOrder: 1,
        assertedInChapterId: CHAPTER_1,
        sourceRevisionId: REV_1,
        sourceQuote: '林昼拥有灵视。'
      })
      insertFact(sqlite, {
        id: 'fact-located',
        subjectId: HERO_ID,
        predicate: 'located_at',
        objectId: CITY_ID,
        value: null,
        validFromTick: 10,
        validToTick: 20,
        revealedInChapterId: CHAPTER_2,
        revealedInOrder: 2,
        assertedInChapterId: CHAPTER_2,
        sourceRevisionId: REV_2,
        sourceQuote: '林昼在无光之城。'
      })
      insertFact(sqlite, {
        id: 'fact-raw',
        subjectId: KEY_ID,
        predicate: 'condition',
        value: null,
        rawValueJson: 'raw-text',
        revealedInChapterId: CHAPTER_1,
        revealedInOrder: 3,
        assertedInChapterId: CHAPTER_1,
        truthStatus: 'claim',
        narrativeMode: 'vision',
        sourceQuote: '钥匙低语。'
      })
      insertFact(sqlite, {
        id: 'fact-object',
        subjectId: SHADOW_ID,
        predicate: 'relation',
        objectId: HERO_ID,
        value: null,
        rawValueJson: '{"note":"raw"}',
        revealedInOrder: 4,
        assertedInChapterId: CHAPTER_2,
        sourceQuote: '影与林昼相连。'
      })
      insertFactWithMissingReferences(sqlite, {
        id: 'fact-missing',
        subjectId: 'missing-entity',
        predicate: 'relation',
        objectId: 'missing-object',
        value: null,
        rawValueJson: null,
        revealedInOrder: 5,
        assertedInChapterId: 'missing-chapter',
        sourceQuote: null
      })

      const snapshot = fixture.repo.loadSnapshot()
      expect(snapshot.facts).toEqual([
        {
          id: 'fact-world',
          subjectId: null,
          subjectName: null,
          predicate: 'status',
          objectId: null,
          objectName: null,
          value: '混沌',
          truthStatus: 'unknown',
          narrativeMode: 'vision',
          validFromTick: null,
          validToTick: null,
          revealedInOrder: 1,
          assertedInChapterId: CHAPTER_1,
          assertedChapterOrder: 1,
          assertedChapterTitle: '雨夜',
          sourceQuote: '世界陷入混沌。'
        },
        {
          id: 'fact-ability',
          subjectId: HERO_ID,
          subjectName: '林昼',
          predicate: 'has_ability',
          objectId: null,
          objectName: null,
          value: '灵视',
          truthStatus: 'true',
          narrativeMode: 'reality',
          validFromTick: null,
          validToTick: null,
          revealedInOrder: 1,
          assertedInChapterId: CHAPTER_1,
          assertedChapterOrder: 1,
          assertedChapterTitle: '雨夜',
          sourceQuote: '林昼拥有灵视。'
        },
        {
          id: 'fact-located',
          subjectId: HERO_ID,
          subjectName: '林昼',
          predicate: 'located_at',
          objectId: CITY_ID,
          objectName: '无光之城',
          value: null,
          truthStatus: 'true',
          narrativeMode: 'reality',
          validFromTick: 10,
          validToTick: 20,
          revealedInOrder: 2,
          assertedInChapterId: CHAPTER_2,
          assertedChapterOrder: 2,
          assertedChapterTitle: '无光之城',
          sourceQuote: '林昼在无光之城。'
        },
        {
          id: 'fact-raw',
          subjectId: KEY_ID,
          subjectName: '青铜钥匙',
          predicate: 'condition',
          objectId: null,
          objectName: null,
          value: 'raw-text',
          truthStatus: 'claim',
          narrativeMode: 'vision',
          validFromTick: null,
          validToTick: null,
          revealedInOrder: 3,
          assertedInChapterId: CHAPTER_1,
          assertedChapterOrder: 1,
          assertedChapterTitle: '雨夜',
          sourceQuote: '钥匙低语。'
        },
        {
          id: 'fact-object',
          subjectId: SHADOW_ID,
          subjectName: '影',
          predicate: 'relation',
          objectId: HERO_ID,
          objectName: '林昼',
          value: '{"note":"raw"}',
          truthStatus: 'true',
          narrativeMode: 'reality',
          validFromTick: null,
          validToTick: null,
          revealedInOrder: 4,
          assertedInChapterId: CHAPTER_2,
          assertedChapterOrder: 2,
          assertedChapterTitle: '无光之城',
          sourceQuote: '影与林昼相连。'
        },
        {
          id: 'fact-unrevealed',
          subjectId: KEY_ID,
          subjectName: '青铜钥匙',
          predicate: 'owns',
          objectId: null,
          objectName: null,
          value: '钥匙',
          truthStatus: 'true',
          narrativeMode: 'reality',
          validFromTick: null,
          validToTick: null,
          revealedInOrder: null,
          assertedInChapterId: CHAPTER_1,
          assertedChapterOrder: 1,
          assertedChapterTitle: '雨夜',
          sourceQuote: null
        }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('excludes active facts asserted in drafting chapters or with no asserted chapter', () => {
    const fixture = createFixture()
    try {
      const sqlite = fixture.sqlite
      insertFact(sqlite, {
        id: 'fact-canon',
        subjectId: HERO_ID,
        predicate: 'has_ability',
        value: '灵视',
        revealedInOrder: 1,
        assertedInChapterId: CHAPTER_1
      })
      insertFact(sqlite, {
        id: 'fact-drafting',
        subjectId: HERO_ID,
        predicate: 'has_ability',
        value: '草稿能力',
        revealedInOrder: 2,
        assertedInChapterId: CHAPTER_3
      })
      insertFact(sqlite, {
        id: 'fact-unassociated',
        subjectId: HERO_ID,
        predicate: 'status',
        value: '未关联',
        revealedInOrder: 3,
        assertedInChapterId: null
      })
      insertFactWithMissingReferences(sqlite, {
        id: 'fact-missing-chapter',
        subjectId: HERO_ID,
        predicate: 'status',
        value: '缺失章节',
        revealedInOrder: 4,
        assertedInChapterId: 'missing-chapter'
      })

      const snapshot = fixture.repo.loadSnapshot()
      expect(snapshot.facts.map((fact) => fact.id)).toEqual(['fact-canon'])
      expect(snapshot.facts[0]).toMatchObject({
        assertedInChapterId: CHAPTER_1,
        assertedChapterOrder: 1,
        assertedChapterTitle: '雨夜'
      })
    } finally {
      dispose(fixture)
    }
  })
})

describe('StoryDoctorRepository.createRun', () => {
  it('persists the run and proposals with the payload contract and proposed statuses', () => {
    const fixture = createFixture()
    try {
      const before = Date.now()
      const runId = fixture.repo.createRun({
        message: '修正灵视设定',
        interpretation: '用户认为林昼并未觉醒灵视',
        model: 'test-model',
        promptVersionId: 'story.doctor.v1',
        inputTokens: 321,
        outputTokens: 123,
        proposals: [
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            reason: '林昼没有灵视',
            explanation: '正文未体现灵视能力',
            confidence: 0.92
          }),
          makeProposal({
            action: 'replace',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            patch: { value: '预知' },
            reason: '能力名称写错',
            explanation: '能力应为预知',
            confidence: 0.81
          }),
          makeProposal({
            action: 'assert',
            chapterId: CHAPTER_2,
            factId: null,
            assertion: {
              subjectId: HERO_ID,
              predicate: 'has_ability',
              objectId: null,
              value: '预知'
            },
            reason: '补充预知能力',
            explanation: '后文需要该能力',
            confidence: 0.7
          })
        ]
      })
      const after = Date.now()
      expect(runId).toEqual(expect.any(String))
      const runRow = readRun(fixture.sqlite, runId)!
      const createdAt = expectIsoTimestamp(runRow.created_at)
      expect(Date.parse(createdAt)).toBeGreaterThanOrEqual(before)
      expect(Date.parse(createdAt)).toBeLessThanOrEqual(after)
      expect(runRow).toEqual({
        id: runId,
        message: '修正灵视设定',
        interpretation: '用户认为林昼并未觉醒灵视',
        status: 'proposed',
        model: 'test-model',
        prompt_version_id: 'story.doctor.v1',
        input_tokens: 321,
        output_tokens: 123,
        created_at: createdAt,
        resolved_at: null
      })

      const proposalRows = readProposals(fixture.sqlite, runId)
      expect(proposalRows).toHaveLength(3)
      expect(new Set(proposalRows.map((row) => row.id)).size).toBe(3)
      expect(proposalRows).toEqual([
        {
          id: expect.any(String),
          run_id: runId,
          chapter_id: CHAPTER_1,
          action: 'suppress',
          fact_id: 'fact-ability',
          payload_json: '{}',
          reason: '林昼没有灵视',
          explanation: '正文未体现灵视能力',
          confidence: 0.92,
          status: 'proposed',
          override_id: null,
          change_set_id: null,
          created_at: createdAt,
          resolved_at: null
        },
        {
          id: expect.any(String),
          run_id: runId,
          chapter_id: CHAPTER_1,
          action: 'replace',
          fact_id: 'fact-ability',
          payload_json: '{"patch":{"value":"预知"}}',
          reason: '能力名称写错',
          explanation: '能力应为预知',
          confidence: 0.81,
          status: 'proposed',
          override_id: null,
          change_set_id: null,
          created_at: createdAt,
          resolved_at: null
        },
        {
          id: expect.any(String),
          run_id: runId,
          chapter_id: CHAPTER_2,
          action: 'assert',
          fact_id: null,
          payload_json:
            '{"assertion":{"subjectId":"entity-hero","predicate":"has_ability","objectId":null,"value":"预知"}}',
          reason: '补充预知能力',
          explanation: '后文需要该能力',
          confidence: 0.7,
          status: 'proposed',
          override_id: null,
          change_set_id: null,
          created_at: createdAt,
          resolved_at: null
        }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('stores empty objects when replace patch or assert assertion is null', () => {
    const fixture = createFixture()
    try {
      const runId = fixture.repo.createRun(
        makeRunInput([
          makeProposal({
            action: 'replace',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            patch: null,
            reason: '替换'
          }),
          makeProposal({
            action: 'assert',
            chapterId: CHAPTER_2,
            factId: null,
            assertion: null,
            reason: '补充'
          })
        ])
      )
      const proposals = readProposals(fixture.sqlite, runId)
      expect(proposals.map((row) => row.payload_json)).toEqual([
        '{"patch":{}}',
        '{"assertion":{}}'
      ])
    } finally {
      dispose(fixture)
    }
  })
})

describe('StoryDoctorRepository.listRuns', () => {
  it('returns run summaries newest first with proposal counts and rowid tie-breaks', () => {
    const fixture = createFixture()
    try {
      expect(fixture.repo.listRuns()).toEqual([])
      const runA = fixture.repo.createRun(
        makeRunInput(
          [
            makeProposal({ action: 'suppress', chapterId: CHAPTER_1, factId: 'fact-a' }),
            makeProposal({
              action: 'assert',
              chapterId: CHAPTER_2,
              assertion: { subjectId: HERO_ID, predicate: 'has_ability', value: '甲' }
            })
          ],
          {
            message: 'A',
            model: null,
            promptVersionId: null,
            inputTokens: 0,
            outputTokens: 0
          }
        )
      )
      const runB = fixture.repo.createRun(
        makeRunInput(
          [
            makeProposal({
              action: 'assert',
              chapterId: CHAPTER_2,
              assertion: { subjectId: HERO_ID, predicate: 'has_ability', value: '乙' }
            })
          ],
          {
            message: 'B',
            model: 'model-b',
            promptVersionId: 'prompt-b',
            inputTokens: 11,
            outputTokens: 22
          }
        )
      )
      const runC = fixture.repo.createRun(
        makeRunInput([], {
          message: 'C',
          model: 'model-c',
          promptVersionId: 'prompt-c',
          inputTokens: 3,
          outputTokens: 4
        })
      )
      run(
        fixture.sqlite,
        'UPDATE story_doctor_runs SET created_at = ? WHERE id = ?',
        '2026-01-02T00:00:00.000Z',
        runA
      )
      run(
        fixture.sqlite,
        'UPDATE story_doctor_runs SET created_at = ? WHERE id = ?',
        '2026-01-03T00:00:00.000Z',
        runB
      )
      run(
        fixture.sqlite,
        'UPDATE story_doctor_runs SET created_at = ? WHERE id = ?',
        '2026-01-02T00:00:00.000Z',
        runC
      )

      expect(fixture.repo.listRuns()).toEqual([
        {
          id: runB,
          message: 'B',
          interpretation: '故事医生解读',
          status: 'proposed',
          model: 'model-b',
          promptVersionId: 'prompt-b',
          inputTokens: 11,
          outputTokens: 22,
          proposalCount: 1,
          createdAt: '2026-01-03T00:00:00.000Z',
          resolvedAt: null
        },
        {
          id: runC,
          message: 'C',
          interpretation: '故事医生解读',
          status: 'proposed',
          model: 'model-c',
          promptVersionId: 'prompt-c',
          inputTokens: 3,
          outputTokens: 4,
          proposalCount: 0,
          createdAt: '2026-01-02T00:00:00.000Z',
          resolvedAt: null
        },
        {
          id: runA,
          message: 'A',
          interpretation: '故事医生解读',
          status: 'proposed',
          model: null,
          promptVersionId: null,
          inputTokens: 0,
          outputTokens: 0,
          proposalCount: 2,
          createdAt: '2026-01-02T00:00:00.000Z',
          resolvedAt: null
        }
      ])
    } finally {
      dispose(fixture)
    }
  })
})

describe('StoryDoctorRepository.getRun', () => {
  it('maps run and proposals with chapter context, target fact labels, and parsed payloads', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      insertFact(fixture.sqlite, {
        id: 'fact-world',
        subjectId: null,
        predicate: 'status',
        objectId: null,
        value: '混沌',
        revealedInChapterId: CHAPTER_1,
        revealedInOrder: 1,
        assertedInChapterId: CHAPTER_1,
        sourceQuote: '世界陷入混沌。'
      })
      const runId = fixture.repo.createRun(
        makeRunInput([
          makeProposal({
            action: 'replace',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            patch: { value: '预知' },
            reason: '灵视改为预知',
            explanation: '解释一',
            confidence: 0.95
          }),
          makeProposal({
            action: 'assert',
            chapterId: CHAPTER_2,
            factId: null,
            assertion: {
              subjectId: HERO_ID,
              predicate: 'has_ability',
              objectId: null,
              value: '预知'
            },
            reason: '补充预知',
            explanation: '解释二',
            confidence: 0.85
          }),
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-located',
            reason: '地点不对',
            explanation: '解释三',
            confidence: 0.75
          }),
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-world',
            reason: '世界状态不对',
            explanation: '解释四',
            confidence: 0.65
          }),
          makeProposal({
            action: 'suppress',
            chapterId: 'missing-chapter',
            factId: 'missing-fact',
            reason: '引用缺失',
            explanation: '解释五',
            confidence: 0.55
          })
        ])
      )
      const proposalRows = readProposals(fixture.sqlite, runId)
      const detail = fixture.repo.getRun(runId)
      expect(detail).not.toBeNull()
      const run = detail!
      const createdAt = expectIsoTimestamp(run.createdAt)
      expect(run).toMatchObject({
        id: runId,
        message: '作者描述',
        interpretation: '故事医生解读',
        status: 'proposed',
        model: 'test-model',
        promptVersionId: 'story.doctor.v1',
        inputTokens: 100,
        outputTokens: 50,
        proposalCount: 5,
        resolvedAt: null,
        impacts: []
      })
      expect(run.createdAt).toBe(createdAt)
      expect(run.proposals).toEqual([
        {
          id: proposalRows[0]!.id,
          runId,
          chapterId: CHAPTER_1,
          chapterTitle: '雨夜',
          chapterOrder: 1,
          action: 'replace',
          targetFactId: 'fact-ability',
          targetFactLabel: '林昼 拥有能力：灵视',
          patch: { value: '预知' },
          assertion: null,
          reason: '灵视改为预知',
          explanation: '解释一',
          confidence: 0.95,
          status: 'proposed',
          overrideId: null,
          changeSetId: null,
          createdAt,
          resolvedAt: null
        },
        {
          id: proposalRows[1]!.id,
          runId,
          chapterId: CHAPTER_2,
          chapterTitle: '无光之城',
          chapterOrder: 2,
          action: 'assert',
          targetFactId: null,
          targetFactLabel: null,
          patch: null,
          assertion: {
            subjectId: HERO_ID,
            predicate: 'has_ability',
            objectId: null,
            value: '预知'
          },
          reason: '补充预知',
          explanation: '解释二',
          confidence: 0.85,
          status: 'proposed',
          overrideId: null,
          changeSetId: null,
          createdAt,
          resolvedAt: null
        },
        {
          id: proposalRows[2]!.id,
          runId,
          chapterId: CHAPTER_1,
          chapterTitle: '雨夜',
          chapterOrder: 1,
          action: 'suppress',
          targetFactId: 'fact-located',
          targetFactLabel: '林昼 位于：无光之城',
          patch: null,
          assertion: null,
          reason: '地点不对',
          explanation: '解释三',
          confidence: 0.75,
          status: 'proposed',
          overrideId: null,
          changeSetId: null,
          createdAt,
          resolvedAt: null
        },
        {
          id: proposalRows[3]!.id,
          runId,
          chapterId: CHAPTER_1,
          chapterTitle: '雨夜',
          chapterOrder: 1,
          action: 'suppress',
          targetFactId: 'fact-world',
          targetFactLabel: '世界 身份/状态：混沌',
          patch: null,
          assertion: null,
          reason: '世界状态不对',
          explanation: '解释四',
          confidence: 0.65,
          status: 'proposed',
          overrideId: null,
          changeSetId: null,
          createdAt,
          resolvedAt: null
        },
        {
          id: proposalRows[4]!.id,
          runId,
          chapterId: 'missing-chapter',
          chapterTitle: null,
          chapterOrder: null,
          action: 'suppress',
          targetFactId: 'missing-fact',
          targetFactLabel: null,
          patch: null,
          assertion: null,
          reason: '引用缺失',
          explanation: '解释五',
          confidence: 0.55,
          status: 'proposed',
          overrideId: null,
          changeSetId: null,
          createdAt,
          resolvedAt: null
        }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('degrades corrupt stored payloads to null without failing the view', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      const runId = fixture.repo.createRun(
        makeRunInput([
          makeProposal({
            action: 'replace',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            patch: { value: '预知' },
            reason: '替换'
          }),
          makeProposal({
            action: 'assert',
            chapterId: CHAPTER_2,
            assertion: {
              subjectId: HERO_ID,
              predicate: 'has_ability',
              value: '预知'
            },
            reason: '补充'
          })
        ])
      )
      const stored = readProposals(fixture.sqlite, runId)
      run(
        fixture.sqlite,
        'UPDATE fact_corrections SET payload_json = ? WHERE id = ?',
        '{broken',
        stored[0]!.id
      )
      run(
        fixture.sqlite,
        'UPDATE fact_corrections SET payload_json = ? WHERE id = ?',
        '{"assertion":{"predicate":"not_a_predicate"}}',
        stored[1]!.id
      )
      const detail = fixture.repo.getRun(runId)
      expect(detail).not.toBeNull()
      expect(detail!.proposalCount).toBe(2)
      expect(detail!.proposals.map((proposal) => proposal.patch)).toEqual([null, null])
      expect(detail!.proposals.map((proposal) => proposal.assertion)).toEqual([null, null])
      expect(detail!.proposals[0]).toMatchObject({
        chapterTitle: '雨夜',
        targetFactLabel: '林昼 拥有能力：灵视',
        status: 'proposed'
      })
      expect(detail!.impacts).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('returns null for an unknown run id', () => {
    const fixture = createFixture()
    try {
      expect(fixture.repo.getRun('missing-run')).toBeNull()
    } finally {
      dispose(fixture)
    }
  })
})

describe('StoryDoctorRepository.applyRun', () => {
  it('applies all proposals atomically and links overrides, change sets, and corrections', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      const sqlite = fixture.sqlite
      const contentBefore = chapterContentSnapshot(sqlite)
      const runId = fixture.repo.createRun(
        makeRunInput([
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            reason: '林昼没有灵视'
          }),
          makeProposal({
            action: 'replace',
            chapterId: CHAPTER_2,
            factId: 'fact-status',
            patch: { value: '潜行' },
            reason: '状态应为潜行'
          }),
          makeProposal({
            action: 'assert',
            chapterId: CHAPTER_1,
            factId: null,
            assertion: {
              subjectId: HERO_ID,
              predicate: 'has_ability',
              objectId: null,
              value: '预知'
            },
            reason: '补充预知能力'
          })
        ])
      )
      const runBefore = readRun(sqlite, runId)!
      const proposalRowsBefore = readProposals(sqlite, runId)

      const detail = fixture.repo.applyRun(runId)
      const resolvedAt = expectIsoTimestamp(detail.resolvedAt)
      expect(detail.id).toBe(runId)
      expect(detail.status).toBe('applied')
      expect(detail.proposalCount).toBe(3)
      expect(detail.impacts).toEqual([])
      expect(detail.proposals.map((proposal) => proposal.id)).toEqual(
        proposalRowsBefore.map((row) => row.id)
      )
      for (const proposal of detail.proposals) {
        expect(proposal.status).toBe('applied')
        expect(proposal.resolvedAt).toBe(resolvedAt)
        expect(proposal.overrideId).toEqual(expect.any(String))
        expect(proposal.changeSetId).toEqual(expect.any(String))
      }
      const suppressProposal = detail.proposals[0]!
      const replaceProposal = detail.proposals[1]!
      const assertProposal = detail.proposals[2]!
      expect(new Set(detail.proposals.map((proposal) => proposal.overrideId)).size).toBe(3)
      expect(new Set(detail.proposals.map((proposal) => proposal.changeSetId)).size).toBe(3)

      const runAfter = readRun(sqlite, runId)!
      expect(runAfter.status).toBe('applied')
      expect(runAfter.resolved_at).toBe(resolvedAt)
      expect(runAfter.created_at).toBe(runBefore.created_at)

      const proposalRowsAfter = readProposals(sqlite, runId)
      proposalRowsAfter.forEach((stored, index) => {
        const view = detail.proposals[index]!
        expect(stored.status).toBe('applied')
        expect(stored.override_id).toBe(view.overrideId)
        expect(stored.change_set_id).toBe(view.changeSetId)
        expect(stored.resolved_at).toBe(resolvedAt)
        expect(stored.created_at).toBe(runBefore.created_at)
      })

      const factsAfter = readFacts(sqlite)
      const suppressedFact = findFactById(factsAfter, 'fact-ability')
      expect(suppressedFact.status).toBe('retconned')
      expect(suppressedFact.superseded_by_id).toBeNull()
      expect(suppressedFact.updated_at).toBe(resolvedAt)

      const oldStatusFact = findFactById(factsAfter, 'fact-status')
      expect(oldStatusFact.status).toBe('superseded')
      expect(oldStatusFact.superseded_by_id).not.toBeNull()
      const replacementFact = findFactById(factsAfter, oldStatusFact.superseded_by_id!)
      expect(replacementFact.status).toBe('active')
      expect(replacementFact.subject_id).toBe(HERO_ID)
      expect(replacementFact.predicate).toBe('status')
      expect(replacementFact.object_id).toBeNull()
      expect(replacementFact.value_json).toBe(JSON.stringify('潜行'))
      expect(replacementFact.asserted_in_chapter_id).toBe(CHAPTER_2)
      expect(replacementFact.created_at).toBe(resolvedAt)

      const assertChangeSet = readChangeSet(sqlite, assertProposal.changeSetId!)!
      const assertedFact = findFactById(factsAfter, assertChangeSet.target_id)
      expect(assertedFact.status).toBe('active')
      expect(assertedFact.subject_id).toBe(HERO_ID)
      expect(assertedFact.predicate).toBe('has_ability')
      expect(assertedFact.object_id).toBeNull()
      expect(assertedFact.value_json).toBe(JSON.stringify('预知'))
      expect(assertedFact.asserted_in_chapter_id).toBe(CHAPTER_1)
      expect(assertedFact.revealed_in_chapter_id).toBe(CHAPTER_1)
      expect(assertedFact.revealed_in_order).toBe(1)
      expect(assertedFact.source_quote).toBe('作者修正：补充预知能力')
      expect(assertedFact.created_at).toBe(resolvedAt)
      expect(suppressedFact.updated_at).toBe(resolvedAt)
      expect(findFactById(factsAfter, 'fact-located').status).toBe('active')

      const reveals = queryRows<{
        fact_id: string
        chapter_id: string
        order: number
        note: string | null
      }>(
        sqlite,
        'SELECT fact_id, chapter_id, "order", note FROM fact_reveals ORDER BY rowid'
      )
      expect(reveals).toHaveLength(2)
      expect(reveals).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            fact_id: replacementFact.id,
            chapter_id: CHAPTER_2,
            order: 2,
            note: '作者修正'
          }),
          expect.objectContaining({
            fact_id: assertedFact.id,
            chapter_id: CHAPTER_1,
            order: 1,
            note: '作者修正'
          })
        ])
      )

      const overrides = readOverrides(sqlite)
      expect(overrides).toHaveLength(3)
      const overrideById = new Map(overrides.map((row) => [row.id, row]))
      for (const proposal of detail.proposals) {
        const override = overrideById.get(proposal.overrideId!)
        expect(override).toBeDefined()
        expect(override).toMatchObject({
          chapter_id: proposal.chapterId,
          action: proposal.action,
          reason: proposal.reason,
          scope: 'chapter',
          status: 'active',
          created_by: 'user',
          created_at: resolvedAt,
          updated_at: resolvedAt
        })
      }
      const suppressOverride = overrideById.get(suppressProposal.overrideId!)!
      expect(suppressOverride.target_fact_id).toBe('fact-ability')
      expect(suppressOverride.payload_json).toBeNull()
      const replaceOverride = overrideById.get(replaceProposal.overrideId!)!
      expect(replaceOverride.target_fact_id).toBe('fact-status')
      expect(JSON.parse(replaceOverride.payload_json!)).toEqual({ value: '潜行' })
      const assertOverride = overrideById.get(assertProposal.overrideId!)!
      expect(assertOverride.target_fact_id).toBeNull()
      expect(JSON.parse(assertOverride.payload_json!)).toEqual({
        subjectId: HERO_ID,
        predicate: 'has_ability',
        objectId: null,
        value: '预知',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        truthStatus: 'true',
        narrativeMode: 'reality'
      })

      const changeSets = readChangeSets(sqlite)
      expect(changeSets).toHaveLength(3)
      const changeSetById = new Map(changeSets.map((row) => [row.id, row]))
      expect(changeSetById.get(suppressProposal.changeSetId!)).toEqual({
        id: suppressProposal.changeSetId,
        scope: 'fact',
        target_id: 'fact-ability',
        base_revision_id: null,
        new_revision_id: null,
        status: 'ready',
        summary: '事实修正：抑制事实「林昼 拥有能力：灵视」',
        created_at: resolvedAt,
        applied_at: null
      })
      expect(changeSetById.get(replaceProposal.changeSetId!)).toEqual({
        id: replaceProposal.changeSetId,
        scope: 'fact',
        target_id: 'fact-status',
        base_revision_id: null,
        new_revision_id: null,
        status: 'ready',
        summary: '事实修正：替换事实「林昼 身份/状态：受伤」',
        created_at: resolvedAt,
        applied_at: null
      })
      expect(changeSetById.get(assertProposal.changeSetId!)).toEqual({
        id: assertProposal.changeSetId,
        scope: 'fact',
        target_id: assertedFact.id,
        base_revision_id: null,
        new_revision_id: null,
        status: 'applied',
        summary: '事实修正：补充事实「林昼 拥有能力：预知」',
        created_at: resolvedAt,
        applied_at: resolvedAt
      })

      const items = readImpactItems(sqlite)
      const suppressItems = items.filter(
        (item) => item.change_set_id === suppressProposal.changeSetId
      )
      expect(suppressItems).toHaveLength(1)
      expect(suppressItems[0]).toMatchObject({
        target_type: 'chapter',
        target_id: CHAPTER_1,
        status: 'pending',
        reason: '正文与作者修正不一致：正文仍支持「林昼 拥有能力：灵视」，账本已按修正更新。'
      })
      const replaceItems = items.filter(
        (item) => item.change_set_id === replaceProposal.changeSetId
      )
      expect(replaceItems).toHaveLength(1)
      expect(replaceItems[0]).toMatchObject({
        target_type: 'chapter',
        target_id: CHAPTER_2,
        status: 'pending',
        reason: '正文与作者修正不一致：正文仍支持「林昼 身份/状态：受伤」，账本已按修正更新。'
      })
      expect(
        items.filter((item) => item.change_set_id === assertProposal.changeSetId)
      ).toEqual([])
      expect(readEvidenceIds(sqlite).length).toBeGreaterThanOrEqual(4)

      expect(getLedgerVersion(sqlite)).toBe(7)
      const audits = readAudits(sqlite)
      expect(audits).toHaveLength(3)
      expect(
        audits.every(
          (audit) =>
            audit.entity_type === 'fact' &&
            audit.action === 'update' &&
            audit.actor === 'user' &&
            audit.model === null &&
            audit.prompt_version_id === null &&
            audit.before_json === null &&
            audit.created_at === resolvedAt
        )
      ).toBe(true)
      const auditByReason = new Map(audits.map((audit) => [audit.reason, audit]))
      expect(auditByReason.get('林昼没有灵视')!.entity_id).toBe('fact-ability')
      expect(auditByReason.get('状态应为潜行')!.entity_id).toBe('fact-status')
      expect(auditByReason.get('补充预知能力')!.entity_id).toBe(assertedFact.id)
      expect(JSON.parse(auditByReason.get('林昼没有灵视')!.after_json!)).toMatchObject({
        overrideId: suppressProposal.overrideId,
        action: 'suppress'
      })

      expect(chapterContentSnapshot(sqlite)).toEqual(contentBefore)
    } finally {
      dispose(fixture)
    }
  })

  it('rolls back earlier corrections when a later proposal is invalid', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      const runId = fixture.repo.createRun(
        makeRunInput([
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            reason: '先抑制灵视'
          }),
          makeProposal({
            action: 'replace',
            chapterId: CHAPTER_1,
            factId: 'missing-fact',
            patch: { value: '不存在' },
            reason: '引用不存在的事实'
          })
        ])
      )
      const before = snapshotAll(fixture.sqlite)
      const error = captureError(() => fixture.repo.applyRun(runId))
      expect(error.code).toBe('NOT_FOUND')
      expect(error.message).toBe('事实不存在')
      expect(snapshotAll(fixture.sqlite)).toEqual(before)
      expect(findFactById(readFacts(fixture.sqlite), 'fact-ability').status).toBe('active')
      expect(readRun(fixture.sqlite, runId)!.status).toBe('proposed')
    } finally {
      dispose(fixture)
    }
  })

  it('rejects conflicting same-fact proposals before applying anything', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      const sqlite = fixture.sqlite
      const conflictingRuns = [
        makeRunInput([
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            reason: '先抑制灵视'
          }),
          makeProposal({
            action: 'replace',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            patch: { value: '新灵视' },
            reason: '再替换灵视'
          })
        ]),
        makeRunInput([
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            reason: '重复抑制灵视一'
          }),
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            reason: '重复抑制灵视二'
          })
        ])
      ]

      for (const input of conflictingRuns) {
        const runId = fixture.repo.createRun(input)
        const before = snapshotAll(sqlite)
        const error = captureError(() => fixture.repo.applyRun(runId))
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe('修正提案存在冲突，无法应用')
        expect(snapshotAll(sqlite)).toEqual(before)
        expect(readRun(sqlite, runId)?.status).toBe('proposed')
        expect(findFactById(readFacts(sqlite), 'fact-ability').status).toBe('active')
      }
    } finally {
      dispose(fixture)
    }
  })

  it('rejects corrupt or missing proposal payloads with INTERNAL and rolls back', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      const sqlite = fixture.sqlite
      const corruptRunId = fixture.repo.createRun(
        makeRunInput([
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            reason: '先抑制灵视'
          }),
          makeProposal({
            action: 'replace',
            chapterId: CHAPTER_2,
            factId: 'fact-status',
            patch: { value: '潜行' },
            reason: '再替换状态'
          })
        ])
      )
      const corruptProposals = readProposals(sqlite, corruptRunId)
      run(
        sqlite,
        'UPDATE fact_corrections SET payload_json = ? WHERE id = ?',
        '{broken',
        corruptProposals[1]!.id
      )
      const beforeCorrupt = snapshotAll(sqlite)
      const corruptError = captureError(() => fixture.repo.applyRun(corruptRunId))
      expect(corruptError.code).toBe('INTERNAL')
      expect(corruptError.message).toBe('提案数据损坏，无法应用')
      expect(snapshotAll(sqlite)).toEqual(beforeCorrupt)

      const missingPayloadRunId = fixture.repo.createRun(
        makeRunInput([
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            reason: '先抑制灵视'
          }),
          makeProposal({
            action: 'assert',
            chapterId: CHAPTER_2,
            factId: null,
            assertion: { subjectId: HERO_ID, predicate: 'has_ability', value: '预知' },
            reason: '再补充预知'
          })
        ])
      )
      const missingProposals = readProposals(sqlite, missingPayloadRunId)
      run(
        sqlite,
        'UPDATE fact_corrections SET payload_json = ? WHERE id = ?',
        '{}',
        missingProposals[1]!.id
      )
      const beforeMissing = snapshotAll(sqlite)
      const missingError = captureError(() => fixture.repo.applyRun(missingPayloadRunId))
      expect(missingError.code).toBe('INTERNAL')
      expect(missingError.message).toBe('提案数据损坏，无法应用')
      expect(snapshotAll(sqlite)).toEqual(beforeMissing)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects missing and non-proposed runs without writes', () => {
    const fixture = createFixture()
    try {
      const beforeMissing = snapshotAll(fixture.sqlite)
      const missingError = captureError(() => fixture.repo.applyRun('missing-run'))
      expect(missingError.code).toBe('NOT_FOUND')
      expect(missingError.message).toBe('提案不存在')
      expect(snapshotAll(fixture.sqlite)).toEqual(beforeMissing)

      for (const status of ['applied', 'rejected', 'undone'] as const) {
        const runId = fixture.repo.createRun(
          makeRunInput([
            makeProposal({
              action: 'suppress',
              chapterId: CHAPTER_1,
              factId: 'fact-ability',
              reason: '理由'
            })
          ])
        )
        run(
          fixture.sqlite,
          'UPDATE story_doctor_runs SET status = ?, resolved_at = ? WHERE id = ?',
          status,
          BASE_TIME,
          runId
        )
        const before = snapshotAll(fixture.sqlite)
        const error = captureError(() => fixture.repo.applyRun(runId))
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe('只能应用待处理的提案')
        expect(snapshotAll(fixture.sqlite)).toEqual(before)
      }
    } finally {
      dispose(fixture)
    }
  })
})

describe('StoryDoctorRepository.rejectRun', () => {
  it('rejects the run and all proposals without touching the ledger or chapter content', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      const sqlite = fixture.sqlite
      const ledgerBefore = ledgerSnapshot(sqlite)
      const contentBefore = chapterContentSnapshot(sqlite)
      const runId = fixture.repo.createRun(
        makeRunInput([
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            reason: '林昼没有灵视',
            explanation: '解释一',
            confidence: 0.88
          }),
          makeProposal({
            action: 'assert',
            chapterId: CHAPTER_2,
            factId: null,
            assertion: { subjectId: HERO_ID, predicate: 'has_ability', value: '预知' },
            reason: '补充预知',
            explanation: '解释二',
            confidence: 0.66
          })
        ])
      )
      const runBefore = readRun(sqlite, runId)!
      const proposalRowsBefore = readProposals(sqlite, runId)

      const detail = fixture.repo.rejectRun(runId)
      const resolvedAt = expectIsoTimestamp(detail.resolvedAt)
      expect(detail).toMatchObject({
        id: runId,
        status: 'rejected',
        proposalCount: 2,
        resolvedAt,
        impacts: []
      })
      expect(detail.proposals.map((proposal) => proposal.id)).toEqual(
        proposalRowsBefore.map((row) => row.id)
      )
      for (const proposal of detail.proposals) {
        expect(proposal.status).toBe('rejected')
        expect(proposal.resolvedAt).toBe(resolvedAt)
        expect(proposal.overrideId).toBeNull()
        expect(proposal.changeSetId).toBeNull()
      }
      expect(detail.proposals[0]).toMatchObject({
        chapterTitle: '雨夜',
        chapterOrder: 1,
        targetFactLabel: '林昼 拥有能力：灵视',
        patch: null,
        assertion: null
      })
      expect(detail.proposals[1]).toMatchObject({
        chapterTitle: '无光之城',
        chapterOrder: 2,
        targetFactLabel: null,
        patch: null,
        assertion: { subjectId: HERO_ID, predicate: 'has_ability', value: '预知' }
      })

      const runAfter = readRun(sqlite, runId)!
      expect(runAfter.status).toBe('rejected')
      expect(runAfter.resolved_at).toBe(resolvedAt)
      expect(runAfter.created_at).toBe(runBefore.created_at)
      const stored = readProposals(sqlite, runId)
      for (const row of stored) {
        expect(row.status).toBe('rejected')
        expect(row.resolved_at).toBe(resolvedAt)
        expect(row.override_id).toBeNull()
        expect(row.change_set_id).toBeNull()
      }

      expect(ledgerSnapshot(sqlite)).toEqual(ledgerBefore)
      expect(chapterContentSnapshot(sqlite)).toEqual(contentBefore)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects missing and non-proposed runs without writes', () => {
    const fixture = createFixture()
    try {
      const beforeMissing = snapshotAll(fixture.sqlite)
      const missingError = captureError(() => fixture.repo.rejectRun('missing-run'))
      expect(missingError.code).toBe('NOT_FOUND')
      expect(missingError.message).toBe('提案不存在')
      expect(snapshotAll(fixture.sqlite)).toEqual(beforeMissing)

      for (const status of ['applied', 'rejected', 'undone'] as const) {
        const runId = fixture.repo.createRun(
          makeRunInput([makeProposal({ action: 'suppress', factId: 'fact-a', reason: '理由' })])
        )
        run(
          fixture.sqlite,
          'UPDATE story_doctor_runs SET status = ?, resolved_at = ? WHERE id = ?',
          status,
          BASE_TIME,
          runId
        )
        const before = snapshotAll(fixture.sqlite)
        const error = captureError(() => fixture.repo.rejectRun(runId))
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe('只能拒绝待处理的提案')
        expect(snapshotAll(fixture.sqlite)).toEqual(before)
      }
    } finally {
      dispose(fixture)
    }
  })
})

describe('StoryDoctorRepository.undoRun', () => {
  it('reverses applied proposals and marks the run and proposals undone', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      const sqlite = fixture.sqlite
      const contentBefore = chapterContentSnapshot(sqlite)
      const runId = fixture.repo.createRun(
        makeRunInput([
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            reason: '林昼没有灵视'
          }),
          makeProposal({
            action: 'replace',
            chapterId: CHAPTER_2,
            factId: 'fact-status',
            patch: { value: '潜行' },
            reason: '状态应为潜行'
          }),
          makeProposal({
            action: 'assert',
            chapterId: CHAPTER_1,
            factId: null,
            assertion: {
              subjectId: HERO_ID,
              predicate: 'has_ability',
              objectId: null,
              value: '预知'
            },
            reason: '补充预知能力'
          })
        ])
      )
      const applied = fixture.repo.applyRun(runId)
      const applyResolvedAt = expectIsoTimestamp(applied.resolvedAt)
      const factsAfterApply = readFacts(sqlite)
      const oldStatusAfterApply = findFactById(factsAfterApply, 'fact-status')
      expect(oldStatusAfterApply.status).toBe('superseded')
      const replacementId = oldStatusAfterApply.superseded_by_id!
      const assertProposal = applied.proposals[2]!
      const assertChangeSet = readChangeSet(sqlite, assertProposal.changeSetId!)!
      const assertedId = assertChangeSet.target_id
      const evidenceAfterApply = readEvidenceIds(sqlite)
      expect(evidenceAfterApply.length).toBeGreaterThan(0)

      const undo = fixture.repo.undoRun(runId)
      const undoResolvedAt = expectIsoTimestamp(undo.resolvedAt)
      expect(undo.id).toBe(runId)
      expect(undo.status).toBe('undone')
      expect(undo.proposalCount).toBe(3)
      expect(undo.impacts).toEqual([])
      expect(undo.proposals).toHaveLength(3)
      undo.proposals.forEach((proposal, index) => {
        const appliedProposal = applied.proposals[index]!
        expect(proposal.id).toBe(appliedProposal.id)
        expect(proposal.status).toBe('undone')
        expect(proposal.resolvedAt).toBe(undoResolvedAt)
        expect(proposal.overrideId).toBe(appliedProposal.overrideId)
        expect(proposal.changeSetId).toBe(appliedProposal.changeSetId)
      })

      const runRow = readRun(sqlite, runId)!
      expect(runRow.status).toBe('undone')
      expect(runRow.resolved_at).toBe(undoResolvedAt)
      const storedProposals = readProposals(sqlite, runId)
      storedProposals.forEach((stored, index) => {
        const appliedProposal = applied.proposals[index]!
        expect(stored.status).toBe('undone')
        expect(stored.resolved_at).toBe(undoResolvedAt)
        expect(stored.override_id).toBe(appliedProposal.overrideId)
        expect(stored.change_set_id).toBe(appliedProposal.changeSetId)
      })

      const factsAfterUndo = readFacts(sqlite)
      const restoredAbility = findFactById(factsAfterUndo, 'fact-ability')
      expect(restoredAbility.status).toBe('active')
      expect(restoredAbility.updated_at).toBe(undoResolvedAt)
      const restoredStatus = findFactById(factsAfterUndo, 'fact-status')
      expect(restoredStatus.status).toBe('active')
      expect(restoredStatus.superseded_by_id).toBeNull()
      expect(restoredStatus.updated_at).toBe(undoResolvedAt)
      const retconnedReplacement = findFactById(factsAfterUndo, replacementId)
      expect(retconnedReplacement.status).toBe('retconned')
      expect(retconnedReplacement.superseded_by_id).toBeNull()
      expect(retconnedReplacement.updated_at).toBe(undoResolvedAt)
      const retconnedAssert = findFactById(factsAfterUndo, assertedId)
      expect(retconnedAssert.status).toBe('retconned')
      expect(retconnedAssert.updated_at).toBe(undoResolvedAt)
      expect(
        factsAfterUndo
          .filter((fact) => fact.status === 'active')
          .map((fact) => fact.id)
          .sort()
      ).toEqual(['fact-ability', 'fact-located', 'fact-status'])

      const overrides = readOverrides(sqlite)
      expect(overrides).toHaveLength(3)
      for (const override of overrides) {
        expect(override.status).toBe('revoked')
        expect(override.updated_at).toBe(undoResolvedAt)
      }
      const changeSets = readChangeSets(sqlite)
      expect(changeSets).toHaveLength(3)
      for (const changeSet of changeSets) {
        expect(changeSet.status).toBe('dismissed')
      }
      const suppressChangeSetId = applied.proposals[0]!.changeSetId!
      const replaceChangeSetId = applied.proposals[1]!.changeSetId!
      const items = readImpactItems(sqlite)
      expect(
        items.some((item) => item.change_set_id === suppressChangeSetId)
      ).toBe(true)
      expect(items.some((item) => item.change_set_id === replaceChangeSetId)).toBe(true)
      for (const item of items) {
        expect(item.status).toBe('dismissed')
        expect(item.resolution_reason).toBe(UNDO_RESOLUTION_REASON)
        expect(item.resolved_at).toBe(undoResolvedAt)
        expect(item.updated_at).toBe(undoResolvedAt)
      }
      expect(readEvidenceIds(sqlite)).toEqual(evidenceAfterApply)

      expect(getLedgerVersion(sqlite)).toBe(10)
      const audits = readAudits(sqlite)
      expect(audits).toHaveLength(6)
      expect(
        audits
          .slice(0, 3)
          .every(
            (audit) => audit.action === 'update' && audit.created_at === applyResolvedAt
          )
      ).toBe(true)
      const expectedEntityIds = ['fact-ability', 'fact-status', assertedId]
      audits.slice(3).forEach((audit, index) => {
        const appliedProposal = applied.proposals[index]!
        expect(audit).toMatchObject({
          entity_type: 'fact',
          entity_id: expectedEntityIds[index],
          action: 'rollback',
          before_json: null,
          actor: 'user',
          model: null,
          prompt_version_id: null,
          reason: UNDO_RESOLUTION_REASON,
          created_at: undoResolvedAt
        })
        expect(JSON.parse(audit.after_json!)).toEqual({
          overrideId: appliedProposal.overrideId,
          changeSetId: appliedProposal.changeSetId,
          action: appliedProposal.action
        })
      })

      expect(chapterContentSnapshot(sqlite)).toEqual(contentBefore)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects missing and non-applied runs without writes', () => {
    const fixture = createFixture()
    try {
      const beforeMissing = snapshotAll(fixture.sqlite)
      const missingError = captureError(() => fixture.repo.undoRun('missing-run'))
      expect(missingError.code).toBe('NOT_FOUND')
      expect(missingError.message).toBe('提案不存在')
      expect(snapshotAll(fixture.sqlite)).toEqual(beforeMissing)

      for (const status of ['proposed', 'rejected', 'undone'] as const) {
        const runId = fixture.repo.createRun(
          makeRunInput([makeProposal({ action: 'suppress', factId: 'fact-a', reason: '理由' })])
        )
        run(
          fixture.sqlite,
          'UPDATE story_doctor_runs SET status = ?, resolved_at = ? WHERE id = ?',
          status,
          BASE_TIME,
          runId
        )
        const before = snapshotAll(fixture.sqlite)
        const error = captureError(() => fixture.repo.undoRun(runId))
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe('只能撤销已应用的提案')
        expect(snapshotAll(fixture.sqlite)).toEqual(before)
      }
    } finally {
      dispose(fixture)
    }
  })

  it('rolls back earlier reversals when a later proposal lacks override or change set linkage', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      const sqlite = fixture.sqlite
      const runId = fixture.repo.createRun(
        makeRunInput([
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            reason: '修正一'
          }),
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_2,
            factId: 'fact-status',
            reason: '修正二'
          })
        ])
      )
      expect(fixture.repo.applyRun(runId).status).toBe('applied')
      const proposals = readProposals(sqlite, runId)
      run(
        sqlite,
        'UPDATE fact_corrections SET override_id = NULL WHERE id = ?',
        proposals[1]!.id
      )
      const before = snapshotAll(sqlite)
      const error = captureError(() => fixture.repo.undoRun(runId))
      expect(error.code).toBe('INTERNAL')
      expect(error.message).toBe('提案数据损坏，无法撤销')
      expect(snapshotAll(sqlite)).toEqual(before)
      const facts = readFacts(sqlite)
      expect(findFactById(facts, 'fact-ability').status).toBe('retconned')
      expect(findFactById(facts, 'fact-status').status).toBe('retconned')
    } finally {
      dispose(fixture)
    }
  })

  it('rolls back earlier reversals when a later change set has resolved impacts', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      const sqlite = fixture.sqlite
      const runId = fixture.repo.createRun(
        makeRunInput([
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            reason: '修正一'
          }),
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_2,
            factId: 'fact-status',
            reason: '修正二'
          })
        ])
      )
      expect(fixture.repo.applyRun(runId).status).toBe('applied')
      const proposals = readProposals(sqlite, runId)
      const secondChangeSetId = proposals[1]!.change_set_id!
      run(
        sqlite,
        `UPDATE impact_items
            SET status = 'applied', resolved_at = ?, updated_at = ?
          WHERE change_set_id = ?`,
        BASE_TIME,
        BASE_TIME,
        secondChangeSetId
      )
      const before = snapshotAll(sqlite)
      const error = captureError(() => fixture.repo.undoRun(runId))
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('修正后的影响已处理，无法撤销')
      expect(snapshotAll(sqlite)).toEqual(before)
      const facts = readFacts(sqlite)
      expect(findFactById(facts, 'fact-ability').status).toBe('retconned')
      expect(findFactById(facts, 'fact-status').status).toBe('retconned')
      expect(readRun(sqlite, runId)!.status).toBe('applied')
    } finally {
      dispose(fixture)
    }
  })
})

describe('StoryDoctorRepository batch actions', () => {
  function makeSuppressRun(fixture: Fixture, message = '移除灵视'): string {
    return fixture.repo.createRun(
      makeRunInput(
        [
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            reason: '林昼没有灵视'
          })
        ],
        { message }
      )
    )
  }

  function makeAssertRun(fixture: Fixture, message = '补充能力'): string {
    return fixture.repo.createRun(
      makeRunInput(
        [
          makeProposal({
            action: 'assert',
            chapterId: CHAPTER_1,
            factId: null,
            assertion: {
              subjectId: HERO_ID,
              predicate: 'has_ability',
              objectId: null,
              value: '预知'
            },
            reason: '补充预知能力'
          })
        ],
        { message }
      )
    )
  }

  it('applies several proposed runs sequentially in one transaction', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      const sqlite = fixture.sqlite
      const runA = makeSuppressRun(fixture, '第一次移除灵视')
      const runB = makeAssertRun(fixture)

      fixture.repo.applyRuns([runA, runB])

      const runRowA = readRun(sqlite, runA)!
      const runRowB = readRun(sqlite, runB)!
      expect(runRowA.status).toBe('applied')
      expect(runRowB.status).toBe('applied')
      expect(expectIsoTimestamp(runRowA.resolved_at)).toBe(runRowA.resolved_at)
      expect(runRowA.resolved_at).toBe(runRowB.resolved_at)
      expect(readProposals(sqlite, runA).map((row) => row.status)).toEqual(['applied'])
      expect(readProposals(sqlite, runB).map((row) => row.status)).toEqual(['applied'])
      expect(readProposals(sqlite, runA)[0]!.override_id).toEqual(expect.any(String))
      expect(readProposals(sqlite, runB)[0]!.change_set_id).toEqual(expect.any(String))
      expect(findFactById(readFacts(sqlite), 'fact-ability').status).toBe('retconned')
      expect(readOverrides(sqlite).map((row) => row.status)).toEqual(['active', 'active'])
      expect(readChangeSets(sqlite)).toHaveLength(2)
    } finally {
      dispose(fixture)
    }
  })

  it('rolls back every earlier run when a later run fails validation', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      const sqlite = fixture.sqlite
      const validRun = makeSuppressRun(fixture)
      const conflictingRun = fixture.repo.createRun(
        makeRunInput([
          makeProposal({
            action: 'replace',
            chapterId: CHAPTER_1,
            factId: 'fact-status',
            patch: { value: '潜行' },
            reason: '状态应为潜行'
          }),
          makeProposal({
            action: 'suppress',
            chapterId: CHAPTER_2,
            factId: 'fact-status',
            reason: '状态不应保留'
          })
        ])
      )

      const error = captureError(() => fixture.repo.applyRuns([validRun, conflictingRun]))
      expect(error.code).toBe('INVALID_INPUT')
      expect(readRun(sqlite, validRun)!.status).toBe('proposed')
      expect(readRun(sqlite, conflictingRun)!.status).toBe('proposed')
      expect(readProposals(sqlite, validRun).map((row) => row.status)).toEqual(['proposed'])
      expect(readOverrides(sqlite)).toEqual([])
      expect(readChangeSets(sqlite)).toEqual([])
      expect(findFactById(readFacts(sqlite), 'fact-ability').status).toBe('active')
    } finally {
      dispose(fixture)
    }
  })

  it('rejects batch apply when a later run is missing or not proposed, rolling back earlier runs', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      const sqlite = fixture.sqlite
      const firstRun = makeSuppressRun(fixture)
      const rejectedRun = makeAssertRun(fixture)
      fixture.repo.rejectRun(rejectedRun)

      const notProposed = captureError(() => fixture.repo.applyRuns([firstRun, rejectedRun]))
      expect(notProposed.code).toBe('INVALID_INPUT')
      expect(notProposed.message).toBe('只能应用待处理的提案')
      expect(readRun(sqlite, firstRun)!.status).toBe('proposed')
      expect(readOverrides(sqlite)).toEqual([])

      const missing = captureError(() => fixture.repo.applyRuns([firstRun, 'missing-run']))
      expect(missing.code).toBe('NOT_FOUND')
      expect(missing.message).toBe('提案不存在')
      expect(readRun(sqlite, firstRun)!.status).toBe('proposed')
      expect(readProposals(sqlite, firstRun).map((row) => row.status)).toEqual(['proposed'])
    } finally {
      dispose(fixture)
    }
  })

  it('rejects several proposed runs in one transaction without touching the ledger', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      const sqlite = fixture.sqlite
      const runA = makeSuppressRun(fixture, '第一次移除灵视')
      const runB = makeAssertRun(fixture)

      fixture.repo.rejectRuns([runA, runB])

      const runRowA = readRun(sqlite, runA)!
      const runRowB = readRun(sqlite, runB)!
      expect(runRowA.status).toBe('rejected')
      expect(runRowB.status).toBe('rejected')
      expect(expectIsoTimestamp(runRowA.resolved_at)).toBe(runRowA.resolved_at)
      expect(runRowA.resolved_at).toBe(runRowB.resolved_at)
      expect(readProposals(sqlite, runA).map((row) => row.status)).toEqual(['rejected'])
      expect(readProposals(sqlite, runB).map((row) => row.status)).toEqual(['rejected'])
      expect(readOverrides(sqlite)).toEqual([])
      expect(readChangeSets(sqlite)).toEqual([])
      expect(readFacts(sqlite).map((row) => row.status)).toEqual(['active', 'active', 'active'])
    } finally {
      dispose(fixture)
    }
  })

  it('rejects batch reject when a later run is missing or not proposed, rolling back earlier runs', () => {
    const fixture = createFixture()
    try {
      seedLedgerFacts(fixture)
      const sqlite = fixture.sqlite
      const firstRun = makeSuppressRun(fixture)
      const appliedRun = makeAssertRun(fixture)
      fixture.repo.applyRun(appliedRun)

      const notProposed = captureError(() => fixture.repo.rejectRuns([firstRun, appliedRun]))
      expect(notProposed.code).toBe('INVALID_INPUT')
      expect(notProposed.message).toBe('只能拒绝待处理的提案')
      expect(readRun(sqlite, firstRun)!.status).toBe('proposed')
      expect(readProposals(sqlite, firstRun).map((row) => row.status)).toEqual(['proposed'])

      const missing = captureError(() => fixture.repo.rejectRuns([firstRun, 'missing-run']))
      expect(missing.code).toBe('NOT_FOUND')
      expect(missing.message).toBe('提案不存在')
      expect(readRun(sqlite, firstRun)!.status).toBe('proposed')
    } finally {
      dispose(fixture)
    }
  })
})
