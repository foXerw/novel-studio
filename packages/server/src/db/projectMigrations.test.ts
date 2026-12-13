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
  chapterRevisions,
  entities,
  entityAliases,
  planItems,
  planRevisions,
  project,
  reviewIssues,
  reviewRuns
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
  'chapter_revisions',
  'chapters',
  'entities',
  'entity_aliases',
  'events',
  'extraction_runs',
  'fact_candidates',
  'fact_reveals',
  'facts',
  'foreshadow_links',
  'foreshadows',
  'jobs',
  'knowledge',
  'plan_items',
  'plan_revisions',
  'project',
  'review_issues',
  'review_runs',
  'schema_migrations',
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

function columnNames(db: SqliteDatabase, table: string): string[] {
  return db
    .prepare<[], { name: string }>(`PRAGMA table_info(${table})`)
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
  it('creates exactly the v5 project tables from bundled SQL', () => {
    const fixture = createFixture()
    try {
      expect(tableNames(fixture.sqlite)).toEqual(PROJECT_TABLES)
      expect(tableNames(fixture.sqlite)).toEqual(expect.arrayContaining(V3_CONSISTENCY_TABLES))

      // The migration SQL is imported as a string by Vite (`?raw`), not read from
      // a filesystem path that would be missing under electron-vite's `out/`.
      expect(PROJECT_MIGRATIONS).toHaveLength(5)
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

      const rows = migrationRows(fixture.sqlite)
      expect(rows).toHaveLength(5)
      expect(rows[0]).toMatchObject({ version: 1, description: 'init' })
      expect(rows[1]).toMatchObject({ version: 2, description: 'chapters' })
      expect(rows[2]).toMatchObject({ version: 3, description: 'consistency' })
      expect(rows[3]).toMatchObject({ version: 4, description: 'review' })
      expect(rows[4]).toMatchObject({ version: 5, description: 'review prompt version' })
      expect(Number.isFinite(Date.parse(rows[0]!.applied_at))).toBe(true)
      expect(Number.isFinite(Date.parse(rows[1]!.applied_at))).toBe(true)
      expect(Number.isFinite(Date.parse(rows[2]!.applied_at))).toBe(true)
      expect(Number.isFinite(Date.parse(rows[3]!.applied_at))).toBe(true)
      expect(Number.isFinite(Date.parse(rows[4]!.applied_at))).toBe(true)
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
        'prompt_version_id'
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

  it('migrates v1 to v5 with chapter, volume, revision, summary, and consistency tables', () => {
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
      ).toEqual({ version: 5 })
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
      ).toEqual({ version: 5 })
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('upgrades an existing v2 database to v5 without losing data', () => {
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
      ).toEqual({ version: 5 })
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('upgrades an existing v3 database to v5 without losing data', () => {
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

      expect(migrationRows(db).map((row) => row.version)).toEqual([1, 2, 3, 4, 5])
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

  it('refuses a project database written by a newer schema', () => {
    const dir = mkdtempSync(join(tmpdir(), 'novel-studio-migrations-too-new-'))
    const db = openSqlite(join(dir, 'project.db'))
    try {
      applyProjectMigrations(db)
      db.prepare<[number, string, string]>(
        'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
      ).run(6, 'future', nowIso())

      let error: unknown
      try {
        applyProjectMigrations(db)
      } catch (caught) {
        error = caught
      }

      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('SCHEMA_TOO_NEW')
      expect((error as AppError).message).toContain('版本 6')
      expect(migrationRows(db).map((row) => row.version)).toEqual([1, 2, 3, 4, 5, 6])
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
      expect(migrationRows(fixture.sqlite).map((row) => row.version)).toEqual([1, 2, 3, 4, 5])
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

      apply(6, 'CREATE TABLE bundled_ok (id TEXT PRIMARY KEY);')
      expect(tableNames(fixture.sqlite)).toContain('bundled_ok')

      expect(() =>
        apply(7, 'CREATE TABLE bundled_bad (id TEXT PRIMARY KEY); INSERT INTO missing (id) VALUES (1);')
      ).toThrow(/007_test\.sql/)
      expect(tableNames(fixture.sqlite)).not.toContain('bundled_bad')
      expect(migrationRows(fixture.sqlite).map((row) => row.version)).toEqual([
        1, 2, 3, 4, 5, 6
      ])
    } finally {
      dispose(fixture)
    }
  })
})
