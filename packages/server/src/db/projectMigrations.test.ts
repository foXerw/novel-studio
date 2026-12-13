import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { eq } from 'drizzle-orm'
import { newId, nowIso } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { applyMigrationList } from './migrate'
import { PROJECT_MIGRATIONS, applyProjectMigrations } from './projectMigrations'
import {
  bibleEntries,
  entities,
  entityAliases,
  planItems,
  planRevisions,
  project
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

const M2_PROJECT_TABLES = [
  'anchors',
  'audit_log',
  'bible_entries',
  'chapter_revisions',
  'chapters',
  'entities',
  'entity_aliases',
  'jobs',
  'plan_items',
  'plan_revisions',
  'project',
  'schema_migrations',
  'summaries',
  'volumes'
]

describe('applyProjectMigrations', () => {
  it('creates exactly the M2 project tables from bundled SQL', () => {
    const fixture = createFixture()
    try {
      expect(tableNames(fixture.sqlite)).toEqual(M2_PROJECT_TABLES)

      // The migration SQL is imported as a string by Vite (`?raw`), not read from
      // a filesystem path that would be missing under electron-vite's `out/`.
      expect(PROJECT_MIGRATIONS).toHaveLength(2)
      expect(PROJECT_MIGRATIONS[0]!.sql).toContain('CREATE TABLE entities')
      expect(PROJECT_MIGRATIONS[0]!.sql).toContain('CREATE TABLE jobs')
      expect(PROJECT_MIGRATIONS[0]!.sql).not.toContain('CREATE TABLE chapters')
      expect(PROJECT_MIGRATIONS[1]).toMatchObject({
        version: 2,
        description: 'chapters',
        name: '002_chapters.sql'
      })
      expect(PROJECT_MIGRATIONS[1]!.sql).toContain('CREATE TABLE chapters')

      const rows = migrationRows(fixture.sqlite)
      expect(rows).toHaveLength(2)
      expect(rows[0]).toMatchObject({ version: 1, description: 'init' })
      expect(rows[1]).toMatchObject({ version: 2, description: 'chapters' })
      expect(Number.isFinite(Date.parse(rows[0]!.applied_at))).toBe(true)
      expect(Number.isFinite(Date.parse(rows[1]!.applied_at))).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('migrates v1 to v2 with chapter, volume, revision, and summary tables', () => {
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
          'schema_migrations'
        ])
      )
      expect(
        db
          .prepare<[], { version: number }>(
            'SELECT MAX(version) AS version FROM schema_migrations'
          )
          .get()
      ).toEqual({ version: 2 })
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
      ).toEqual({ version: 2 })
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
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
      expect(migrationRows(fixture.sqlite).map((row) => row.version)).toEqual([1, 2])
      expect(tableNames(fixture.sqlite)).toEqual(M2_PROJECT_TABLES)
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

      apply(3, 'CREATE TABLE bundled_ok (id TEXT PRIMARY KEY);')
      expect(tableNames(fixture.sqlite)).toContain('bundled_ok')

      expect(() =>
        apply(4, 'CREATE TABLE bundled_bad (id TEXT PRIMARY KEY); INSERT INTO missing (id) VALUES (1);')
      ).toThrow(/004_test\.sql/)
      expect(tableNames(fixture.sqlite)).not.toContain('bundled_bad')
      expect(migrationRows(fixture.sqlite).map((row) => row.version)).toEqual([1, 2, 3])
    } finally {
      dispose(fixture)
    }
  })
})
