import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { eq } from 'drizzle-orm'
import { AppError, newId, nowIso } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { applyMigrationList } from './migrate'
import { PROJECT_MIGRATIONS, applyProjectMigrations } from './projectMigrations'
import {
  bibleEntries,
  changeSets,
  chapterRevisions,
  consistencyExceptions,
  entities,
  entityAliases,
  factCorrections,
  factDependencies,
  factOverrides,
  impactEvidence,
  impactItems,
  planItems,
  planRevisions,
  project,
  reviewIssues,
  reviewRuns,
  storyDoctorRuns,
  styleProfiles
} from './projectSchema'
import { openSqlite, type SqliteDatabase } from './sqlite'

interface ProjectFixture {
  dir: string
  sqlite: SqliteDatabase
  db: ReturnType<typeof drizzle>
}

function createFixture(): ProjectFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-project-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)
  return { dir, sqlite, db: drizzle(sqlite) }
}

function dispose(fixture: ProjectFixture): void {
  fixture.sqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function tableNames(db: SqliteDatabase): string[] {
  return db
    .prepare<[], { name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
    )
    .all()
    .map((row) => row.name)
}

interface MigrationRow {
  version: number
  description: string
  applied_at: string
}

function migrationRows(db: SqliteDatabase): MigrationRow[] {
  return db
    .prepare<[], MigrationRow>(
      'SELECT version, description, applied_at FROM schema_migrations ORDER BY version'
    )
    .all()
}

const PROJECT_TABLES = [
  'anchors',
  'audit_log',
  'bible_entries',
  'change_sets',
  'chapter_revisions',
  'chapters',
  'consistency_exceptions',
  'entities',
  'entity_aliases',
  'events',
  'extraction_runs',
  'fact_candidates',
  'fact_corrections',
  'fact_dependencies',
  'fact_overrides',
  'fact_reveals',
  'facts',
  'foreshadow_links',
  'foreshadows',
  'impact_evidence',
  'impact_items',
  'jobs',
  'knowledge',
  'plan_items',
  'plan_revisions',
  'project',
  'review_issues',
  'review_runs',
  'schema_migrations',
  'story_doctor_runs',
  'style_profiles',
  'summaries',
  'volumes'
]

const V3_CONSISTENCY_TABLES = [
  'facts',
  'fact_reveals',
  'knowledge',
  'events',
  'foreshadows',
  'foreshadow_links',
  'extraction_runs',
  'fact_candidates',
  'review_runs',
  'review_issues'
]

const V6_REVISION_TABLES = [
  'change_sets',
  'consistency_exceptions',
  'fact_dependencies',
  'fact_overrides',
  'impact_evidence',
  'impact_items'
]

const V7_QUALITY_TABLES = ['style_profiles']

const V8_STORY_DOCTOR_TABLES = ['fact_corrections', 'story_doctor_runs']

function columnNames(db: SqliteDatabase, table: string): string[] {
  return db
    .prepare<[], { name: string }>(`PRAGMA table_info(${table})`)
    .all()
    .map((row) => row.name)
}

function indexColumns(db: SqliteDatabase, index: string): string[] {
  return db
    .prepare<[], { name: string }>(`PRAGMA index_info(${index})`)
    .all()
    .map((row) => row.name)
}

function indexNames(db: SqliteDatabase): string[] {
  return db
    .prepare<[], { name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    .all()
    .map((row) => row.name)
}

describe('applyProjectMigrations', () => {
  it('creates exactly the v9 project tables from bundled SQL', () => {
    const fixture = createFixture()
    try {
      expect(tableNames(fixture.sqlite)).toEqual(PROJECT_TABLES)
      expect(tableNames(fixture.sqlite)).toEqual(expect.arrayContaining(V3_CONSISTENCY_TABLES))
      expect(tableNames(fixture.sqlite)).toEqual(expect.arrayContaining(V6_REVISION_TABLES))
      expect(tableNames(fixture.sqlite)).toEqual(expect.arrayContaining(V7_QUALITY_TABLES))
      expect(tableNames(fixture.sqlite)).toEqual(expect.arrayContaining(V8_STORY_DOCTOR_TABLES))

      // The migration SQL is imported as a string by Vite (`?raw`), not read from
      // a filesystem path that would be missing under electron-vite's `out/`.
      expect(PROJECT_MIGRATIONS).toHaveLength(9)
      expect(PROJECT_MIGRATIONS[0]!.sql).toContain('CREATE TABLE entities')
      expect(PROJECT_MIGRATIONS[0]!.sql).toContain('CREATE TABLE jobs')
      expect(PROJECT_MIGRATIONS[0]!.sql).not.toContain('CREATE TABLE chapters')
      expect(PROJECT_MIGRATIONS[1]).toMatchObject({
        version: 2,
        description: 'chapters',
        name: '002_chapters.sql'
      })
      expect(PROJECT_MIGRATIONS[1]!.sql).toContain('CREATE TABLE chapters')
      expect(PROJECT_MIGRATIONS[2]).toMatchObject({
        version: 3,
        description: 'consistency',
        name: '003_consistency.sql'
      })
      expect(PROJECT_MIGRATIONS[2]!.sql).toContain('CREATE TABLE facts')
      expect(PROJECT_MIGRATIONS[2]!.sql).toContain(
        'ALTER TABLE chapter_revisions ADD COLUMN analysis_status'
      )
      // M4+ ledgers stay out of M3.
      expect(PROJECT_MIGRATIONS[2]!.sql).not.toContain('CREATE TABLE fact_dependencies')
      expect(PROJECT_MIGRATIONS[2]!.sql).not.toContain('CREATE TABLE fact_corrections')
      expect(PROJECT_MIGRATIONS[2]!.sql).not.toContain('CREATE TABLE fact_overrides')
      expect(PROJECT_MIGRATIONS[3]).toMatchObject({
        version: 4,
        description: 'review',
        name: '004_review.sql'
      })
      // v4 only adds nullable columns; it creates no new tables.
      expect(PROJECT_MIGRATIONS[3]!.sql).toContain(
        'ALTER TABLE chapter_revisions ADD COLUMN context_json TEXT'
      )
      expect(PROJECT_MIGRATIONS[3]!.sql).toContain(
        'ALTER TABLE review_issues ADD COLUMN resolution_reason TEXT'
      )
      expect(PROJECT_MIGRATIONS[3]!.sql).not.toContain('CREATE TABLE')
      expect(PROJECT_MIGRATIONS[4]).toMatchObject({
        version: 5,
        description: 'review prompt version',
        name: '005_review_prompt_version.sql'
      })
      // v5 only adds a nullable prompt version column; it creates no new tables.
      expect(PROJECT_MIGRATIONS[4]!.sql).toContain(
        'ALTER TABLE review_runs ADD COLUMN prompt_version_id TEXT'
      )
      expect(PROJECT_MIGRATIONS[4]!.sql).not.toContain('CREATE TABLE')
      expect(PROJECT_MIGRATIONS[5]).toMatchObject({
        version: 6,
        description: 'revision',
        name: '006_revision.sql'
      })
      // v6 is forward-only and adds six tables without altering earlier ones.
      expect(PROJECT_MIGRATIONS[5]!.sql).toContain('CREATE TABLE fact_dependencies')
      expect(PROJECT_MIGRATIONS[5]!.sql).toContain('CREATE TABLE change_sets')
      expect(PROJECT_MIGRATIONS[5]!.sql).toContain('CREATE TABLE impact_items')
      expect(PROJECT_MIGRATIONS[5]!.sql).toContain('CREATE TABLE impact_evidence')
      expect(PROJECT_MIGRATIONS[5]!.sql).toContain('CREATE TABLE consistency_exceptions')
      expect(PROJECT_MIGRATIONS[5]!.sql).toContain('CREATE TABLE fact_overrides')
      expect(PROJECT_MIGRATIONS[5]!.sql).not.toContain('ALTER TABLE')
      expect(PROJECT_MIGRATIONS[6]).toMatchObject({
        version: 7,
        description: 'quality',
        name: '007_quality.sql'
      })
      // v7 is forward-only and adds one table without altering earlier ones.
      expect(PROJECT_MIGRATIONS[6]!.sql).toContain('CREATE TABLE style_profiles')
      expect(PROJECT_MIGRATIONS[6]!.sql).toContain(
        'CREATE UNIQUE INDEX uq_style_profiles_project'
      )
      expect(PROJECT_MIGRATIONS[6]!.sql).toContain(
        'CREATE INDEX idx_style_profiles_entity'
      )
      expect(PROJECT_MIGRATIONS[6]!.sql).not.toContain('ALTER TABLE')
      expect(PROJECT_MIGRATIONS[7]).toMatchObject({
        version: 8,
        description: 'story doctor',
        name: '008_story_doctor.sql'
      })
      // v8 adds two story doctor tables and rebuilds jobs to admit story_doctor.
      expect(PROJECT_MIGRATIONS[7]!.sql).toContain('CREATE TABLE story_doctor_runs')
      expect(PROJECT_MIGRATIONS[7]!.sql).toContain('CREATE TABLE fact_corrections')
      expect(PROJECT_MIGRATIONS[7]!.sql).toContain('INSERT INTO jobs_new')
      expect(PROJECT_MIGRATIONS[7]!.sql).toContain('DROP TABLE jobs')
      expect(PROJECT_MIGRATIONS[7]!.sql).toContain('ALTER TABLE jobs_new RENAME TO jobs')
      expect(PROJECT_MIGRATIONS[7]!.sql).toContain('CREATE INDEX idx_jobs_status')
      expect(PROJECT_MIGRATIONS[7]!.sql).toContain('CREATE INDEX idx_jobs_type')
      expect(PROJECT_MIGRATIONS[7]!.sql).toContain('CREATE INDEX idx_jobs_created_at')
      expect(PROJECT_MIGRATIONS[8]).toMatchObject({
        version: 9,
        description: 'review context trim',
        name: '009_review_context_trim.sql'
      })
      // v9 only adds a nullable context trim column; it creates no new tables.
      expect(PROJECT_MIGRATIONS[8]!.sql).toContain(
        'ALTER TABLE review_runs ADD COLUMN context_trim_json TEXT'
      )
      expect(PROJECT_MIGRATIONS[8]!.sql).not.toContain('CREATE TABLE')

      const rows = migrationRows(fixture.sqlite)
      expect(rows).toHaveLength(9)
      expect(rows[0]).toMatchObject({ version: 1, description: 'init' })
      expect(rows[1]).toMatchObject({ version: 2, description: 'chapters' })
      expect(rows[2]).toMatchObject({ version: 3, description: 'consistency' })
      expect(rows[3]).toMatchObject({ version: 4, description: 'review' })
      expect(rows[4]).toMatchObject({ version: 5, description: 'review prompt version' })
      expect(rows[5]).toMatchObject({ version: 6, description: 'revision' })
      expect(rows[6]).toMatchObject({ version: 7, description: 'quality' })
      expect(rows[7]).toMatchObject({ version: 8, description: 'story doctor' })
      expect(rows[8]).toMatchObject({ version: 9, description: 'review context trim' })
      expect(Number.isFinite(Date.parse(rows[0]!.applied_at))).toBe(true)
      expect(Number.isFinite(Date.parse(rows[1]!.applied_at))).toBe(true)
      expect(Number.isFinite(Date.parse(rows[2]!.applied_at))).toBe(true)
      expect(Number.isFinite(Date.parse(rows[3]!.applied_at))).toBe(true)
      expect(Number.isFinite(Date.parse(rows[4]!.applied_at))).toBe(true)
      expect(Number.isFinite(Date.parse(rows[5]!.applied_at))).toBe(true)
      expect(Number.isFinite(Date.parse(rows[6]!.applied_at))).toBe(true)
      expect(Number.isFinite(Date.parse(rows[7]!.applied_at))).toBe(true)
      expect(Number.isFinite(Date.parse(rows[8]!.applied_at))).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('creates the v5 consistency tables with the documented columns', () => {
    const fixture = createFixture()
    try {
      expect(columnNames(fixture.sqlite, 'chapter_revisions')).toEqual([
        'id',
        'chapter_id',
        'revision_no',
        'parent_revision_id',
        'root_revision_id',
        'content_text',
        'content_json',
        'format',
        'source',
        'model',
        'prompt_version_id',
        'status',
        'word_count',
        'diff_summary',
        'created_at',
        'approved_at',
        'analysis_status',
        'analysis_error',
        'context_json'
      ])
      expect(columnNames(fixture.sqlite, 'facts')).toEqual([
        'id',
        'subject_id',
        'predicate',
        'object_id',
        'value_json',
        'valid_from_tick',
        'valid_to_tick',
        'time_precision',
        'revealed_in_chapter_id',
        'revealed_in_order',
        'asserted_in_chapter_id',
        'source_revision_id',
        'source_quote',
        'narrative_mode',
        'truth_status',
        'confidence',
        'status',
        'superseded_by_id',
        'created_at',
        'updated_at'
      ])
      expect(columnNames(fixture.sqlite, 'fact_reveals')).toEqual([
        'id',
        'fact_id',
        'chapter_id',
        'order',
        'truth_status',
        'narrative_mode',
        'note',
        'source_revision_id',
        'created_at'
      ])
      expect(columnNames(fixture.sqlite, 'knowledge')).toEqual([
        'id',
        'character_id',
        'target_type',
        'target_id',
        'proposition_text',
        'learned_at_tick',
        'learned_in_chapter_id',
        'learned_in_order',
        'status',
        'confidence',
        'source_revision_id',
        'source_quote',
        'created_at',
        'updated_at'
      ])
      expect(columnNames(fixture.sqlite, 'events')).toEqual([
        'id',
        'chapter_id',
        'revision_id',
        'scene_id',
        'order_in_chapter',
        'story_tick',
        'story_time_label',
        'title',
        'description',
        'participant_ids_json',
        'location_id',
        'pov_entity_id',
        'narrative_mode',
        'truth_status',
        'consequences_fact_ids_json',
        'source_quote',
        'created_at'
      ])
      expect(columnNames(fixture.sqlite, 'foreshadows')).toEqual([
        'id',
        'title',
        'description',
        'planted_chapter_id',
        'planted_scene_id',
        'planned_payoff_chapter_id',
        'due_by_chapter_id',
        'resolved_chapter_id',
        'status',
        'importance',
        'related_entity_ids_json',
        'setup_quote',
        'payoff_quote',
        'created_at',
        'updated_at'
      ])
      expect(columnNames(fixture.sqlite, 'foreshadow_links')).toEqual([
        'id',
        'foreshadow_id',
        'chapter_id',
        'scene_id',
        'kind',
        'quote',
        'created_at'
      ])
      expect(columnNames(fixture.sqlite, 'extraction_runs')).toEqual([
        'id',
        'chapter_id',
        'revision_id',
        'model',
        'prompt_version_id',
        'status',
        'stats_json',
        'started_at',
        'finished_at',
        'error'
      ])
      expect(columnNames(fixture.sqlite, 'fact_candidates')).toEqual([
        'id',
        'extraction_run_id',
        'chapter_id',
        'revision_id',
        'kind',
        'payload_json',
        'confidence',
        'source_quote',
        'status',
        'created_at',
        'resolved_at'
      ])
      expect(columnNames(fixture.sqlite, 'review_runs')).toEqual([
        'id',
        'scope',
        'target_id',
        'revision_id',
        'layer',
        'preset',
        'status',
        'model',
        'input_tokens',
        'output_tokens',
        'cost_estimate',
        'started_at',
        'finished_at',
        'error',
        'created_at',
        'prompt_version_id',
        'context_trim_json'
      ])
      expect(columnNames(fixture.sqlite, 'review_issues')).toEqual([
        'id',
        'run_id',
        'severity',
        'category',
        'title',
        'description',
        'suggestion',
        'anchor_quote',
        'anchor_para_index',
        'anchor_start',
        'anchor_end',
        'status',
        'dedup_key',
        'exception_id',
        'target_type',
        'target_id',
        'created_at',
        'updated_at',
        'resolution_reason'
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('adds the documented v3 consistency indexes', () => {
    const fixture = createFixture()
    try {
      expect(indexNames(fixture.sqlite)).toEqual(
        expect.arrayContaining([
          'idx_facts_subject_predicate_status',
          'idx_facts_object_predicate_status',
          'idx_facts_validity',
          'idx_facts_revealed_in_order',
          'idx_facts_asserted_in_chapter_id',
          'idx_facts_status_truth_status',
          'uq_fact_reveals_fact_order',
          'idx_fact_reveals_fact_id',
          'idx_fact_reveals_order',
          'idx_knowledge_character_id',
          'idx_knowledge_target',
          'idx_knowledge_learned_in_order',
          'idx_knowledge_status',
          'idx_events_chapter_id',
          'idx_events_story_tick',
          'idx_events_scene_id',
          'idx_foreshadows_status',
          'idx_foreshadows_planted_chapter_id',
          'idx_foreshadows_planned_payoff_chapter_id',
          'idx_foreshadows_due_by_chapter_id',
          'idx_extraction_runs_chapter_revision',
          'idx_review_runs_target_id',
          'idx_review_runs_layer',
          'idx_review_runs_status',
          'idx_review_issues_run_id',
          'idx_review_issues_status',
          'idx_review_issues_severity',
          'idx_review_issues_dedup_key'
        ])
      )
    } finally {
      dispose(fixture)
    }
  })

  it('enforces the v3 kind, layer, severity, and analysis-status checks', () => {
    const fixture = createFixture()
    try {
      const now = nowIso()
      fixture.sqlite
        .prepare<[string, string, string, string, string]>(
          'INSERT INTO extraction_runs (id, chapter_id, revision_id, status, started_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run('run-1', 'chapter-1', 'revision-1', 'running', now)

      const insertCandidate = fixture.sqlite.prepare<
        [string, string, string, string, string, string, string]
      >(
        'INSERT INTO fact_candidates (id, extraction_run_id, chapter_id, revision_id, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      insertCandidate.run('c-1', 'run-1', 'chapter-1', 'revision-1', 'fact', '{}', now)
      for (const kind of ['fact', 'event', 'knowledge', 'foreshadow']) {
        expect(() =>
          insertCandidate.run(newId(), 'run-1', 'chapter-1', 'revision-1', kind, '{}', now)
        ).not.toThrow()
      }
      expect(() =>
        insertCandidate.run(newId(), 'run-1', 'chapter-1', 'revision-1', 'chapter', '{}', now)
      ).toThrow(/CHECK/)

      const insertRun = fixture.sqlite.prepare<[string, string, string, string, string]>(
        'INSERT INTO review_runs (id, scope, target_id, layer, created_at) VALUES (?, ?, ?, ?, ?)'
      )
      insertRun.run('review-1', 'chapter', 'chapter-1', 'L0', now)
      expect(() => insertRun.run(newId(), 'chapter', 'chapter-1', 'L4', now)).toThrow(/CHECK/)

      const insertIssue = fixture.sqlite.prepare<
        [string, string, string, string, string, string, string]
      >(
        'INSERT INTO review_issues (id, run_id, severity, category, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      insertIssue.run(newId(), 'review-1', 'blocker', 'consistency', '冲突', now, now)
      expect(() =>
        insertIssue.run(newId(), 'review-1', 'fatal', 'consistency', '冲突', now, now)
      ).toThrow(/CHECK/)
      expect(() =>
        insertIssue.run(newId(), 'review-1', 'blocker', 'nonsense', '冲突', now, now)
      ).toThrow(/CHECK/)

      const insertRevision = fixture.sqlite.prepare<
        [string, string, number, string, string, string, number, string]
      >(
        'INSERT INTO chapter_revisions (id, chapter_id, revision_no, content_text, source, status, word_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      // No chapters row exists, so insert the revision only after creating one.
      fixture.sqlite
        .prepare<[string, string, number, string, string, string, string]>(
          'INSERT INTO plan_items (id, level, "order", title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run('chapter-1', 'chapter', 1, '第一章', 'approved', now, now)
      fixture.sqlite
        .prepare<[string, number, string, string, string]>(
          'INSERT INTO chapters (id, "order", title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run('chapter-1', 1, '第一章', now, now)
      insertRevision.run(
        'revision-1',
        'chapter-1',
        1,
        '正文',
        'human',
        'draft',
        2,
        now
      )
      expect(
        fixture.sqlite
          .prepare<
            [string],
            { analysis_status: string; analysis_error: string | null }
          >('SELECT analysis_status, analysis_error FROM chapter_revisions WHERE id = ?')
          .get('revision-1')
      ).toEqual({ analysis_status: 'none', analysis_error: null })

      expect(() =>
        fixture.sqlite
          .prepare<[string, string]>(
            'UPDATE chapter_revisions SET analysis_status = ? WHERE id = ?'
          )
          .run('bogus', 'revision-1')
      ).toThrow(/CHECK/)
    } finally {
      dispose(fixture)
    }
  })

  it('creates the v6 revision tables with the documented columns', () => {
    const fixture = createFixture()
    try {
      expect(columnNames(fixture.sqlite, 'fact_dependencies')).toEqual([
        'id',
        'from_fact_id',
        'to_fact_id',
        'relation',
        'confidence',
        'source',
        'status',
        'created_at'
      ])
      expect(columnNames(fixture.sqlite, 'change_sets')).toEqual([
        'id',
        'scope',
        'target_id',
        'base_revision_id',
        'new_revision_id',
        'status',
        'summary',
        'created_at',
        'applied_at'
      ])
      expect(columnNames(fixture.sqlite, 'impact_items')).toEqual([
        'id',
        'change_set_id',
        'target_type',
        'target_id',
        'severity',
        'reason',
        'suggested_fix',
        'auto_fixable',
        'status',
        'created_at',
        'updated_at',
        'resolution_reason',
        'resolved_at'
      ])
      expect(columnNames(fixture.sqlite, 'impact_evidence')).toEqual([
        'id',
        'impact_item_id',
        'evidence_type',
        'evidence_id',
        'quote',
        'created_at'
      ])
      expect(columnNames(fixture.sqlite, 'consistency_exceptions')).toEqual([
        'id',
        'target_type',
        'target_id',
        'reason',
        'scope',
        'created_by',
        'created_at',
        'revoked_at'
      ])
      expect(columnNames(fixture.sqlite, 'fact_overrides')).toEqual([
        'id',
        'chapter_id',
        'revision_id',
        'target_fact_id',
        'match_key',
        'action',
        'payload_json',
        'scope',
        'reason',
        'status',
        'created_by',
        'created_at',
        'updated_at'
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('adds the documented v6 revision indexes', () => {
    const fixture = createFixture()
    try {
      expect(indexNames(fixture.sqlite)).toEqual(
        expect.arrayContaining([
          'uq_fact_dependencies_edge',
          'idx_fact_dependencies_from_fact_id',
          'idx_fact_dependencies_to_fact_id',
          'idx_impact_items_change_set_id',
          'idx_impact_items_status',
          'idx_impact_items_target',
          'idx_impact_evidence_impact_item_id',
          'idx_consistency_exceptions_target',
          'idx_consistency_exceptions_revoked_at',
          'idx_fact_overrides_chapter_id',
          'idx_fact_overrides_status',
          'idx_fact_overrides_match_key'
        ])
      )
    } finally {
      dispose(fixture)
    }
  })

  it('enforces v6 checks, defaults, and dependency uniqueness', () => {
    const fixture = createFixture()
    try {
      const now = nowIso()

      // fact_dependencies: relation/source/status/confidence checks + edge uniqueness.
      const insertDependency = fixture.sqlite.prepare<
        [string, string, string, string, number, string, string, string]
      >(
        `INSERT INTO fact_dependencies (
           id, from_fact_id, to_fact_id, relation, confidence, source, status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      insertDependency.run('dep-1', 'fact-use', 'fact-have', 'requires', 1, 'rule', 'active', now)
      expect(() =>
        insertDependency.run(
          'dep-2',
          'fact-use',
          'fact-have',
          'requires',
          0.9,
          'manual',
          'active',
          now
        )
      ).toThrow(/UNIQUE/)
      expect(() =>
        insertDependency.run('dep-3', 'fact-a', 'fact-b', 'causes', 1, 'rule', 'active', now)
      ).toThrow(/CHECK/)
      expect(() =>
        insertDependency.run('dep-4', 'fact-a', 'fact-b', 'requires', 1, 'llm', 'active', now)
      ).toThrow(/CHECK/)
      expect(() =>
        insertDependency.run('dep-5', 'fact-a', 'fact-b', 'requires', 1, 'rule', 'pending', now)
      ).toThrow(/CHECK/)
      expect(() =>
        insertDependency.run('dep-6', 'fact-a', 'fact-b', 'requires', 1.5, 'rule', 'active', now)
      ).toThrow(/CHECK/)

      // change_sets: scope/status checks and draft default.
      const insertChangeSet = fixture.sqlite.prepare<[string, string, string, string]>(
        `INSERT INTO change_sets (id, scope, target_id, created_at) VALUES (?, ?, ?, ?)`
      )
      insertChangeSet.run('cs-default', 'chapter', 'chapter-1', now)
      expect(
        fixture.sqlite
          .prepare<
            [string],
            { status: string; summary: string | null; applied_at: string | null }
          >('SELECT status, summary, applied_at FROM change_sets WHERE id = ?')
          .get('cs-default')
      ).toEqual({ status: 'draft', summary: null, applied_at: null })
      const insertChangeSetStatus = fixture.sqlite.prepare<
        [string, string, string, string, string, string]
      >(
        `INSERT INTO change_sets (id, scope, target_id, status, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      insertChangeSetStatus.run('cs-ready', 'chapter', 'chapter-1', 'ready', '摘要', now)
      expect(() =>
        insertChangeSetStatus.run('cs-bad-scope', 'scene', 'chapter-1', 'ready', '摘要', now)
      ).toThrow(/CHECK/)
      expect(() =>
        insertChangeSetStatus.run('cs-bad-status', 'chapter', 'chapter-1', 'pending', '摘要', now)
      ).toThrow(/CHECK/)

      // impact_items: auto_fixable default/checks, enum checks, resolution fields.
      const insertImpactItem = fixture.sqlite.prepare<
        [string, string, string, string, string, string, string, string]
      >(
        `INSERT INTO impact_items (
           id, change_set_id, target_type, target_id, severity, reason, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      insertImpactItem.run(
        'impact-default',
        'cs-default',
        'chapter',
        'chapter-2',
        'high',
        '需要修订',
        now,
        now
      )
      expect(
        fixture.sqlite
          .prepare<
            [string],
            {
              auto_fixable: number
              status: string
              suggested_fix: string | null
              resolution_reason: string | null
              resolved_at: string | null
            }
          >(
            `SELECT auto_fixable, status, suggested_fix, resolution_reason, resolved_at
             FROM impact_items WHERE id = ?`
          )
          .get('impact-default')
      ).toEqual({
        auto_fixable: 0,
        status: 'pending',
        suggested_fix: null,
        resolution_reason: null,
        resolved_at: null
      })
      const insertImpactItemFull = fixture.sqlite.prepare<
        [
          string,
          string,
          string,
          string,
          string,
          string,
          string,
          number,
          string,
          string,
          string,
          string | null,
          string | null
        ]
      >(
        `INSERT INTO impact_items (
           id, change_set_id, target_type, target_id, severity, reason, suggested_fix,
           auto_fixable, status, created_at, updated_at, resolution_reason, resolved_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      insertImpactItemFull.run(
        'impact-applied',
        'cs-ready',
        'chapter',
        'chapter-2',
        'medium',
        '已处理',
        '修订第 2 章',
        1,
        'applied',
        now,
        now,
        '已重新定稿',
        now
      )
      expect(() =>
        insertImpactItemFull.run(
          'impact-bad-auto',
          'cs-ready',
          'chapter',
          'chapter-2',
          'high',
          '坏值',
          '',
          2,
          'pending',
          now,
          now,
          null,
          null
        )
      ).toThrow(/CHECK/)
      expect(() =>
        insertImpactItemFull.run(
          'impact-bad-severity',
          'cs-ready',
          'chapter',
          'chapter-2',
          'info',
          '坏严重度',
          '',
          0,
          'pending',
          now,
          now,
          null,
          null
        )
      ).toThrow(/CHECK/)
      expect(() =>
        insertImpactItemFull.run(
          'impact-bad-target',
          'cs-ready',
          'scene',
          'chapter-2',
          'high',
          '坏目标',
          '',
          0,
          'pending',
          now,
          now,
          null,
          null
        )
      ).toThrow(/CHECK/)
      expect(() =>
        insertImpactItemFull.run(
          'impact-bad-status',
          'cs-ready',
          'chapter',
          'chapter-2',
          'high',
          '坏状态',
          '',
          0,
          'open',
          now,
          now,
          null,
          null
        )
      ).toThrow(/CHECK/)

      // impact_evidence: evidence_type check.
      const insertEvidence = fixture.sqlite.prepare<
        [string, string, string, string | null, string | null, string]
      >(
        `INSERT INTO impact_evidence (
           id, impact_item_id, evidence_type, evidence_id, quote, created_at
         ) VALUES (?, ?, ?, ?, ?, ?)`
      )
      for (const evidenceType of ['fact', 'chapter', 'quote']) {
        expect(() =>
          insertEvidence.run(
            `evidence-${evidenceType}`,
            'impact-default',
            evidenceType,
            evidenceType === 'quote' ? null : 'target-1',
            evidenceType === 'quote' ? '引文' : null,
            now
          )
        ).not.toThrow()
      }
      expect(() =>
        insertEvidence.run('evidence-bad', 'impact-default', 'entity', 'entity-1', null, now)
      ).toThrow(/CHECK/)

      // consistency_exceptions: target/scope/created_by checks.
      const insertException = fixture.sqlite.prepare<
        [string, string, string, string, string, string, string]
      >(
        `INSERT INTO consistency_exceptions (
           id, target_type, target_id, reason, scope, created_by, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      insertException.run('exception-1', 'issue', 'issue-1', '作者声明例外', 'chapter', 'user', now)
      expect(() =>
        insertException.run(
          'exception-bad-target',
          'review_issue',
          'issue-1',
          '理由',
          'chapter',
          'user',
          now
        )
      ).toThrow(/CHECK/)
      expect(() =>
        insertException.run(
          'exception-bad-scope',
          'issue',
          'issue-1',
          '理由',
          'project',
          'user',
          now
        )
      ).toThrow(/CHECK/)
      expect(() =>
        insertException.run(
          'exception-bad-creator',
          'issue',
          'issue-1',
          '理由',
          'chapter',
          'ai',
          now
        )
      ).toThrow(/CHECK/)

      // fact_overrides: action/scope/status/created_by checks and active default.
      const insertOverrideDefault = fixture.sqlite.prepare<
        [string, string, string, string, string | null, string, string, string, string, string]
      >(
        `INSERT INTO fact_overrides (
           id, chapter_id, match_key, action, payload_json, scope, reason, created_by,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      insertOverrideDefault.run(
        'override-default',
        'chapter-1',
        'hero|has_ability||ling shi',
        'suppress',
        null,
        'chapter',
        '重复',
        'user',
        now,
        now
      )
      expect(
        fixture.sqlite
          .prepare<
            [string],
            { status: string; revision_id: string | null; target_fact_id: string | null }
          >('SELECT status, revision_id, target_fact_id FROM fact_overrides WHERE id = ?')
          .get('override-default')
      ).toEqual({ status: 'active', revision_id: null, target_fact_id: null })
      const insertOverrideFull = fixture.sqlite.prepare<
        [
          string,
          string,
          string | null,
          string | null,
          string,
          string,
          string | null,
          string,
          string,
          string,
          string,
          string,
          string
        ]
      >(
        `INSERT INTO fact_overrides (
           id, chapter_id, revision_id, target_fact_id, match_key, action, payload_json,
           scope, reason, status, created_by, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      insertOverrideFull.run(
        'override-ai',
        'chapter-1',
        'revision-1',
        'fact-1',
        'hero|owns||sword',
        'replace',
        '{"value":"新剑"}',
        'project',
        '修正',
        'revoked',
        'ai',
        now,
        now
      )
      expect(() =>
        insertOverrideFull.run(
          'override-bad-action',
          'chapter-1',
          null,
          null,
          'key',
          'delete',
          null,
          'chapter',
          '理由',
          'active',
          'user',
          now,
          now
        )
      ).toThrow(/CHECK/)
      expect(() =>
        insertOverrideFull.run(
          'override-bad-scope',
          'chapter-1',
          null,
          null,
          'key',
          'suppress',
          null,
          'book',
          '理由',
          'active',
          'user',
          now,
          now
        )
      ).toThrow(/CHECK/)
      expect(() =>
        insertOverrideFull.run(
          'override-bad-status',
          'chapter-1',
          null,
          null,
          'key',
          'suppress',
          null,
          'chapter',
          '理由',
          'deleted',
          'user',
          now,
          now
        )
      ).toThrow(/CHECK/)
      expect(() =>
        insertOverrideFull.run(
          'override-bad-creator',
          'chapter-1',
          null,
          null,
          'key',
          'suppress',
          null,
          'chapter',
          '理由',
          'active',
          'system',
          now,
          now
        )
      ).toThrow(/CHECK/)
    } finally {
      dispose(fixture)
    }
  })

  it('creates the v7 style_profiles table with the documented columns', () => {
    const fixture = createFixture()
    try {
      expect(columnNames(fixture.sqlite, 'style_profiles')).toEqual([
        'id',
        'scope',
        'entity_id',
        'name',
        'pov',
        'tense',
        'narrative_distance',
        'tone',
        'sentence_rhythm',
        'vocabulary',
        'dialogue_style',
        'banned_phrases_json',
        'sample_text',
        'created_at',
        'updated_at'
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('adds the documented v7 quality indexes', () => {
    const fixture = createFixture()
    try {
      expect(indexNames(fixture.sqlite)).toEqual(
        expect.arrayContaining(['uq_style_profiles_project', 'idx_style_profiles_entity'])
      )
    } finally {
      dispose(fixture)
    }
  })

  it('enforces v7 style profile defaults, scope checks, and the single project profile', () => {
    const fixture = createFixture()
    try {
      const now = nowIso()
      const insertDefault = fixture.sqlite.prepare<
        [string, string, string, string]
      >(
        `INSERT INTO style_profiles (id, name, created_at, updated_at)
         VALUES (?, ?, ?, ?)`
      )
      insertDefault.run('style-default', '默认文风', now, now)
      expect(
        fixture.sqlite
          .prepare<
            [string],
            {
              scope: string
              entity_id: string | null
              pov: string | null
              banned_phrases_json: string
              sample_text: string | null
            }
          >(
            `SELECT scope, entity_id, pov, banned_phrases_json, sample_text
             FROM style_profiles WHERE id = ?`
          )
          .get('style-default')
      ).toEqual({
        scope: 'project',
        entity_id: null,
        pov: null,
        banned_phrases_json: '[]',
        sample_text: null
      })

      // Only one project-scoped profile is allowed.
      expect(() => insertDefault.run('style-second', '第二份', now, now)).toThrow(/UNIQUE/)

      const insertCharacter = fixture.sqlite.prepare<
        [string, string, string, string, string]
      >(
        `INSERT INTO style_profiles (id, scope, entity_id, name, created_at, updated_at)
         VALUES (?, 'character', ?, ?, ?, ?)`
      )
      expect(() =>
        insertCharacter.run('style-char-1', 'entity-1', '林澈口吻', now, now)
      ).not.toThrow()
      expect(() =>
        insertCharacter.run('style-char-2', 'entity-2', '旧船口吻', now, now)
      ).not.toThrow()

      expect(() =>
        fixture.sqlite
          .prepare<[string, string, string, string, string]>(
            `INSERT INTO style_profiles (id, scope, name, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?)`
          )
          .run('style-bad-scope', 'book', '坏作用域', now, now)
      ).toThrow(/CHECK/)
    } finally {
      dispose(fixture)
    }
  })

  it('mirrors the v7 style profile table in the Drizzle schema', () => {
    const fixture = createFixture()
    try {
      const now = nowIso()
      fixture.db
        .insert(styleProfiles)
        .values({
          id: 'style-1',
          scope: 'project',
          entityId: null,
          name: '冷峻克制',
          pov: '第三人称限知',
          tense: '过去时',
          narrativeDistance: '中距',
          tone: '冷峻',
          sentenceRhythm: '短句为主',
          vocabulary: '朴实',
          dialogueStyle: '简洁',
          bannedPhrasesJson: ['仿佛', '似乎'],
          sampleText: '雨停了。',
          createdAt: now,
          updatedAt: now
        })
        .run()

      expect(
        fixture.db
          .select({
            scope: styleProfiles.scope,
            name: styleProfiles.name,
            bannedPhrasesJson: styleProfiles.bannedPhrasesJson,
            sampleText: styleProfiles.sampleText
          })
          .from(styleProfiles)
          .where(eq(styleProfiles.id, 'style-1'))
          .get()
      ).toEqual({
        scope: 'project',
        name: '冷峻克制',
        bannedPhrasesJson: ['仿佛', '似乎'],
        sampleText: '雨停了。'
      })
    } finally {
      dispose(fixture)
    }
  })

  it('creates the v8 story doctor tables with the documented columns', () => {
    const fixture = createFixture()
    try {
      expect(columnNames(fixture.sqlite, 'story_doctor_runs')).toEqual([
        'id',
        'message',
        'interpretation',
        'status',
        'model',
        'prompt_version_id',
        'input_tokens',
        'output_tokens',
        'created_at',
        'resolved_at'
      ])
      expect(columnNames(fixture.sqlite, 'fact_corrections')).toEqual([
        'id',
        'run_id',
        'chapter_id',
        'action',
        'fact_id',
        'payload_json',
        'reason',
        'explanation',
        'confidence',
        'status',
        'override_id',
        'change_set_id',
        'created_at',
        'resolved_at'
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('adds the documented v8 story doctor indexes and preserves the job indexes', () => {
    const fixture = createFixture()
    try {
      expect(indexNames(fixture.sqlite)).toEqual(
        expect.arrayContaining([
          'idx_story_doctor_runs_created_at',
          'idx_fact_corrections_run_id',
          'idx_fact_corrections_status',
          'idx_jobs_status',
          'idx_jobs_type',
          'idx_jobs_created_at'
        ])
      )
      expect(indexColumns(fixture.sqlite, 'idx_story_doctor_runs_created_at')).toEqual([
        'created_at'
      ])
      expect(indexColumns(fixture.sqlite, 'idx_fact_corrections_run_id')).toEqual(['run_id'])
      expect(indexColumns(fixture.sqlite, 'idx_fact_corrections_status')).toEqual(['status'])
      expect(indexColumns(fixture.sqlite, 'idx_jobs_status')).toEqual(['status'])
      expect(indexColumns(fixture.sqlite, 'idx_jobs_type')).toEqual(['type'])
      expect(indexColumns(fixture.sqlite, 'idx_jobs_created_at')).toEqual(['created_at'])
    } finally {
      dispose(fixture)
    }
  })

  it('enforces v8 story doctor defaults, checks, foreign keys, and cascade', () => {
    const fixture = createFixture()
    try {
      const now = nowIso()
      const insertRun = fixture.sqlite.prepare<[string, string, string, string, string]>(
        `INSERT INTO story_doctor_runs (id, message, interpretation, status, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      insertRun.run('run-1', '主角不该杀死师父', '理解为修正事实', 'proposed', now)
      expect(
        fixture.sqlite
          .prepare<
            [string],
            {
              model: string | null
              prompt_version_id: string | null
              input_tokens: number
              output_tokens: number
              resolved_at: string | null
              status: string
            }
          >(
            `SELECT model, prompt_version_id, input_tokens, output_tokens, resolved_at, status
             FROM story_doctor_runs WHERE id = ?`
          )
          .get('run-1')
      ).toEqual({
        model: null,
        prompt_version_id: null,
        input_tokens: 0,
        output_tokens: 0,
        resolved_at: null,
        status: 'proposed'
      })
      for (const status of ['proposed', 'applied', 'rejected', 'undone']) {
        expect(() =>
          fixture.sqlite
            .prepare<[string, string]>('UPDATE story_doctor_runs SET status = ? WHERE id = ?')
            .run(status, 'run-1')
        ).not.toThrow()
      }
      expect(() =>
        fixture.sqlite
          .prepare<[string, string]>('UPDATE story_doctor_runs SET status = ? WHERE id = ?')
          .run('pending', 'run-1')
      ).toThrow(/CHECK/)
      expect(() => insertRun.run('run-bad', '消息', '解释', 'pending', now)).toThrow(/CHECK/)

      const insertCorrection = fixture.sqlite.prepare<
        [string, string, string, string, string, string, number, string]
      >(
        `INSERT INTO fact_corrections (
           id, run_id, chapter_id, action, reason, explanation, confidence, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      insertCorrection.run('corr-1', 'run-1', 'chapter-1', 'suppress', '重复事实', '模型解释', 0.9, now)
      expect(
        fixture.sqlite
          .prepare<
            [string],
            {
              payload_json: string
              status: string
              fact_id: string | null
              override_id: string | null
              change_set_id: string | null
              resolved_at: string | null
            }
          >(
            `SELECT payload_json, status, fact_id, override_id, change_set_id, resolved_at
             FROM fact_corrections WHERE id = ?`
          )
          .get('corr-1')
      ).toEqual({
        payload_json: '{}',
        status: 'proposed',
        fact_id: null,
        override_id: null,
        change_set_id: null,
        resolved_at: null
      })
      for (const action of ['suppress', 'replace', 'assert']) {
        expect(() =>
          insertCorrection.run(
            `corr-${action}`,
            'run-1',
            'chapter-1',
            action,
            '理由',
            '解释',
            0.5,
            now
          )
        ).not.toThrow()
      }
      for (const status of ['proposed', 'applied', 'rejected', 'undone']) {
        expect(() =>
          fixture.sqlite
            .prepare<[string, string]>('UPDATE fact_corrections SET status = ? WHERE id = ?')
            .run(status, 'corr-1')
        ).not.toThrow()
      }
      expect(() =>
        fixture.sqlite
          .prepare<[string, string]>('UPDATE fact_corrections SET status = ? WHERE id = ?')
          .run('done', 'corr-1')
      ).toThrow(/CHECK/)
      expect(() =>
        insertCorrection.run(
          'corr-bad-action',
          'run-1',
          'chapter-1',
          'delete',
          '理由',
          '解释',
          0.5,
          now
        )
      ).toThrow(/CHECK/)
      expect(() =>
        insertCorrection.run(
          'corr-bad-run',
          'missing-run',
          'chapter-1',
          'suppress',
          '理由',
          '解释',
          0.5,
          now
        )
      ).toThrow(/FOREIGN KEY/)

      // Deleting a run cascades its corrections.
      fixture.sqlite.prepare<[string]>('DELETE FROM story_doctor_runs WHERE id = ?').run('run-1')
      expect(
        fixture.sqlite
          .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM fact_corrections')
          .get()
      ).toEqual({ count: 0 })
    } finally {
      dispose(fixture)
    }
  })

  it('upgrades an existing v7 database preserving jobs rows and indexes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'novel-studio-migrations-v8-upgrade-'))
    const db = openSqlite(join(dir, 'project.db'))
    try {
      applyMigrationList(db, PROJECT_MIGRATIONS.slice(0, 7), 'project')
      const now = nowIso()
      const insertJob = db.prepare<
        [
          string,
          string,
          string | null,
          string | null,
          string,
          number,
          number,
          string | null,
          string | null,
          string | null,
          string | null,
          number,
          number,
          number | null,
          string | null,
          number,
          string,
          string | null,
          string | null
        ]
      >(
        `INSERT INTO jobs (
           id, type, target_type, target_id, status, priority, progress, input_json,
           output_json, model, prompt_version_id, input_tokens, output_tokens,
           cost_estimate, error, cancel_requested, created_at, started_at, finished_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      insertJob.run(
        'job-done',
        'review',
        'chapter',
        'chapter-1',
        'done',
        3,
        1,
        '{"scope":"all"}',
        '{"ok":true}',
        'model-a',
        'review.l1.v1',
        120,
        45,
        0.012,
        null,
        0,
        now,
        '2026-12-16T00:00:00.000Z',
        '2026-12-16T00:01:00.000Z'
      )
      insertJob.run(
        'job-running',
        'generation',
        'chapter',
        'chapter-2',
        'running',
        1,
        0.4,
        '{"chapterId":"chapter-2"}',
        null,
        'model-b',
        null,
        80,
        0,
        null,
        null,
        1,
        now,
        '2026-12-16T00:02:00.000Z',
        null
      )
      const before = db
        .prepare<[], Record<string, unknown>>('SELECT * FROM jobs ORDER BY id')
        .all()
      expect(before).toHaveLength(2)
      expect(migrationRows(db).map((row) => row.version)).toEqual([1, 2, 3, 4, 5, 6, 7])

      applyProjectMigrations(db)

      const after = db
        .prepare<[], Record<string, unknown>>('SELECT * FROM jobs ORDER BY id')
        .all()
      expect(after).toEqual(before)
      expect(migrationRows(db).map((row) => row.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
      expect(migrationRows(db)[7]).toMatchObject({ version: 8, description: 'story doctor' })
      expect(migrationRows(db)[8]).toMatchObject({ version: 9, description: 'review context trim' })
      expect(tableNames(db)).toEqual(PROJECT_TABLES)

      // Rebuilt indexes still exist and serve queries.
      expect(indexNames(db)).toEqual(
        expect.arrayContaining(['idx_jobs_status', 'idx_jobs_type', 'idx_jobs_created_at'])
      )
      expect(
        db
          .prepare<[string], { id: string }>(
            'SELECT id FROM jobs INDEXED BY idx_jobs_type WHERE type = ?'
          )
          .all('review')
      ).toEqual([{ id: 'job-done' }])
      expect(
        db
          .prepare<[string], { id: string }>(
            'SELECT id FROM jobs INDEXED BY idx_jobs_status WHERE status = ?'
          )
          .all('running')
      ).toEqual([{ id: 'job-running' }])
      expect(
        db
          .prepare<[string], { id: string }>(
            'SELECT id FROM jobs INDEXED BY idx_jobs_created_at WHERE created_at = ?'
          )
          .all(now)
      ).toHaveLength(2)
      expect(db.pragma('integrity_check', { simple: true })).toBe('ok')

      // story_doctor is accepted after the rebuild; invalid types stay rejected.
      db.prepare<[string, string, string]>(
        'INSERT INTO jobs (id, type, created_at) VALUES (?, ?, ?)'
      ).run('job-doctor', 'story_doctor', now)
      expect(db.prepare('SELECT type, status FROM jobs WHERE id = ?').get('job-doctor')).toEqual({
        type: 'story_doctor',
        status: 'queued'
      })
      expect(() =>
        db
          .prepare<[string, string, string]>(
            'INSERT INTO jobs (id, type, created_at) VALUES (?, ?, ?)'
          )
          .run('job-bad', 'doctor', now)
      ).toThrow(/CHECK/)

      // New v8 tables are writable after the upgrade.
      db.prepare<[string, string, string, string, string]>(
        `INSERT INTO story_doctor_runs (id, message, interpretation, status, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run('run-1', '消息', '解释', 'proposed', now)
      db.prepare<[string, string, string, string, string, string, number, string]>(
        `INSERT INTO fact_corrections (
           id, run_id, chapter_id, action, reason, explanation, confidence, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run('corr-1', 'run-1', 'chapter-1', 'assert', '补充', '解释', 0.8, now)
      expect(
        db.prepare('SELECT action, status FROM fact_corrections WHERE id = ?').get('corr-1')
      ).toEqual({ action: 'assert', status: 'proposed' })
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('mirrors the v8 story doctor tables in the Drizzle schema', () => {
    const fixture = createFixture()
    try {
      const now = nowIso()
      fixture.db
        .insert(storyDoctorRuns)
        .values({
          id: 'run-1',
          message: '修正主角能力',
          interpretation: '把灵视改为灵感',
          status: 'proposed',
          model: 'model-a',
          promptVersionId: 'story.doctor.v1',
          inputTokens: 300,
          outputTokens: 120,
          createdAt: now,
          resolvedAt: null
        })
        .run()
      fixture.db
        .insert(factCorrections)
        .values({
          id: 'corr-1',
          runId: 'run-1',
          chapterId: 'chapter-1',
          action: 'replace',
          factId: 'fact-1',
          payloadJson: '{"patch":{"value":"灵感"}}',
          reason: '统一能力名',
          explanation: '前后文使用不同能力名',
          confidence: 0.92,
          status: 'proposed',
          overrideId: null,
          changeSetId: null,
          createdAt: now,
          resolvedAt: null
        })
        .run()

      expect(
        fixture.db
          .select({
            status: storyDoctorRuns.status,
            inputTokens: storyDoctorRuns.inputTokens,
            promptVersionId: storyDoctorRuns.promptVersionId
          })
          .from(storyDoctorRuns)
          .where(eq(storyDoctorRuns.id, 'run-1'))
          .get()
      ).toEqual({ status: 'proposed', inputTokens: 300, promptVersionId: 'story.doctor.v1' })
      expect(
        fixture.db
          .select({
            action: factCorrections.action,
            payloadJson: factCorrections.payloadJson,
            confidence: factCorrections.confidence
          })
          .from(factCorrections)
          .where(eq(factCorrections.id, 'corr-1'))
          .get()
      ).toEqual({
        action: 'replace',
        payloadJson: '{"patch":{"value":"灵感"}}',
        confidence: 0.92
      })
    } finally {
      dispose(fixture)
    }
  })

  it('migrates v1 to v9 with chapter, volume, revision, summary, and consistency tables', () => {
    const dir = mkdtempSync(join(tmpdir(), 'novel-studio-migrations-v2-'))
    const db = openSqlite(join(dir, 'project.db'))
    try {
      applyProjectMigrations(db)
      const tables = db
        .prepare<[], { name: string }>(
          "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
        )
        .all()
        .map((row) => row.name)
      expect(tables).toEqual(
        expect.arrayContaining([
          'volumes',
          'chapters',
          'chapter_revisions',
          'summaries',
          'plan_items',
          'facts',
          'knowledge',
          'events',
          'foreshadows',
          'review_issues',
          'schema_migrations'
        ])
      )
      expect(
        db
          .prepare<[], { version: number }>(
            'SELECT MAX(version) AS version FROM schema_migrations'
          )
          .get()
      ).toEqual({ version: 9 })
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('upgrades an existing v1 database without losing data', () => {
    const dir = mkdtempSync(join(tmpdir(), 'novel-studio-migrations-upgrade-'))
    const db = openSqlite(join(dir, 'project.db'))
    try {
      applyMigrationList(db, [PROJECT_MIGRATIONS[0]!], 'project')
      const now = nowIso()
      db.prepare<[string, string, string, string]>(
        'INSERT INTO project (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)'
      ).run('project-1', '旧项目', now, now)
      db.prepare<[string, string, string, string, string, string]>(
        'INSERT INTO entities (id, type, name, aliases_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run('entity-1', 'character', '林澈', '[]', now, now)
      db.prepare<[string, string, number, string, string, string, string]>(
        'INSERT INTO plan_items (id, level, "order", title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run('plan-1', 'chapter', 1, '第一章 雨夜', 'approved', now, now)

      applyProjectMigrations(db)

      expect(db.prepare('SELECT title FROM project WHERE id = ?').get('project-1')).toEqual({
        title: '旧项目'
      })
      expect(db.prepare('SELECT name FROM entities WHERE id = ?').get('entity-1')).toEqual({
        name: '林澈'
      })
      expect(
        db.prepare('SELECT title, status FROM plan_items WHERE id = ?').get('plan-1')
      ).toEqual({ title: '第一章 雨夜', status: 'approved' })
      expect(
        db
          .prepare<[], { version: number }>(
            'SELECT MAX(version) AS version FROM schema_migrations'
          )
          .get()
      ).toEqual({ version: 9 })
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('upgrades an existing v2 database to v9 without losing data', () => {
    const dir = mkdtempSync(join(tmpdir(), 'novel-studio-migrations-v3-upgrade-'))
    const db = openSqlite(join(dir, 'project.db'))
    try {
      applyMigrationList(db, [PROJECT_MIGRATIONS[0]!, PROJECT_MIGRATIONS[1]!], 'project')
      const now = nowIso()
      db.prepare<[string, string, string, string]>(
        'INSERT INTO project (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)'
      ).run('project-1', '旧项目', now, now)
      db.prepare<[string, string, number, string, string, string, string]>(
        'INSERT INTO plan_items (id, level, "order", title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run('chapter-1', 'chapter', 1, '第一章 雨夜', 'approved', now, now)
      db.prepare<[string, number, string, string, string]>(
        'INSERT INTO chapters (id, "order", title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
      ).run('chapter-1', 1, '第一章 雨夜', now, now)
      db.prepare<[string, string, number, string, string, string, number, string]>(
        'INSERT INTO chapter_revisions (id, chapter_id, revision_no, content_text, source, status, word_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run('revision-1', 'chapter-1', 1, '旧正文。', 'human', 'canon', 4, now)

      applyProjectMigrations(db)

      expect(tableNames(db)).toEqual(PROJECT_TABLES)
      expect(db.prepare('SELECT title FROM project WHERE id = ?').get('project-1')).toEqual({
        title: '旧项目'
      })
      expect(
        db.prepare('SELECT content_text, status FROM chapter_revisions WHERE id = ?').get(
          'revision-1'
        )
      ).toEqual({ content_text: '旧正文。', status: 'canon' })
      expect(
        db
          .prepare<
            [string],
            { analysis_status: string; analysis_error: string | null }
          >('SELECT analysis_status, analysis_error FROM chapter_revisions WHERE id = ?')
          .get('revision-1')
      ).toEqual({ analysis_status: 'none', analysis_error: null })
      expect(
        db
          .prepare<[], { version: number }>(
            'SELECT MAX(version) AS version FROM schema_migrations'
          )
          .get()
      ).toEqual({ version: 9 })
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('upgrades an existing v3 database to v9 without losing data', () => {
    const dir = mkdtempSync(join(tmpdir(), 'novel-studio-migrations-v4-upgrade-'))
    const db = openSqlite(join(dir, 'project.db'))
    try {
      applyMigrationList(db, PROJECT_MIGRATIONS.slice(0, 3), 'project')
      const now = nowIso()
      db.prepare<[string, string, number, string, string, string, string]>(
        'INSERT INTO plan_items (id, level, "order", title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run('chapter-1', 'chapter', 1, '第一章 雨夜', 'approved', now, now)
      db.prepare<[string, number, string, string, string]>(
        'INSERT INTO chapters (id, "order", title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
      ).run('chapter-1', 1, '第一章 雨夜', now, now)
      db.prepare<[string, string, number, string, string, string, number, string]>(
        'INSERT INTO chapter_revisions (id, chapter_id, revision_no, content_text, source, status, word_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run('revision-1', 'chapter-1', 1, '旧正文。', 'human', 'draft', 4, now)
      db.prepare<[string, string, string, string, string, string]>(
        'INSERT INTO review_runs (id, scope, target_id, layer, status, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run('run-1', 'chapter', 'chapter-1', 'L0', 'done', now)
      db.prepare<[string, string, string, string, string, string, string, string]>(
        'INSERT INTO review_issues (id, run_id, severity, category, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run('issue-1', 'run-1', 'blocker', 'consistency', '冲突', 'open', now, now)

      applyProjectMigrations(db)

      expect(migrationRows(db).map((row) => row.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
      expect(
        db
          .prepare<
            [string],
            { content_text: string; status: string; context_json: string | null }
          >('SELECT content_text, status, context_json FROM chapter_revisions WHERE id = ?')
          .get('revision-1')
      ).toEqual({ content_text: '旧正文。', status: 'draft', context_json: null })
      expect(
        db
          .prepare<[string], { title: string; resolution_reason: string | null }>(
            'SELECT title, resolution_reason FROM review_issues WHERE id = ?'
          )
          .get('issue-1')
      ).toEqual({ title: '冲突', resolution_reason: null })
      // The v5 prompt version column is appended and stays null for older runs.
      expect(
        db
          .prepare<[string], { prompt_version_id: string | null }>(
            'SELECT prompt_version_id FROM review_runs WHERE id = ?'
          )
          .get('run-1')
      ).toEqual({ prompt_version_id: null })
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('upgrades an existing v5 database to v9 without losing data', () => {
    const dir = mkdtempSync(join(tmpdir(), 'novel-studio-migrations-v6-upgrade-'))
    const db = openSqlite(join(dir, 'project.db'))
    try {
      applyMigrationList(db, PROJECT_MIGRATIONS.slice(0, 5), 'project')
      const now = nowIso()
      db.prepare<[string, string, string, string]>(
        'INSERT INTO project (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)'
      ).run('project-1', '旧项目', now, now)
      db.prepare<[string, string, string, string, string, string]>(
        'INSERT INTO entities (id, type, name, aliases_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run('entity-1', 'character', '林澈', '[]', now, now)
      db.prepare<[string, string, number, string, string, string, string]>(
        'INSERT INTO plan_items (id, level, "order", title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run('chapter-1', 'chapter', 1, '第一章 雨夜', 'approved', now, now)
      db.prepare<[string, number, string, string, string]>(
        'INSERT INTO chapters (id, "order", title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
      ).run('chapter-1', 1, '第一章 雨夜', now, now)
      db.prepare<[string, string, number, string, string, string, number, string]>(
        'INSERT INTO chapter_revisions (id, chapter_id, revision_no, content_text, source, status, word_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run('revision-1', 'chapter-1', 1, '旧正文。', 'human', 'canon', 4, now)
      db.prepare<[string, string, number, string, string]>(
        'INSERT INTO facts (id, predicate, confidence, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
      ).run('fact-1', 'alive', 1, now, now)
      db.prepare<[string, string, string, string, string, string, string]>(
        'INSERT INTO review_runs (id, scope, target_id, layer, status, prompt_version_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run('run-1', 'chapter', 'chapter-1', 'L1', 'done', 'chapter.reviewL1.v1', now)
      db.prepare<[string, string, string, string, string, string, string, string, string]>(
        'INSERT INTO review_issues (id, run_id, severity, category, title, status, resolution_reason, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run('issue-1', 'run-1', 'high', 'pacing', '节奏偏慢', 'dismissed', '接受现状', now, now)

      expect(migrationRows(db).map((row) => row.version)).toEqual([1, 2, 3, 4, 5])
      applyProjectMigrations(db)

      const rows = migrationRows(db)
      expect(rows.map((row) => row.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
      expect(rows[5]).toMatchObject({ version: 6, description: 'revision' })
      expect(rows[6]).toMatchObject({ version: 7, description: 'quality' })
      expect(rows[7]).toMatchObject({ version: 8, description: 'story doctor' })
      expect(rows[8]).toMatchObject({ version: 9, description: 'review context trim' })
      expect(tableNames(db)).toEqual(PROJECT_TABLES)
      for (const table of V6_REVISION_TABLES) {
        expect(
          db.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`).get()
        ).toEqual({ count: 0 })
      }
      for (const table of V7_QUALITY_TABLES) {
        expect(
          db.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`).get()
        ).toEqual({ count: 0 })
      }
      for (const table of V8_STORY_DOCTOR_TABLES) {
        expect(
          db.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`).get()
        ).toEqual({ count: 0 })
      }

      expect(db.prepare('SELECT title FROM project WHERE id = ?').get('project-1')).toEqual({
        title: '旧项目'
      })
      expect(
        db.prepare('SELECT content_text, status FROM chapter_revisions WHERE id = ?').get(
          'revision-1'
        )
      ).toEqual({ content_text: '旧正文。', status: 'canon' })
      expect(db.prepare('SELECT predicate, status FROM facts WHERE id = ?').get('fact-1')).toEqual(
        { predicate: 'alive', status: 'active' }
      )
      expect(
        db
          .prepare<[string], { prompt_version_id: string | null }>(
            'SELECT prompt_version_id FROM review_runs WHERE id = ?'
          )
          .get('run-1')
      ).toEqual({ prompt_version_id: 'chapter.reviewL1.v1' })
      expect(
        db
          .prepare<[string], { title: string; resolution_reason: string | null }>(
            'SELECT title, resolution_reason FROM review_issues WHERE id = ?'
          )
          .get('issue-1')
      ).toEqual({ title: '节奏偏慢', resolution_reason: '接受现状' })

      // New v6 tables are writable after the upgrade.
      db.prepare<[string, string, string, string, string, string]>(
        'INSERT INTO change_sets (id, scope, target_id, status, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run('cs-1', 'chapter', 'chapter-1', 'ready', '升级后的变更', now)
      expect(
        db.prepare('SELECT status, summary FROM change_sets WHERE id = ?').get('cs-1')
      ).toEqual({ status: 'ready', summary: '升级后的变更' })

      // New v7 tables are writable after the upgrade.
      db.prepare<[string, string, string, string]>(
        'INSERT INTO style_profiles (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)'
      ).run('style-1', '升级后的文风', now, now)
      expect(
        db.prepare('SELECT scope, name FROM style_profiles WHERE id = ?').get('style-1')
      ).toEqual({ scope: 'project', name: '升级后的文风' })

      // New v8 tables are writable and jobs accept story_doctor after the upgrade.
      db.prepare<[string, string, string, string, string]>(
        `INSERT INTO story_doctor_runs (id, message, interpretation, status, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run('run-1', '升级后的消息', '升级后的解读', 'proposed', now)
      db.prepare<[string, string, string, string, string, string, number, string]>(
        `INSERT INTO fact_corrections (
           id, run_id, chapter_id, action, reason, explanation, confidence, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run('corr-1', 'run-1', 'chapter-1', 'assert', '补充', '解释', 0.8, now)
      expect(
        db.prepare('SELECT action, status FROM fact_corrections WHERE id = ?').get('corr-1')
      ).toEqual({ action: 'assert', status: 'proposed' })
      db.prepare<[string, string, string]>(
        'INSERT INTO jobs (id, type, created_at) VALUES (?, ?, ?)'
      ).run('job-doctor', 'story_doctor', now)
      expect(db.prepare('SELECT type FROM jobs WHERE id = ?').get('job-doctor')).toEqual({
        type: 'story_doctor'
      })
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses a project database written by a newer schema', () => {
    const dir = mkdtempSync(join(tmpdir(), 'novel-studio-migrations-too-new-'))
    const db = openSqlite(join(dir, 'project.db'))
    try {
      applyProjectMigrations(db)
      db.prepare<[number, string, string]>(
        'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
      ).run(10, 'future', nowIso())

      let error: unknown
      try {
        applyProjectMigrations(db)
      } catch (caught) {
        error = caught
      }

      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('SCHEMA_TOO_NEW')
      expect((error as AppError).message).toContain('版本 10')
      expect(migrationRows(db).map((row) => row.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('mirrors context_json, resolution_reason, and prompt_version_id in the Drizzle schema', () => {
    const fixture = createFixture()
    try {
      const now = nowIso()
      fixture.sqlite
        .prepare<[string, string, number, string, string, string, string]>(
          'INSERT INTO plan_items (id, level, "order", title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run('chapter-1', 'chapter', 1, '第一章 雨夜', 'approved', now, now)
      fixture.sqlite
        .prepare<[string, number, string, string, string]>(
          'INSERT INTO chapters (id, "order", title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run('chapter-1', 1, '第一章 雨夜', now, now)

      fixture.db
        .insert(chapterRevisions)
        .values({
          id: 'revision-1',
          chapterId: 'chapter-1',
          revisionNo: 1,
          contentText: '正文',
          source: 'human',
          wordCount: 2,
          contextJson: '{"sections":[]}',
          createdAt: now
        })
        .run()
      fixture.db
        .insert(reviewRuns)
        .values({
          id: 'run-1',
          scope: 'chapter',
          targetId: 'chapter-1',
          layer: 'L1',
          status: 'done',
          promptVersionId: 'chapter.reviewL1.v1',
          createdAt: now
        })
        .run()
      fixture.db
        .insert(reviewIssues)
        .values({
          id: 'issue-1',
          runId: 'run-1',
          severity: 'high',
          category: 'pacing',
          title: '节奏偏慢',
          status: 'dismissed',
          resolutionReason: '接受现状',
          createdAt: now,
          updatedAt: now
        })
        .run()

      expect(
        fixture.db
          .select({ contextJson: chapterRevisions.contextJson })
          .from(chapterRevisions)
          .where(eq(chapterRevisions.id, 'revision-1'))
          .get()
      ).toEqual({ contextJson: '{"sections":[]}' })
      expect(
        fixture.db
          .select({ resolutionReason: reviewIssues.resolutionReason })
          .from(reviewIssues)
          .where(eq(reviewIssues.id, 'issue-1'))
          .get()
      ).toEqual({ resolutionReason: '接受现状' })
      expect(
        fixture.db
          .select({ promptVersionId: reviewRuns.promptVersionId })
          .from(reviewRuns)
          .where(eq(reviewRuns.id, 'run-1'))
          .get()
      ).toEqual({ promptVersionId: 'chapter.reviewL1.v1' })
    } finally {
      dispose(fixture)
    }
  })

  it('mirrors the v6 revision tables in the Drizzle schema', () => {
    const fixture = createFixture()
    try {
      const now = nowIso()
      fixture.db
        .insert(factDependencies)
        .values({
          id: 'dep-1',
          fromFactId: 'fact-use',
          toFactId: 'fact-have',
          relation: 'requires',
          confidence: 1,
          source: 'rule',
          status: 'active',
          createdAt: now
        })
        .run()
      fixture.db
        .insert(changeSets)
        .values({
          id: 'cs-1',
          scope: 'chapter',
          targetId: 'chapter-1',
          baseRevisionId: 'revision-old',
          newRevisionId: 'revision-new',
          status: 'ready',
          summary: '第一章修订',
          createdAt: now,
          appliedAt: null
        })
        .run()
      fixture.db
        .insert(impactItems)
        .values({
          id: 'impact-1',
          changeSetId: 'cs-1',
          targetType: 'chapter',
          targetId: 'chapter-2',
          severity: 'high',
          reason: '下游章节仍依赖已移除事实',
          suggestedFix: '修订第 2 章',
          autoFixable: true,
          status: 'pending',
          createdAt: now,
          updatedAt: now,
          resolutionReason: null,
          resolvedAt: null
        })
        .run()
      fixture.db
        .insert(impactEvidence)
        .values({
          id: 'evidence-1',
          impactItemId: 'impact-1',
          evidenceType: 'fact',
          evidenceId: 'fact-1',
          quote: '林澈觉醒了灵视。',
          createdAt: now
        })
        .run()
      fixture.db
        .insert(consistencyExceptions)
        .values({
          id: 'exception-1',
          targetType: 'issue',
          targetId: 'issue-1',
          reason: '作者有意保留',
          scope: 'book',
          createdBy: 'user',
          createdAt: now,
          revokedAt: null
        })
        .run()
      fixture.db
        .insert(factOverrides)
        .values({
          id: 'override-1',
          chapterId: 'chapter-1',
          revisionId: null,
          targetFactId: 'fact-1',
          matchKey: 'entity-1|has_ability|entity-2|',
          action: 'replace',
          payloadJson: { value: '新视' },
          scope: 'chapter',
          reason: '修正事实',
          status: 'active',
          createdBy: 'user',
          createdAt: now,
          updatedAt: now
        })
        .run()

      expect(
        fixture.db
          .select({ autoFixable: impactItems.autoFixable, status: impactItems.status })
          .from(impactItems)
          .where(eq(impactItems.id, 'impact-1'))
          .get()
      ).toEqual({ autoFixable: true, status: 'pending' })
      expect(
        fixture.db
          .select({ evidenceType: impactEvidence.evidenceType, quote: impactEvidence.quote })
          .from(impactEvidence)
          .where(eq(impactEvidence.id, 'evidence-1'))
          .get()
      ).toEqual({ evidenceType: 'fact', quote: '林澈觉醒了灵视。' })
      expect(
        fixture.db
          .select({ status: factDependencies.status, confidence: factDependencies.confidence })
          .from(factDependencies)
          .where(eq(factDependencies.id, 'dep-1'))
          .get()
      ).toEqual({ status: 'active', confidence: 1 })
      expect(
        fixture.db
          .select({ status: changeSets.status, appliedAt: changeSets.appliedAt })
          .from(changeSets)
          .where(eq(changeSets.id, 'cs-1'))
          .get()
      ).toEqual({ status: 'ready', appliedAt: null })
      expect(
        fixture.db
          .select({
            scope: consistencyExceptions.scope,
            revokedAt: consistencyExceptions.revokedAt
          })
          .from(consistencyExceptions)
          .where(eq(consistencyExceptions.id, 'exception-1'))
          .get()
      ).toEqual({ scope: 'book', revokedAt: null })
      expect(
        fixture.db
          .select({ action: factOverrides.action, payloadJson: factOverrides.payloadJson })
          .from(factOverrides)
          .where(eq(factOverrides.id, 'override-1'))
          .get()
      ).toEqual({ action: 'replace', payloadJson: { value: '新视' } })
    } finally {
      dispose(fixture)
    }
  })

  it('is idempotent when applied twice', () => {
    const fixture = createFixture()
    try {
      fixture.db
        .insert(entities)
        .values({
          id: newId(),
          type: 'character',
          name: '林澈',
          aliasesJson: [],
          createdAt: nowIso(),
          updatedAt: nowIso()
        })
        .run()

      expect(() => applyProjectMigrations(fixture.sqlite)).not.toThrow()
      expect(migrationRows(fixture.sqlite).map((row) => row.version)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9
      ])
      expect(tableNames(fixture.sqlite)).toEqual(PROJECT_TABLES)
      expect(fixture.db.select().from(entities).all()).toHaveLength(1)
    } finally {
      dispose(fixture)
    }
  })

  it('stores the project single row with every §3.2 column', () => {
    const fixture = createFixture()
    try {
      const columns = fixture.sqlite
        .prepare<[], { name: string }>('PRAGMA table_info(project)')
        .all()
        .map((row) => row.name)

      expect(columns).toEqual([
        'id',
        'title',
        'genre',
        'seed_text',
        'premise',
        'target_length',
        'language',
        'permission_mode',
        'review_preset',
        'default_provider_id',
        'ai_settings_json',
        'story_contract_json',
        'planning_horizon_json',
        'style_profile_id',
        'ledger_version',
        'created_at',
        'updated_at'
      ])

      const now = nowIso()
      fixture.db
        .insert(project)
        .values({
          id: newId(),
          title: '星海拾荒者',
          seedText: '在废土上捡到一颗星的少年',
          genre: '科幻',
          ledgerVersion: 3,
          createdAt: now,
          updatedAt: now
        })
        .run()

      const rows = fixture.db.select().from(project).all()
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        title: '星海拾荒者',
        seedText: '在废土上捡到一颗星的少年',
        genre: '科幻',
        ledgerVersion: 3,
        language: 'zh-CN',
        permissionMode: 'director',
        reviewPreset: 'standard'
      })
    } finally {
      dispose(fixture)
    }
  })

  it('leaves the single-project-row invariant to the app, not the DB', () => {
    const fixture = createFixture()
    try {
      const now = nowIso()
      fixture.db
        .insert(project)
        .values({ id: newId(), title: '项目 A', createdAt: now, updatedAt: now })
        .run()
      // Task 5 owns the one-row invariant. There is deliberately no CHECK,
      // trigger, or UNIQUE constraint on this table beyond the primary key.
      fixture.db
        .insert(project)
        .values({ id: newId(), title: '项目 B', createdAt: now, updatedAt: now })
        .run()

      expect(fixture.db.select().from(project).all()).toHaveLength(2)
    } finally {
      dispose(fixture)
    }
  })

  it('creates jobs with the documented columns', () => {
    const fixture = createFixture()
    try {
      const columns = fixture.sqlite
        .prepare<[], { name: string }>('PRAGMA table_info(jobs)')
        .all()
        .map((row) => row.name)

      expect(columns).toEqual([
        'id',
        'type',
        'target_type',
        'target_id',
        'status',
        'priority',
        'progress',
        'input_json',
        'output_json',
        'model',
        'prompt_version_id',
        'input_tokens',
        'output_tokens',
        'cost_estimate',
        'error',
        'cancel_requested',
        'created_at',
        'started_at',
        'finished_at'
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('cascades entity_aliases and bible_entries when an entity is deleted', () => {
    const fixture = createFixture()
    try {
      expect(fixture.sqlite.pragma('foreign_keys', { simple: true })).toBe(1)

      const entityId = newId()
      const now = nowIso()
      fixture.db
        .insert(entities)
        .values({
          id: entityId,
          type: 'character',
          name: '林澈',
          aliasesJson: ['阿澈'],
          createdAt: now,
          updatedAt: now
        })
        .run()
      fixture.db
        .insert(entityAliases)
        .values({
          id: newId(),
          entityId,
          alias: '阿澈',
          kind: 'name',
          createdAt: now
        })
        .run()
      fixture.db
        .insert(bibleEntries)
        .values({
          id: newId(),
          entityId,
          kind: 'trait',
          title: '性格',
          content: '谨慎但有好奇心',
          source: 'human',
          createdAt: now,
          updatedAt: now
        })
        .run()

      fixture.db.delete(entities).where(eq(entities.id, entityId)).run()

      expect(fixture.db.select().from(entityAliases).all()).toEqual([])
      expect(fixture.db.select().from(bibleEntries).all()).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('keeps forward-compatible plan references and cascades plan revisions', () => {
    const fixture = createFixture()
    try {
      const columns = fixture.sqlite
        .prepare<[], { name: string }>('PRAGMA table_info(plan_items)')
        .all()
        .map((row) => row.name)
      expect(columns).toEqual(
        expect.arrayContaining(['parent_id', 'arc_id', 'volume_id', 'chapter_id', 'order'])
      )

      // Only the self-FK exists; deferred arcs/volumes/chapters have no FK.
      const foreignKeys = fixture.sqlite
        .prepare<[], { table: string; from: string; on_delete: string }>(
          'PRAGMA foreign_key_list(plan_items)'
        )
        .all()
      expect(foreignKeys).toEqual([
        expect.objectContaining({ table: 'plan_items', from: 'parent_id', on_delete: 'CASCADE' })
      ])

      const planItemId = newId()
      const now = nowIso()
      fixture.db
        .insert(planItems)
        .values({
          id: planItemId,
          level: 'chapter',
          arcId: 'future-arc',
          volumeId: 'future-volume',
          chapterId: 'future-chapter',
          order: 1,
          title: '第一章',
          createdAt: now,
          updatedAt: now
        })
        .run()
      fixture.db
        .insert(planRevisions)
        .values({
          id: newId(),
          planItemId,
          version: 1,
          contentJson: '{"title":"第一章"}',
          status: 'proposed',
          createdBy: 'user',
          createdAt: now
        })
        .run()

      fixture.db.delete(planItems).where(eq(planItems.id, planItemId)).run()
      expect(fixture.db.select().from(planRevisions).all()).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('enforces enum CHECKs and one alias per entity', () => {
    const fixture = createFixture()
    try {
      const now = nowIso()
      const entityId = newId()
      const insertEntity = fixture.sqlite.prepare<[string, string, string, string, string]>(
        'INSERT INTO entities (id, type, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
      )
      expect(() => insertEntity.run(newId(), 'dragon', '非法类型', now, now)).toThrow(/CHECK/)

      fixture.db
        .insert(entities)
        .values({
          id: entityId,
          type: 'character',
          name: '林澈',
          aliasesJson: [],
          createdAt: now,
          updatedAt: now
        })
        .run()

      const insertAlias = fixture.sqlite.prepare<[string, string, string, string, string]>(
        'INSERT INTO entity_aliases (id, entity_id, alias, kind, created_at) VALUES (?, ?, ?, ?, ?)'
      )
      insertAlias.run(newId(), entityId, '阿澈', 'nickname', now)
      expect(() => insertAlias.run(newId(), entityId, '阿澈', 'name', now)).toThrow(/UNIQUE/)
    } finally {
      dispose(fixture)
    }
  })

  it('applyMigrationList applies inline bundled migrations atomically', () => {
    const fixture = createFixture()
    try {
      const apply = (version: number, sql: string): void =>
        applyMigrationList(
          fixture.sqlite,
          [{ version, description: 'test', sql, name: `${String(version).padStart(3, '0')}_test.sql` }],
          'project'
        )

      apply(10, 'CREATE TABLE bundled_ok (id TEXT PRIMARY KEY);')
      expect(tableNames(fixture.sqlite)).toContain('bundled_ok')

      expect(() =>
        apply(
          11,
          'CREATE TABLE bundled_bad (id TEXT PRIMARY KEY); INSERT INTO missing (id) VALUES (1);'
        )
      ).toThrow(/011_test\.sql/)
      expect(tableNames(fixture.sqlite)).not.toContain('bundled_bad')
      expect(migrationRows(fixture.sqlite).map((row) => row.version)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10
      ])
    } finally {
      dispose(fixture)
    }
  })
})
