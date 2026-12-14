import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  newId,
  StyleProfileViewSchema,
  type StyleProfileInput
} from '@novel-studio/core'
import { afterEach, describe, expect, it } from 'vitest'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { StyleProfileRepository } from './styleProfileRepository'

const BASE_TIME = '2026-01-01T00:00:00.000Z'

interface Fixture {
  dir: string
  sqlite: SqliteDatabase
  projectId: string
  repo: StyleProfileRepository
}

const activeFixtures: Fixture[] = []

afterEach(() => {
  for (const fixture of activeFixtures.splice(0)) {
    fixture.sqlite.close()
    rmSync(fixture.dir, { recursive: true, force: true })
  }
})

function createFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-style-profile-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)
  const projectId = newId()
  sqlite
    .prepare<[string, string, string, string]>(
      'INSERT INTO project (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)'
    )
    .run(projectId, '测试项目', BASE_TIME, BASE_TIME)
  const fixture: Fixture = {
    dir,
    sqlite,
    projectId,
    repo: new StyleProfileRepository(sqlite)
  }
  activeFixtures.push(fixture)
  return fixture
}

function makeInput(overrides: Partial<StyleProfileInput> = {}): StyleProfileInput {
  return {
    name: '冷峻克制',
    pov: '第一人称',
    tense: '过去时',
    narrativeDistance: '贴身限制视角',
    tone: '克制',
    sentenceRhythm: '长短句交替',
    vocabulary: '多用动词',
    dialogueStyle: '简短有力',
    bannedPhrases: [' 仿佛 ', '', '  似乎  '],
    sampleText: '雨落在铁皮屋顶上。',
    ...overrides
  }
}

interface RawProfile {
  id: string
  scope?: 'project' | 'character'
  entityId?: string | null
  name: string
  pov?: string | null
  tense?: string | null
  narrativeDistance?: string | null
  tone?: string | null
  sentenceRhythm?: string | null
  vocabulary?: string | null
  dialogueStyle?: string | null
  bannedPhrasesJson?: string
  sampleText?: string | null
  createdAt?: string
  updatedAt?: string
}

function insertRawProfile(sqlite: SqliteDatabase, profile: RawProfile): void {
  sqlite
    .prepare(
      `INSERT INTO style_profiles (
         id, scope, entity_id, name, pov, tense, narrative_distance, tone,
         sentence_rhythm, vocabulary, dialogue_style, banned_phrases_json,
         sample_text, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      profile.id,
      profile.scope ?? 'project',
      profile.entityId ?? null,
      profile.name,
      profile.pov ?? null,
      profile.tense ?? null,
      profile.narrativeDistance ?? null,
      profile.tone ?? null,
      profile.sentenceRhythm ?? null,
      profile.vocabulary ?? null,
      profile.dialogueStyle ?? null,
      profile.bannedPhrasesJson ?? '[]',
      profile.sampleText ?? null,
      profile.createdAt ?? BASE_TIME,
      profile.updatedAt ?? BASE_TIME
    )
}

function setProjectStyleProfileId(sqlite: SqliteDatabase, id: string | null): void {
  sqlite.prepare('UPDATE project SET style_profile_id = ?').run(id)
}

function projectStyleProfileId(sqlite: SqliteDatabase): string | null {
  const row = sqlite
    .prepare<[], { style_profile_id: string | null }>(
      'SELECT style_profile_id FROM project LIMIT 1'
    )
    .get()
  return row?.style_profile_id ?? null
}

function projectUpdatedAt(sqlite: SqliteDatabase): string | undefined {
  return sqlite
    .prepare<[], { updated_at: string }>('SELECT updated_at FROM project LIMIT 1')
    .get()?.updated_at
}

function profileCount(sqlite: SqliteDatabase): number {
  return (
    sqlite.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM style_profiles').get()
      ?.count ?? 0
  )
}

describe('StyleProfileRepository.get', () => {
  it('returns null when no project-scoped profile exists', () => {
    const fixture = createFixture()

    expect(fixture.repo.get()).toBeNull()
  })

  it('maps stored fields, decodes banned phrases, and fills missing text with empty strings', () => {
    const fixture = createFixture()
    insertRawProfile(fixture.sqlite, {
      id: 'style-project',
      name: '冷峻',
      tense: '过去时',
      bannedPhrasesJson: '["仿佛","似乎"]',
      createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-03T00:00:00.000Z'
    })
    setProjectStyleProfileId(fixture.sqlite, 'style-project')

    const view = fixture.repo.get()
    expect(view).not.toBeNull()
    expect(StyleProfileViewSchema.parse(view)).toEqual(view)
    expect(view).toEqual({
      id: 'style-project',
      scope: 'project',
      entityId: null,
      name: '冷峻',
      pov: '',
      tense: '过去时',
      narrativeDistance: '',
      tone: '',
      sentenceRhythm: '',
      vocabulary: '',
      dialogueStyle: '',
      bannedPhrases: ['仿佛', '似乎'],
      sampleText: '',
      createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-03T00:00:00.000Z'
    })
  })

  it('falls back to the newest project-scoped row when project.style_profile_id does not point to one', () => {
    const fixture = createFixture()
    insertRawProfile(fixture.sqlite, {
      id: 'character-style',
      scope: 'character',
      entityId: 'entity-hero',
      name: '角色文风'
    })
    insertRawProfile(fixture.sqlite, {
      id: 'project-style',
      name: '项目文风',
      createdAt: '2026-01-04T00:00:00.000Z'
    })
    setProjectStyleProfileId(fixture.sqlite, 'character-style')

    expect(fixture.repo.get()).toMatchObject({
      id: 'project-style',
      scope: 'project',
      name: '项目文风'
    })

    setProjectStyleProfileId(fixture.sqlite, 'missing-style')
    expect(fixture.repo.get()?.id).toBe('project-style')
  })

  it('treats corrupt or non-array banned phrase JSON as an empty list', () => {
    const fixture = createFixture()
    insertRawProfile(fixture.sqlite, {
      id: 'style-project',
      name: '冷峻',
      bannedPhrasesJson: '{not json'
    })
    setProjectStyleProfileId(fixture.sqlite, 'style-project')

    expect(fixture.repo.get()?.bannedPhrases).toEqual([])

    fixture.sqlite
      .prepare('UPDATE style_profiles SET banned_phrases_json = ? WHERE id = ?')
      .run('{"phrases":["并非数组"]}', 'style-project')
    expect(fixture.repo.get()?.bannedPhrases).toEqual([])

    fixture.sqlite
      .prepare('UPDATE style_profiles SET banned_phrases_json = ? WHERE id = ?')
      .run('["仿佛", 3, null, "似乎"]', 'style-project')
    expect(fixture.repo.get()?.bannedPhrases).toEqual(['仿佛', '似乎'])
  })
})

describe('StyleProfileRepository.save', () => {
  it('inserts a project-scoped profile, normalizes banned phrases, and links the project', () => {
    const fixture = createFixture()

    const view = fixture.repo.save(makeInput({ name: '  冷峻克制  ' }))
    expect(view).toMatchObject({
      scope: 'project',
      entityId: null,
      name: '冷峻克制',
      pov: '第一人称',
      tense: '过去时',
      narrativeDistance: '贴身限制视角',
      tone: '克制',
      sentenceRhythm: '长短句交替',
      vocabulary: '多用动词',
      dialogueStyle: '简短有力',
      bannedPhrases: ['仿佛', '似乎'],
      sampleText: '雨落在铁皮屋顶上。'
    })
    expect(StyleProfileViewSchema.parse(view)).toEqual(view)
    expect(profileCount(fixture.sqlite)).toBe(1)
    expect(projectStyleProfileId(fixture.sqlite)).toBe(view.id)
    expect(projectUpdatedAt(fixture.sqlite)).toBe(view.updatedAt)

    const row = fixture.sqlite
      .prepare<
        [string],
        {
          scope: string
          entity_id: string | null
          name: string
          banned_phrases_json: string
          created_at: string
          updated_at: string
        }
      >(
        `SELECT scope, entity_id, name, banned_phrases_json, created_at, updated_at
         FROM style_profiles WHERE id = ?`
      )
      .get(view.id)
    expect(row).toEqual({
      scope: 'project',
      entity_id: null,
      name: '冷峻克制',
      banned_phrases_json: '["仿佛","似乎"]',
      created_at: view.createdAt,
      updated_at: view.updatedAt
    })
  })

  it('updates the existing project-scoped row, keeping id and created_at', () => {
    const fixture = createFixture()
    const first = fixture.repo.save(makeInput())
    fixture.sqlite
      .prepare('UPDATE style_profiles SET created_at = ?, updated_at = ? WHERE id = ?')
      .run(BASE_TIME, BASE_TIME, first.id)
    fixture.sqlite
      .prepare('UPDATE project SET updated_at = ?')
      .run(BASE_TIME)

    const second = fixture.repo.save(
      makeInput({
        name: '更新后的文风',
        pov: '第三人称',
        bannedPhrases: [' 突然 ', '其实', ' '],
        sampleText: '新的样章。'
      })
    )

    expect(second.id).toBe(first.id)
    expect(second.createdAt).toBe(BASE_TIME)
    expect(second.updatedAt).not.toBe(BASE_TIME)
    expect(second).toMatchObject({
      name: '更新后的文风',
      pov: '第三人称',
      bannedPhrases: ['突然', '其实'],
      sampleText: '新的样章。'
    })
    expect(profileCount(fixture.sqlite)).toBe(1)
    expect(projectStyleProfileId(fixture.sqlite)).toBe(first.id)
    expect(projectUpdatedAt(fixture.sqlite)).toBe(second.updatedAt)
  })

  it('updates the newest project row when project.style_profile_id points to a non-project row', () => {
    const fixture = createFixture()
    insertRawProfile(fixture.sqlite, {
      id: 'character-style',
      scope: 'character',
      entityId: 'entity-hero',
      name: '角色文风'
    })
    insertRawProfile(fixture.sqlite, {
      id: 'existing-project-style',
      name: '旧项目文风'
    })
    setProjectStyleProfileId(fixture.sqlite, 'character-style')

    const view = fixture.repo.save(makeInput({ name: '新项目文风' }))

    expect(view.id).toBe('existing-project-style')
    expect(view.name).toBe('新项目文风')
    expect(profileCount(fixture.sqlite)).toBe(2)
    expect(projectStyleProfileId(fixture.sqlite)).toBe('existing-project-style')
  })

  it('saves a banned-phrases-only profile with empty text fields', () => {
    const fixture = createFixture()

    const view = fixture.repo.save({
      name: '仅禁用表达',
      pov: '',
      tense: '',
      narrativeDistance: '',
      tone: '',
      sentenceRhythm: '',
      vocabulary: '',
      dialogueStyle: '',
      bannedPhrases: ['  ', ' 仿佛 ', ''],
      sampleText: ''
    })

    expect(view).toMatchObject({
      name: '仅禁用表达',
      pov: '',
      tense: '',
      narrativeDistance: '',
      tone: '',
      sentenceRhythm: '',
      vocabulary: '',
      dialogueStyle: '',
      bannedPhrases: ['仿佛'],
      sampleText: ''
    })
    expect(fixture.repo.get()).toEqual(view)
  })

  it('rejects invalid input and extra fields without writing rows', () => {
    const fixture = createFixture()

    expect(() => fixture.repo.save(makeInput({ name: '   ' }))).toThrow()
    expect(() =>
      fixture.repo.save(
        { ...makeInput(), scope: 'project' } as unknown as StyleProfileInput
      )
    ).toThrow()
    expect(() =>
      fixture.repo.save(
        { ...makeInput(), bannedPhrases: ['x'.repeat(101)] } as StyleProfileInput
      )
    ).toThrow()
    expect(profileCount(fixture.sqlite)).toBe(0)
    expect(projectStyleProfileId(fixture.sqlite)).toBeNull()
  })
})
