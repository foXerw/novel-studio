import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  BlueprintViewSchema,
  newId,
  nowIso,
  type BlueprintDraft,
  type StoryContract
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { BlueprintRepository } from './blueprintRepository'

const storyContract: StoryContract = {
  genre: '奇幻',
  tone: '温暖而神秘',
  themes: ['成长', '身份认同', '光与影'],
  audience: '青少年与成年奇幻读者',
  endingDirection: '少年接受光影共存，选择守护两个世界'
}

function makeDraft(overrides: Partial<BlueprintDraft> = {}): BlueprintDraft {
  return {
    premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
    storyContract: { ...storyContract, themes: [...storyContract.themes] },
    entities: [
      {
        key: 'hero',
        type: 'character',
        name: '林昼',
        aliases: ['影子少年', '阿昼'],
        summary: '能听见影子说话的失忆少年'
      },
      {
        key: 'shadow',
        type: 'character',
        name: '影',
        aliases: [],
        summary: '林昼的影子，拥有王国记忆'
      },
      {
        key: 'city',
        type: 'location',
        name: '无光之城',
        aliases: ['影都'],
        summary: '被抹去的王国残影'
      }
    ],
    bibleEntries: [
      { entityKey: 'hero', kind: 'trait', title: '影语者', content: '能听见影子低语的人。' },
      { entityKey: 'shadow', kind: 'rule', title: '影子记忆', content: '影子保存着被遗忘之人的记忆。' },
      {
        entityKey: null,
        kind: 'axiom',
        title: '光影守恒',
        content: '一个世界的影，必是另一个世界的光。'
      }
    ],
    anchors: [
      {
        title: '雨夜初遇',
        description: '少年第一次听见影子说话',
        type: 'event',
        hardness: 'must',
        targetChapterStart: 1,
        targetChapterEnd: 1
      },
      {
        title: '王国真相',
        description: '影子记忆揭示王国覆灭的经过',
        type: 'state',
        hardness: 'should',
        targetChapterStart: 2,
        targetChapterEnd: 4
      },
      {
        title: '光影抉择',
        description: '少年在两个世界之间做出选择',
        type: 'ending',
        hardness: 'must',
        targetChapterStart: 5
      }
    ],
    plan: [
      {
        key: 'v1',
        level: 'volume',
        title: '第一卷 雨夜启程',
        summary: '少年发现自己能与影子对话，进入无光之城。',
        beats: [],
        children: [
          {
            key: 'v1c1',
            level: 'chapter',
            title: '第一章 雨夜低语',
            summary: '少年第一次听见影子说话。',
            beats: ['雨夜相遇', '影子开口'],
            children: []
          },
          {
            key: 'v1c2',
            level: 'chapter',
            title: '第二章 无光之城',
            summary: '少年跟随影子进入被抹去的城市。',
            beats: ['踏入城门'],
            children: []
          }
        ]
      }
    ],
    ...overrides
  }
}

interface RepositoryFixture {
  dir: string
  sqlite: SqliteDatabase
  repo: BlueprintRepository
  projectId: string
}

function createFixture(): RepositoryFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-blueprint-repo-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)

  const projectId = newId()
  const now = nowIso()
  sqlite
    .prepare<[string, string, string, string]>(
      'INSERT INTO project (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)'
    )
    .run(projectId, '测试项目', now, now)

  return { dir, sqlite, repo: new BlueprintRepository(sqlite), projectId }
}

function dispose(fixture: RepositoryFixture): void {
  fixture.sqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function countRows(sqlite: SqliteDatabase, table: string): number {
  const row = sqlite.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`).get()
  return row?.count ?? 0
}

function captureAppError(action: () => unknown): AppError {
  try {
    action()
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)
    return error as AppError
  }
  throw new Error('预期抛出 AppError，但没有抛出')
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

describe('BlueprintRepository.get', () => {
  it('returns null for an empty project', () => {
    const fixture = createFixture()
    try {
      expect(fixture.repo.get()).toBeNull()
      const error = captureAppError(() => fixture.repo.approve())
      expect(error.code).toBe('BLUEPRINT_NOT_READY')
    } finally {
      dispose(fixture)
    }
  })

  it('returns null for a freshly created project with the app story-contract default', () => {
    const fixture = createFixture()
    try {
      // ProjectRegistry.create seeds premise = NULL and story_contract_json = '{}'.
      fixture.sqlite
        .prepare<[string, string]>('UPDATE project SET story_contract_json = ? WHERE id = ?')
        .run('{}', fixture.projectId)

      expect(fixture.repo.get()).toBeNull()

      const draft = makeDraft()
      const view = fixture.repo.saveDraft(draft)
      expect(view.storyContract).toEqual(draft.storyContract)
      expect(BlueprintViewSchema.safeParse(view).success).toBe(true)
      expect(fixture.repo.get()).toEqual(view)
    } finally {
      dispose(fixture)
    }
  })
})

describe('BlueprintRepository.saveSeed', () => {
  it('persists the seed verbatim and keeps it after reopening the database', () => {
    const fixture = createFixture()
    try {
      fixture.sqlite
        .prepare<[string, string]>('UPDATE project SET updated_at = ? WHERE id = ?')
        .run('2020-01-01T00:00:00.000Z', fixture.projectId)

      const seed = '雨夜，失忆少年发现自己能听见影子的低语。'
      fixture.repo.saveSeed(seed)

      const row = fixture.sqlite
        .prepare<[], { seed_text: string | null; updated_at: string }>(
          'SELECT seed_text, updated_at FROM project'
        )
        .get()
      expect(row?.seed_text).toBe(seed)
      expect(row?.updated_at).not.toBe('2020-01-01T00:00:00.000Z')

      fixture.sqlite.close()
      const reopened = openSqlite(join(fixture.dir, 'project.db'))
      try {
        const persisted = reopened
          .prepare<[], { seed_text: string | null }>('SELECT seed_text FROM project')
          .get()
        expect(persisted?.seed_text).toBe(seed)
      } finally {
        reopened.close()
      }
    } finally {
      rmSync(fixture.dir, { recursive: true, force: true })
    }
  })

  it('throws NOT_FOUND when the project row is missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'novel-studio-blueprint-repo-'))
    const sqlite = openSqlite(join(dir, 'project.db'))
    try {
      applyProjectMigrations(sqlite)
      const repo = new BlueprintRepository(sqlite)
      expect(captureAppError(() => repo.saveSeed('种子')).code).toBe('NOT_FOUND')
    } finally {
      sqlite.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('BlueprintRepository.saveDraft', () => {
  it('persists entities, aliases, Bible entries, anchors, and the plan tree', () => {
    const fixture = createFixture()
    try {
      const draft = makeDraft()
      const view = fixture.repo.saveDraft(draft)

      expect(view.premise).toBe(draft.premise)
      expect(view.storyContract).toEqual(draft.storyContract)
      expect(view.mustAnchorCount).toBe(2)
      expect(view.approvedMustAnchorCount).toBe(0)
      expect(view.approved).toBe(false)

      expect(view.entities).toHaveLength(3)
      for (const entity of view.entities) {
        expect(entity.id).toMatch(UUID_PATTERN)
        expect(entity.status).toBe('active')
      }
      const hero = view.entities.find((entity) => entity.name === '林昼')
      expect(hero).toMatchObject({
        type: 'character',
        aliases: ['影子少年', '阿昼'],
        summary: '能听见影子说话的失忆少年'
      })
      expect(hero).toBeDefined()

      const aliasRows = fixture.sqlite
        .prepare<[string], { alias: string }>(
          'SELECT alias FROM entity_aliases WHERE entity_id = ? ORDER BY rowid'
        )
        .all(hero!.id)
        .map((row) => row.alias)
      expect(aliasRows).toEqual(['影子少年', '阿昼'])

      expect(view.bibleEntries).toHaveLength(3)
      const heroEntry = view.bibleEntries.find((entry) => entry.kind === 'trait')
      expect(heroEntry).toMatchObject({
        entityId: hero!.id,
        title: '影语者',
        content: '能听见影子低语的人。',
        status: 'active'
      })
      const worldEntry = view.bibleEntries.find((entry) => entry.title === '光影守恒')
      expect(worldEntry).toMatchObject({ entityId: null, kind: 'axiom' })

      expect(view.anchors).toHaveLength(3)
      for (const anchor of view.anchors) {
        expect(anchor.status).toBe('planned')
        expect(anchor.approvedAt).toBeNull()
      }
      const rawAnchors = fixture.sqlite
        .prepare<
          [],
          {
            title: string
            source: string
            target_chapter_start: number | null
            target_chapter_end: number | null
          }
        >(
          'SELECT title, source, target_chapter_start, target_chapter_end FROM anchors ORDER BY rowid'
        )
        .all()
      expect(rawAnchors).toEqual([
        {
          title: '雨夜初遇',
          source: 'ai',
          target_chapter_start: 1,
          target_chapter_end: 1
        },
        {
          title: '王国真相',
          source: 'ai',
          target_chapter_start: 2,
          target_chapter_end: 4
        },
        {
          title: '光影抉择',
          source: 'ai',
          target_chapter_start: 5,
          target_chapter_end: null
        }
      ])

      expect(view.planItems).toHaveLength(3)
      const volume = view.planItems.find((item) => item.level === 'volume')
      expect(volume).toMatchObject({
        parentId: null,
        title: '第一卷 雨夜启程',
        status: 'proposed',
        order: 0,
        beats: []
      })
      expect(volume).toBeDefined()
      const chapters = view.planItems.filter((item) => item.level === 'chapter')
      expect(chapters).toHaveLength(2)
      expect(chapters[0]).toMatchObject({
        parentId: volume!.id,
        title: '第一章 雨夜低语',
        order: 0,
        beats: ['雨夜相遇', '影子开口'],
        status: 'proposed'
      })
      expect(chapters[1]).toMatchObject({
        parentId: volume!.id,
        title: '第二章 无光之城',
        order: 1,
        beats: ['踏入城门']
      })

      const rawPlans = fixture.sqlite
        .prepare<
          [],
          {
            parent_id: string | null
            level: string
            sort_order: number
            status: string
            source: string
            version: number
            approved_at: string | null
          }
        >(
          'SELECT parent_id, level, "order" AS sort_order, status, source, version, approved_at FROM plan_items ORDER BY rowid'
        )
        .all()
      expect(rawPlans).toHaveLength(3)
      expect(rawPlans[0]).toMatchObject({
        parent_id: null,
        level: 'volume',
        sort_order: 0,
        status: 'proposed',
        source: 'ai',
        version: 1,
        approved_at: null
      })
      expect(rawPlans[1]).toMatchObject({ parent_id: volume!.id, level: 'chapter', sort_order: 0 })
      expect(rawPlans[2]).toMatchObject({ parent_id: volume!.id, level: 'chapter', sort_order: 1 })

      const projectRow = fixture.sqlite
        .prepare<
          [string],
          { premise: string | null; story_contract_json: string | null; updated_at: string }
        >('SELECT premise, story_contract_json, updated_at FROM project WHERE id = ?')
        .get(fixture.projectId)
      expect(projectRow?.premise).toBe(draft.premise)
      expect(JSON.parse(projectRow?.story_contract_json ?? 'null')).toEqual(draft.storyContract)
      expect(projectRow?.updated_at).toBeTruthy()

      expect(fixture.repo.get()).toEqual(view)
    } finally {
      dispose(fixture)
    }
  })

  it('replaces the previous draft in one transaction', () => {
    const fixture = createFixture()
    try {
      const first = fixture.repo.saveDraft(makeDraft())
      const second = fixture.repo.saveDraft(
        makeDraft({
          premise: '新的前提。',
          entities: [
            {
              key: 'solo',
              type: 'character',
              name: '苏晚',
              aliases: ['晚晚'],
              summary: '新的主角'
            }
          ],
          bibleEntries: [],
          anchors: [],
          plan: []
        })
      )

      expect(second.premise).toBe('新的前提。')
      expect(second.storyContract).toEqual(first.storyContract)
      expect(second.entities).toHaveLength(1)
      expect(second.entities[0]?.name).toBe('苏晚')
      expect(second.bibleEntries).toEqual([])
      expect(second.anchors).toEqual([])
      expect(second.planItems).toEqual([])
      expect(second.mustAnchorCount).toBe(0)
      expect(second.approved).toBe(false)
      expect(countRows(fixture.sqlite, 'entities')).toBe(1)
      expect(countRows(fixture.sqlite, 'entity_aliases')).toBe(1)
      expect(countRows(fixture.sqlite, 'bible_entries')).toBe(0)
      expect(countRows(fixture.sqlite, 'anchors')).toBe(0)
      expect(countRows(fixture.sqlite, 'plan_items')).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('fails a duplicate entity key and leaves no partial rows', () => {
    const fixture = createFixture()
    try {
      const duplicate = makeDraft({
        entities: [
          { key: 'dup', type: 'character', name: '甲', aliases: [], summary: '' },
          { key: 'dup', type: 'character', name: '乙', aliases: [], summary: '' }
        ]
      })

      const error = captureAppError(() => fixture.repo.saveDraft(duplicate))
      expect(error.code).toBe('INVALID_INPUT')
      expect(countRows(fixture.sqlite, 'entities')).toBe(0)
      expect(countRows(fixture.sqlite, 'entity_aliases')).toBe(0)
      expect(countRows(fixture.sqlite, 'bible_entries')).toBe(0)
      expect(countRows(fixture.sqlite, 'anchors')).toBe(0)
      expect(countRows(fixture.sqlite, 'plan_items')).toBe(0)
      expect(fixture.repo.get()).toBeNull()
      const projectRow = fixture.sqlite
        .prepare<[], { premise: string | null }>('SELECT premise FROM project LIMIT 1')
        .get()
      expect(projectRow?.premise).toBeNull()
    } finally {
      dispose(fixture)
    }
  })

  it('fails a duplicate plan key and leaves no partial rows', () => {
    const fixture = createFixture()
    try {
      const duplicate = makeDraft({
        plan: [
          {
            key: 'v1',
            level: 'volume',
            title: '第一卷',
            summary: '',
            beats: [],
            children: [
              { key: 'dup', level: 'chapter', title: '第一章', summary: '', beats: [], children: [] },
              { key: 'dup', level: 'chapter', title: '第二章', summary: '', beats: [], children: [] }
            ]
          }
        ]
      })

      const error = captureAppError(() => fixture.repo.saveDraft(duplicate))
      expect(error.code).toBe('INVALID_INPUT')
      expect(countRows(fixture.sqlite, 'plan_items')).toBe(0)
      expect(countRows(fixture.sqlite, 'entities')).toBe(0)
      expect(fixture.repo.get()).toBeNull()
    } finally {
      dispose(fixture)
    }
  })

  it('fails an unknown Bible entity key without writing anything', () => {
    const fixture = createFixture()
    try {
      const invalid = makeDraft({
        bibleEntries: [{ entityKey: 'missing', kind: 'trait', title: '未知', content: '未知' }]
      })

      const error = captureAppError(() => fixture.repo.saveDraft(invalid))
      expect(error.code).toBe('INVALID_INPUT')
      expect(countRows(fixture.sqlite, 'entities')).toBe(0)
      expect(countRows(fixture.sqlite, 'bible_entries')).toBe(0)
      expect(fixture.repo.get()).toBeNull()
    } finally {
      dispose(fixture)
    }
  })

  it('rolls back the whole replace when an alias conflicts', () => {
    const fixture = createFixture()
    try {
      const before = fixture.repo.saveDraft(makeDraft())
      const invalid = makeDraft({
        entities: [
          {
            key: 'hero',
            type: 'character',
            name: '林昼',
            aliases: ['重复', '重复'],
            summary: ''
          }
        ]
      })

      expect(() => fixture.repo.saveDraft(invalid)).toThrow()
      expect(fixture.repo.get()).toEqual(before)
    } finally {
      dispose(fixture)
    }
  })
})

describe('BlueprintRepository approval', () => {
  it('requires every must anchor before approve(), then approves plan items and audits', () => {
    const fixture = createFixture()
    try {
      const view = fixture.repo.saveDraft(makeDraft())
      const mustAnchors = view.anchors.filter((anchor) => anchor.hardness === 'must')
      expect(mustAnchors).toHaveLength(2)

      expect(captureAppError(() => fixture.repo.approve()).code).toBe('BLUEPRINT_NOT_READY')

      const first = fixture.repo.approveAnchor(mustAnchors[0]!.id)
      expect(first.approvedMustAnchorCount).toBe(1)
      expect(first.mustAnchorCount).toBe(2)
      expect(first.approved).toBe(false)
      const approvedAt = first.anchors.find((anchor) => anchor.id === mustAnchors[0]!.id)?.approvedAt
      expect(approvedAt).not.toBeNull()
      expect(Number.isFinite(Date.parse(approvedAt as string))).toBe(true)

      expect(captureAppError(() => fixture.repo.approve()).code).toBe('BLUEPRINT_NOT_READY')

      const second = fixture.repo.approveAnchor(mustAnchors[1]!.id)
      expect(second.approvedMustAnchorCount).toBe(2)
      expect(second.approved).toBe(false)

      expect(countRows(fixture.sqlite, 'audit_log')).toBe(0)
      const approved = fixture.repo.approve()

      expect(approved.approved).toBe(true)
      expect(approved.approvedMustAnchorCount).toBe(2)
      expect(approved.planItems).not.toHaveLength(0)
      for (const item of approved.planItems) {
        expect(item.status).toBe('approved')
      }
      const rawPlans = fixture.sqlite
        .prepare<[], { status: string; approved_at: string | null }>(
          'SELECT status, approved_at FROM plan_items ORDER BY rowid'
        )
        .all()
      expect(rawPlans.every((row) => row.status === 'approved')).toBe(true)
      expect(rawPlans.every((row) => row.approved_at !== null)).toBe(true)

      const auditRows = fixture.sqlite
        .prepare<[], { entity_type: string; action: string; actor: string; after_json: string | null }>(
          'SELECT entity_type, action, actor, after_json FROM audit_log ORDER BY rowid'
        )
        .all()
      expect(auditRows).toHaveLength(1)
      expect(auditRows[0]).toMatchObject({
        entity_type: 'plan',
        action: 'approve',
        actor: 'user'
      })
      expect(JSON.parse(auditRows[0]?.after_json ?? 'null')).toMatchObject({ approved: true })

      expect(fixture.repo.get()).toEqual(approved)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects approve() when must anchors are approved but no plan exists', () => {
    const fixture = createFixture()
    try {
      const view = fixture.repo.saveDraft(makeDraft({ plan: [] }))
      const mustAnchors = view.anchors.filter((anchor) => anchor.hardness === 'must')
      expect(mustAnchors.length).toBeGreaterThan(0)
      for (const anchor of mustAnchors) {
        fixture.repo.approveAnchor(anchor.id)
      }

      const ready = fixture.repo.get()
      expect(ready?.planItems).toEqual([])
      expect(ready?.mustAnchorCount).toBe(mustAnchors.length)
      expect(ready?.approvedMustAnchorCount).toBe(mustAnchors.length)
      expect(ready?.approved).toBe(false)

      expect(captureAppError(() => fixture.repo.approve()).code).toBe('BLUEPRINT_NOT_READY')
      expect(countRows(fixture.sqlite, 'audit_log')).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('throws NOT_FOUND when approving an unknown anchor', () => {
    const fixture = createFixture()
    try {
      fixture.repo.saveDraft(makeDraft())
      expect(captureAppError(() => fixture.repo.approveAnchor('missing')).code).toBe('NOT_FOUND')
    } finally {
      dispose(fixture)
    }
  })
})

describe('BlueprintRepository updates', () => {
  it('persists edits and preserves approval state', () => {
    const fixture = createFixture()
    try {
      const initial = fixture.repo.saveDraft(makeDraft())
      const hero = initial.entities.find((entity) => entity.name === '林昼')!
      const volume = initial.planItems.find((item) => item.level === 'volume')!
      const heroEntry = initial.bibleEntries.find((entry) => entry.kind === 'trait')!
      const shouldAnchor = initial.anchors.find((anchor) => anchor.hardness === 'should')!

      const anchorEdited = fixture.repo.updateAnchor(shouldAnchor.id, {
        title: '王国真相（修订）',
        description: '修订后的描述',
        hardness: 'must'
      })
      expect(anchorEdited.anchors.find((anchor) => anchor.id === shouldAnchor.id)).toMatchObject({
        title: '王国真相（修订）',
        description: '修订后的描述',
        hardness: 'must'
      })
      expect(anchorEdited.mustAnchorCount).toBe(3)

      const entityEdited = fixture.repo.updateEntity(hero.id, {
        name: '林昼（修订）',
        summary: '修订后的主角'
      })
      expect(entityEdited.entities.find((entity) => entity.id === hero.id)).toMatchObject({
        name: '林昼（修订）',
        summary: '修订后的主角',
        status: 'active'
      })

      const bibleEdited = fixture.repo.updateBibleEntry(heroEntry.id, {
        title: '影语者（修订）',
        content: '修订后的设定。'
      })
      expect(bibleEdited.bibleEntries.find((entry) => entry.id === heroEntry.id)).toMatchObject({
        title: '影语者（修订）',
        content: '修订后的设定。',
        status: 'active'
      })

      const planEdited = fixture.repo.updatePlanItem(volume.id, {
        title: '第一卷（修订）',
        summary: '修订后的规划。'
      })
      expect(planEdited.planItems.find((item) => item.id === volume.id)).toMatchObject({
        title: '第一卷（修订）',
        summary: '修订后的规划。',
        status: 'proposed'
      })

      const mustAnchors = planEdited.anchors.filter((anchor) => anchor.hardness === 'must')
      expect(mustAnchors).toHaveLength(3)
      for (const anchor of mustAnchors) {
        fixture.repo.approveAnchor(anchor.id)
      }
      const approved = fixture.repo.approve()
      expect(approved.approved).toBe(true)
      const approvedAnchor = approved.anchors.find((anchor) => anchor.hardness === 'must')!
      const approvedAt = approvedAnchor.approvedAt

      const afterApproval = fixture.repo.updateAnchor(approvedAnchor.id, { title: '批准后的修订' })
      expect(afterApproval.approved).toBe(true)
      expect(afterApproval.anchors.find((anchor) => anchor.id === approvedAnchor.id)).toMatchObject({
        title: '批准后的修订',
        approvedAt
      })

      const afterEntityEdit = fixture.repo.updateEntity(hero.id, { name: '再次修订' })
      expect(afterEntityEdit.approved).toBe(true)
      expect(afterEntityEdit.entities.find((entity) => entity.id === hero.id)?.name).toBe('再次修订')

      const afterBibleEdit = fixture.repo.updateBibleEntry(heroEntry.id, { content: '再次修订' })
      expect(afterBibleEdit.approved).toBe(true)
      expect(
        afterBibleEdit.bibleEntries.find((entry) => entry.id === heroEntry.id)?.content
      ).toBe('再次修订')

      const afterPlanEdit = fixture.repo.updatePlanItem(volume.id, { summary: '再次修订' })
      expect(afterPlanEdit.approved).toBe(true)
      expect(afterPlanEdit.planItems.find((item) => item.id === volume.id)).toMatchObject({
        summary: '再次修订',
        status: 'approved'
      })
    } finally {
      dispose(fixture)
    }
  })

  it('throws NOT_FOUND for unknown ids', () => {
    const fixture = createFixture()
    try {
      fixture.repo.saveDraft(makeDraft())
      expect(captureAppError(() => fixture.repo.updateAnchor('missing', { title: 'x' })).code).toBe(
        'NOT_FOUND'
      )
      expect(captureAppError(() => fixture.repo.updateEntity('missing', { name: 'x' })).code).toBe(
        'NOT_FOUND'
      )
      expect(
        captureAppError(() => fixture.repo.updateBibleEntry('missing', { title: 'x' })).code
      ).toBe('NOT_FOUND')
      expect(
        captureAppError(() => fixture.repo.updatePlanItem('missing', { title: 'x' })).code
      ).toBe('NOT_FOUND')
    } finally {
      dispose(fixture)
    }
  })
})

describe('BlueprintRepository chapter lock', () => {
  it('rejects saveDraft and updatePlanItem once a volume row exists without chapters', () => {
    const fixture = createFixture()
    try {
      const view = fixture.repo.saveDraft(makeDraft())
      const volume = view.planItems.find((item) => item.level === 'volume')!
      const chapter = view.planItems.find((item) => item.level === 'chapter')!
      const now = nowIso()
      fixture.sqlite
        .prepare<[string, string, number, string, string]>(
          'INSERT INTO volumes (id, title, "order", created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(volume.id, volume.title, 0, now, now)

      const saveError = captureAppError(() => fixture.repo.saveDraft(makeDraft()))
      expect(saveError.code).toBe('INVALID_INPUT')
      expect(saveError.message).toBe('已有章节草稿或定稿，不能重新生成蓝图')

      const planError = captureAppError(() =>
        fixture.repo.updatePlanItem(chapter.id, { title: '改名' })
      )
      expect(planError.code).toBe('INVALID_INPUT')
      expect(planError.message).toBe('章节已开始生成，不能直接修改规划')

      // Both guards reject before any write.
      expect(countRows(fixture.sqlite, 'plan_items')).toBe(view.planItems.length)
      const planRow = fixture.sqlite
        .prepare<[string], { title: string }>('SELECT title FROM plan_items WHERE id = ?')
        .get(chapter.id)
      expect(planRow?.title).toBe(chapter.title)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects saveDraft and updatePlanItem once a chapter row exists', () => {
    const fixture = createFixture()
    try {
      const view = fixture.repo.saveDraft(makeDraft())
      const volume = view.planItems.find((item) => item.level === 'volume')!
      const chapter = view.planItems.find((item) => item.level === 'chapter')!
      const now = nowIso()
      fixture.sqlite
        .prepare<[string, string, number, string, string]>(
          'INSERT INTO volumes (id, title, "order", created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(volume.id, volume.title, 0, now, now)
      fixture.sqlite
        .prepare<[string, string, number, string, string, string]>(
          'INSERT INTO chapters (id, volume_id, "order", title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(chapter.id, volume.id, 1, chapter.title, now, now)

      const saveError = captureAppError(() => fixture.repo.saveDraft(makeDraft()))
      expect(saveError.code).toBe('INVALID_INPUT')
      expect(saveError.message).toBe('已有章节草稿或定稿，不能重新生成蓝图')

      const planError = captureAppError(() =>
        fixture.repo.updatePlanItem(chapter.id, { title: '改名' })
      )
      expect(planError.code).toBe('INVALID_INPUT')
      expect(planError.message).toBe('章节已开始生成，不能直接修改规划')

      // Both guards reject before any write.
      expect(countRows(fixture.sqlite, 'plan_items')).toBe(view.planItems.length)
      const chapterRow = fixture.sqlite
        .prepare<[], { title: string }>('SELECT title FROM chapters')
        .get()
      expect(chapterRow?.title).toBe(chapter.title)
      const planRow = fixture.sqlite
        .prepare<[string], { title: string }>('SELECT title FROM plan_items WHERE id = ?')
        .get(chapter.id)
      expect(planRow?.title).toBe(chapter.title)
    } finally {
      dispose(fixture)
    }
  })
})

describe('BlueprintRepository plan structure editing', () => {
  function itemsOf(view: ReturnType<BlueprintRepository['saveDraft']>, parentId: string | null) {
    return view.planItems
      .filter((item) => item.parentId === parentId)
      .sort((a, b) => a.order - b.order)
  }

  function insertMaterializedVolume(fixture: RepositoryFixture, volumeId: string, title: string): void {
    const now = nowIso()
    fixture.sqlite
      .prepare<[string, string, number, string, string]>(
        'INSERT INTO volumes (id, title, "order", created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
      )
      .run(volumeId, title, 0, now, now)
  }

  it('adds a root volume appended after existing siblings with user source and proposed status', () => {
    const fixture = createFixture()
    try {
      fixture.repo.saveDraft(makeDraft())
      const added = fixture.repo.addPlanItem({
        parentId: null,
        level: 'volume',
        title: '第二卷 新篇',
        summary: '新卷摘要',
        beats: ['开场', '转折']
      })

      const volume = added.planItems.find((item) => item.title === '第二卷 新篇')!
      expect(volume).toMatchObject({
        parentId: null,
        level: 'volume',
        summary: '新卷摘要',
        beats: ['开场', '转折'],
        status: 'proposed',
        order: 1
      })
      expect(BlueprintViewSchema.safeParse(added).success).toBe(true)
      const row = fixture.sqlite
        .prepare<[string], { source: string; version: number }>(
          'SELECT source, version FROM plan_items WHERE id = ?'
        )
        .get(volume.id)
      expect(row).toEqual({ source: 'user', version: 1 })
    } finally {
      dispose(fixture)
    }
  })

  it('appends chapters under a volume and supports arc nodes with their own chapter children', () => {
    const fixture = createFixture()
    try {
      const original = fixture.repo.saveDraft(makeDraft())
      const volume = original.planItems.find((item) => item.level === 'volume')!

      const withChapter = fixture.repo.addPlanItem({
        parentId: volume.id,
        level: 'chapter',
        title: '第三章 新章'
      })
      const chapter = withChapter.planItems.find((item) => item.title === '第三章 新章')!
      expect(chapter).toMatchObject({
        parentId: volume.id,
        level: 'chapter',
        summary: '',
        beats: [],
        order: 2
      })

      const withArc = fixture.repo.addPlanItem({
        parentId: volume.id,
        level: 'arc',
        title: '第一条弧线'
      })
      const arc = withArc.planItems.find((item) => item.title === '第一条弧线')!
      expect(arc).toMatchObject({ parentId: volume.id, level: 'arc', order: 3 })

      const withArcChapter = fixture.repo.addPlanItem({
        parentId: arc.id,
        level: 'chapter',
        title: '弧线章节',
        beats: ['弧章节拍']
      })
      const arcChapter = withArcChapter.planItems.find((item) => item.title === '弧线章节')!
      expect(arcChapter).toMatchObject({
        parentId: arc.id,
        level: 'chapter',
        beats: ['弧章节拍'],
        order: 0
      })
    } finally {
      dispose(fixture)
    }
  })

  it('rejects invalid plan hierarchy without writing any row', () => {
    const fixture = createFixture()
    try {
      const original = fixture.repo.saveDraft(makeDraft())
      const volume = original.planItems.find((item) => item.level === 'volume')!
      const chapter = original.planItems.find((item) => item.level === 'chapter')!
      const before = countRows(fixture.sqlite, 'plan_items')

      const cases: Array<{ parentId: string | null; level: 'volume' | 'arc' | 'chapter' }> = [
        { parentId: null, level: 'arc' },
        { parentId: null, level: 'chapter' },
        { parentId: volume.id, level: 'volume' },
        { parentId: chapter.id, level: 'chapter' },
        { parentId: chapter.id, level: 'arc' }
      ]
      for (const input of cases) {
        const error = captureAppError(() =>
          fixture.repo.addPlanItem({ ...input, title: '无效节点' })
        )
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe('规划层级无效')
      }
      expect(countRows(fixture.sqlite, 'plan_items')).toBe(before)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects unknown parents and blank titles when adding', () => {
    const fixture = createFixture()
    try {
      fixture.repo.saveDraft(makeDraft())
      const before = countRows(fixture.sqlite, 'plan_items')

      const missingParent = captureAppError(() =>
        fixture.repo.addPlanItem({ parentId: 'missing', level: 'chapter', title: '新章' })
      )
      expect(missingParent.code).toBe('NOT_FOUND')
      expect(missingParent.message).toBe('父规划项不存在')

      const blankTitle = captureAppError(() =>
        fixture.repo.addPlanItem({ parentId: null, level: 'volume', title: '   ' })
      )
      expect(blankTitle.code).toBe('INVALID_INPUT')
      expect(blankTitle.message).toBe('规划标题不能为空')

      expect(countRows(fixture.sqlite, 'plan_items')).toBe(before)
    } finally {
      dispose(fixture)
    }
  })

  it('deletes a leaf node and renumbers remaining siblings densely', () => {
    const fixture = createFixture()
    try {
      const view = fixture.repo.saveDraft(makeDraft())
      const volume = view.planItems.find((item) => item.level === 'volume')!
      const chapters = itemsOf(view, volume.id)
      expect(chapters.map((item) => [item.title, item.order])).toEqual([
        ['第一章 雨夜低语', 0],
        ['第二章 无光之城', 1]
      ])

      const afterDelete = fixture.repo.deletePlanItem(chapters[0].id)
      expect(afterDelete.planItems.find((item) => item.id === chapters[0].id)).toBeUndefined()
      expect(itemsOf(afterDelete, volume.id).map((item) => [item.title, item.order])).toEqual([
        ['第二章 无光之城', 0]
      ])
      expect(BlueprintViewSchema.safeParse(afterDelete).success).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('deletes a whole subtree and cascades plan revisions', () => {
    const fixture = createFixture()
    try {
      const view = fixture.repo.saveDraft(makeDraft())
      const volume = view.planItems.find((item) => item.level === 'volume')!
      const chapters = itemsOf(view, volume.id)
      const now = nowIso()
      fixture.sqlite
        .prepare<[string, string, number, string, string, string, string]>(
          `INSERT INTO plan_revisions (id, plan_item_id, version, content_json, status, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run('rev-1', chapters[0].id, 1, '{}', 'proposed', 'user', now)
      const arcView = fixture.repo.addPlanItem({
        parentId: volume.id,
        level: 'arc',
        title: '待删弧线'
      })
      const arc = arcView.planItems.find((item) => item.title === '待删弧线')!
      const leafView = fixture.repo.addPlanItem({
        parentId: arc.id,
        level: 'chapter',
        title: '弧下章节'
      })
      const leaf = leafView.planItems.find((item) => item.title === '弧下章节')!

      const afterDelete = fixture.repo.deletePlanItem(volume.id)
      expect(afterDelete.planItems).toHaveLength(0)
      expect(afterDelete.planItems.find((item) => item.id === leaf.id)).toBeUndefined()
      expect(countRows(fixture.sqlite, 'plan_items')).toBe(0)
      expect(countRows(fixture.sqlite, 'plan_revisions')).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('renumbers non-dense sibling orders densely after delete', () => {
    const fixture = createFixture()
    try {
      const view = fixture.repo.saveDraft(makeDraft())
      const volume = view.planItems.find((item) => item.level === 'volume')!
      const chapters = itemsOf(view, volume.id)
      fixture.sqlite
        .prepare<[number, string]>('UPDATE plan_items SET "order" = ? WHERE id = ?')
        .run(10, chapters[1].id)

      const afterDelete = fixture.repo.deletePlanItem(chapters[0].id)
      expect(itemsOf(afterDelete, volume.id).map((item) => [item.title, item.order])).toEqual([
        ['第二章 无光之城', 0]
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('rejects deleting an unknown plan item', () => {
    const fixture = createFixture()
    try {
      fixture.repo.saveDraft(makeDraft())
      const error = captureAppError(() => fixture.repo.deletePlanItem('missing'))
      expect(error.code).toBe('NOT_FOUND')
      expect(error.message).toBe('规划项不存在')
    } finally {
      dispose(fixture)
    }
  })

  it('moves siblings up and down by swapping adjacent items', () => {
    const fixture = createFixture()
    try {
      const view = fixture.repo.saveDraft(makeDraft())
      const volume = view.planItems.find((item) => item.level === 'volume')!
      const chapters = itemsOf(view, volume.id)

      const movedDown = fixture.repo.movePlanItem(chapters[0].id, 'down')
      expect(itemsOf(movedDown, volume.id).map((item) => item.title)).toEqual([
        '第二章 无光之城',
        '第一章 雨夜低语'
      ])
      expect(itemsOf(movedDown, volume.id).map((item) => item.order)).toEqual([0, 1])

      const movedUp = fixture.repo.movePlanItem(chapters[0].id, 'up')
      expect(itemsOf(movedUp, volume.id).map((item) => item.title)).toEqual([
        '第一章 雨夜低语',
        '第二章 无光之城'
      ])
      expect(itemsOf(movedUp, volume.id).map((item) => item.order)).toEqual([0, 1])
    } finally {
      dispose(fixture)
    }
  })

  it('treats moving past the first or last sibling as a no-op and reorders root volumes', () => {
    const fixture = createFixture()
    try {
      const view = fixture.repo.saveDraft(makeDraft())
      const volume = view.planItems.find((item) => item.level === 'volume')!
      const chapters = itemsOf(view, volume.id)

      const boundaryUp = fixture.repo.movePlanItem(chapters[0].id, 'up')
      expect(itemsOf(boundaryUp, volume.id).map((item) => item.title)).toEqual([
        '第一章 雨夜低语',
        '第二章 无光之城'
      ])
      const boundaryDown = fixture.repo.movePlanItem(chapters[1].id, 'down')
      expect(itemsOf(boundaryDown, volume.id).map((item) => item.title)).toEqual([
        '第一章 雨夜低语',
        '第二章 无光之城'
      ])

      const withSecond = fixture.repo.addPlanItem({
        parentId: null,
        level: 'volume',
        title: '第二卷 新篇'
      })
      const second = withSecond.planItems.find((item) => item.title === '第二卷 新篇')!
      const reordered = fixture.repo.movePlanItem(second.id, 'up')
      expect(itemsOf(reordered, null).map((item) => [item.title, item.order])).toEqual([
        ['第二卷 新篇', 0],
        ['第一卷 雨夜启程', 1]
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('rejects moving an unknown plan item', () => {
    const fixture = createFixture()
    try {
      fixture.repo.saveDraft(makeDraft())
      const error = captureAppError(() => fixture.repo.movePlanItem('missing', 'up'))
      expect(error.code).toBe('NOT_FOUND')
      expect(error.message).toBe('规划项不存在')
    } finally {
      dispose(fixture)
    }
  })

  it('updates beats and status while maintaining approvedAt', () => {
    const fixture = createFixture()
    try {
      const view = fixture.repo.saveDraft(makeDraft())
      const volume = view.planItems.find((item) => item.level === 'volume')!
      const chapters = itemsOf(view, volume.id)

      const beatsEdited = fixture.repo.updatePlanItem(chapters[0].id, {
        beats: ['新的节拍一', '新的节拍二']
      })
      expect(beatsEdited.planItems.find((item) => item.id === chapters[0].id)?.beats).toEqual([
        '新的节拍一',
        '新的节拍二'
      ])

      const approved = fixture.repo.updatePlanItem(chapters[0].id, { status: 'approved' })
      expect(approved.planItems.find((item) => item.id === chapters[0].id)?.status).toBe('approved')
      const approvedAt = fixture.sqlite
        .prepare<[string], { approved_at: string | null }>(
          'SELECT approved_at FROM plan_items WHERE id = ?'
        )
        .get(chapters[0].id)?.approved_at
      expect(approvedAt).not.toBeNull()

      const superseded = fixture.repo.updatePlanItem(chapters[0].id, { status: 'superseded' })
      expect(superseded.planItems.find((item) => item.id === chapters[0].id)?.status).toBe(
        'superseded'
      )
      const supersededAt = fixture.sqlite
        .prepare<[string], { approved_at: string | null }>(
          'SELECT approved_at FROM plan_items WHERE id = ?'
        )
        .get(chapters[0].id)?.approved_at
      expect(supersededAt).toBeNull()
    } finally {
      dispose(fixture)
    }
  })

  it('keeps approvedAt when a patch does not mention status, and approves when all items are approved', () => {
    const fixture = createFixture()
    try {
      const view = fixture.repo.saveDraft(makeDraft())
      for (const anchor of view.anchors) {
        if (anchor.hardness === 'must') {
          fixture.repo.approveAnchor(anchor.id)
        }
      }
      const approvedView = fixture.repo.approve()
      const volume = approvedView.planItems.find((item) => item.level === 'volume')!
      const before = fixture.sqlite
        .prepare<[string], { approved_at: string | null }>(
          'SELECT approved_at FROM plan_items WHERE id = ?'
        )
        .get(volume.id)?.approved_at

      const afterBeats = fixture.repo.updatePlanItem(volume.id, { beats: ['批准后追加节拍'] })
      expect(afterBeats.approved).toBe(true)
      const after = fixture.sqlite
        .prepare<[string], { approved_at: string | null }>(
          'SELECT approved_at FROM plan_items WHERE id = ?'
        )
        .get(volume.id)?.approved_at
      expect(after).toBe(before)

      // Manually approving every item also satisfies the derived approved flag.
      const view2 = fixture.repo.saveDraft(makeDraft())
      for (const anchor of view2.anchors) {
        if (anchor.hardness === 'must') {
          fixture.repo.approveAnchor(anchor.id)
        }
      }
      let manual = view2
      for (const item of view2.planItems) {
        manual = fixture.repo.updatePlanItem(item.id, { status: 'approved' })
      }
      expect(manual.approved).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('locks add, delete, move, and beats/status updates once a volume or chapter row is materialized', () => {
    const fixture = createFixture()
    try {
      const view = fixture.repo.saveDraft(makeDraft())
      const volume = view.planItems.find((item) => item.level === 'volume')!
      const chapters = itemsOf(view, volume.id)
      insertMaterializedVolume(fixture, volume.id, volume.title)
      const before = countRows(fixture.sqlite, 'plan_items')

      const actions: Array<() => unknown> = [
        () => fixture.repo.addPlanItem({ parentId: volume.id, level: 'chapter', title: '锁定新章' }),
        () => fixture.repo.deletePlanItem(chapters[0].id),
        () => fixture.repo.movePlanItem(chapters[0].id, 'down'),
        () => fixture.repo.updatePlanItem(chapters[0].id, { beats: ['锁定节拍'] }),
        () => fixture.repo.updatePlanItem(chapters[0].id, { status: 'approved' })
      ]
      for (const action of actions) {
        const error = captureAppError(action)
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe('章节已开始生成，不能直接修改规划')
      }
      expect(countRows(fixture.sqlite, 'plan_items')).toBe(before)
      const row = fixture.sqlite
        .prepare<[string], { title: string; order: number; beats_json: string }>(
          'SELECT title, "order", beats_json FROM plan_items WHERE id = ?'
        )
        .get(chapters[0].id)
      expect(row).toEqual({ title: chapters[0].title, order: 0, beats_json: '["雨夜相遇","影子开口"]' })
    } finally {
      dispose(fixture)
    }
  })
})

describe('BlueprintRepository reparentPlanItem', () => {
  function childItems(view: ReturnType<BlueprintRepository['saveDraft']>, parentId: string | null) {
    return view.planItems
      .filter((item) => item.parentId === parentId)
      .sort((a, b) => a.order - b.order)
  }

  it('moves a chapter under another volume and appends it after the target siblings', () => {
    const fixture = createFixture()
    try {
      const original = fixture.repo.saveDraft(makeDraft())
      const volume = original.planItems.find((item) => item.level === 'volume')!
      const chapters = childItems(original, volume.id)

      const withSecond = fixture.repo.addPlanItem({
        parentId: null,
        level: 'volume',
        title: '第二卷 新篇'
      })
      const second = withSecond.planItems.find((item) => item.title === '第二卷 新篇')!
      const withTargetChapter = fixture.repo.addPlanItem({
        parentId: second.id,
        level: 'chapter',
        title: '归途章节'
      })
      const targetExisting = withTargetChapter.planItems.find((item) => item.title === '归途章节')!
      // Non-dense target orders still append at max + 1.
      fixture.sqlite
        .prepare<[number, string]>('UPDATE plan_items SET "order" = ? WHERE id = ?')
        .run(5, targetExisting.id)

      const moved = fixture.repo.reparentPlanItem(chapters[0].id, second.id)
      expect(moved.planItems.find((item) => item.id === chapters[0].id)).toMatchObject({
        parentId: second.id,
        level: 'chapter',
        title: chapters[0].title,
        beats: chapters[0].beats,
        status: 'proposed',
        order: 6
      })
      expect(childItems(moved, volume.id).map((item) => [item.title, item.order])).toEqual([
        [chapters[1].title, 0]
      ])
      expect(BlueprintViewSchema.safeParse(moved).success).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('moves a chapter under an arc and keeps the subtree of a moved arc', () => {
    const fixture = createFixture()
    try {
      const original = fixture.repo.saveDraft(makeDraft())
      const volume = original.planItems.find((item) => item.level === 'volume')!
      const chapters = childItems(original, volume.id)

      const withArc = fixture.repo.addPlanItem({
        parentId: volume.id,
        level: 'arc',
        title: '第一条弧线'
      })
      const arc = withArc.planItems.find((item) => item.title === '第一条弧线')!
      const movedChapter = fixture.repo.reparentPlanItem(chapters[0].id, arc.id)
      expect(movedChapter.planItems.find((item) => item.id === chapters[0].id)).toMatchObject({
        parentId: arc.id,
        level: 'chapter',
        order: 0
      })
      expect(childItems(movedChapter, volume.id).map((item) => [item.title, item.order])).toEqual([
        ['第二章 无光之城', 0],
        ['第一条弧线', 1]
      ])

      const withSecond = fixture.repo.addPlanItem({
        parentId: null,
        level: 'volume',
        title: '第二卷 新篇'
      })
      const second = withSecond.planItems.find((item) => item.title === '第二卷 新篇')!
      const movedArc = fixture.repo.reparentPlanItem(arc.id, second.id)
      expect(movedArc.planItems.find((item) => item.id === arc.id)).toMatchObject({
        parentId: second.id,
        level: 'arc',
        order: 0
      })
      // The chapter under the arc travels with it.
      expect(movedArc.planItems.find((item) => item.id === chapters[0].id)).toMatchObject({
        parentId: arc.id,
        level: 'chapter'
      })
    } finally {
      dispose(fixture)
    }
  })

  it('rejects invalid hierarchy moves and missing nodes or parents', () => {
    const fixture = createFixture()
    try {
      const original = fixture.repo.saveDraft(makeDraft())
      const volume = original.planItems.find((item) => item.level === 'volume')!
      const chapters = childItems(original, volume.id)
      const withArc = fixture.repo.addPlanItem({
        parentId: volume.id,
        level: 'arc',
        title: '第一条弧线'
      })
      const arc = withArc.planItems.find((item) => item.title === '第一条弧线')!
      const withSecond = fixture.repo.addPlanItem({
        parentId: null,
        level: 'volume',
        title: '第二卷 新篇'
      })
      const second = withSecond.planItems.find((item) => item.title === '第二卷 新篇')!
      const withArc2 = fixture.repo.addPlanItem({
        parentId: volume.id,
        level: 'arc',
        title: '第二条弧线'
      })
      const arc2 = withArc2.planItems.find((item) => item.title === '第二条弧线')!
      const before = countRows(fixture.sqlite, 'plan_items')

      const cases: Array<[string, string | null]> = [
        [chapters[0].id, null],
        [arc.id, null],
        [volume.id, second.id],
        [chapters[0].id, chapters[1].id],
        [arc2.id, arc.id]
      ]
      for (const [id, parentId] of cases) {
        const error = captureAppError(() => fixture.repo.reparentPlanItem(id, parentId))
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe('规划层级无效')
      }

      const missingNode = captureAppError(() => fixture.repo.reparentPlanItem('missing', second.id))
      expect(missingNode.code).toBe('NOT_FOUND')
      expect(missingNode.message).toBe('规划项不存在')

      const missingParent = captureAppError(() =>
        fixture.repo.reparentPlanItem(chapters[0].id, 'missing')
      )
      expect(missingParent.code).toBe('NOT_FOUND')
      expect(missingParent.message).toBe('父规划项不存在')

      expect(countRows(fixture.sqlite, 'plan_items')).toBe(before)
      expect(
        childItems(fixture.repo.get()!, volume.id).map((item) => item.title)
      ).toEqual(['第一章 雨夜低语', '第二章 无光之城', '第一条弧线', '第二条弧线'])
    } finally {
      dispose(fixture)
    }
  })

  it('treats moving to the current parent as a no-op', () => {
    const fixture = createFixture()
    try {
      const original = fixture.repo.saveDraft(makeDraft())
      const volume = original.planItems.find((item) => item.level === 'volume')!
      const chapters = childItems(original, volume.id)

      const unchanged = fixture.repo.reparentPlanItem(chapters[0].id, volume.id)
      expect(childItems(unchanged, volume.id).map((item) => [item.title, item.order])).toEqual([
        ['第一章 雨夜低语', 0],
        ['第二章 无光之城', 1]
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('rejects moving a node under itself or one of its descendants', () => {
    const fixture = createFixture()
    try {
      const original = fixture.repo.saveDraft(makeDraft())
      const volume = original.planItems.find((item) => item.level === 'volume')!
      const withSecond = fixture.repo.addPlanItem({
        parentId: null,
        level: 'volume',
        title: '第二卷 新篇'
      })
      const second = withSecond.planItems.find((item) => item.title === '第二卷 新篇')!
      const withArc = fixture.repo.addPlanItem({
        parentId: second.id,
        level: 'arc',
        title: '弧线'
      })
      const arc = withArc.planItems.find((item) => item.title === '弧线')!
      // Deliberately corrupt the tree into a cycle: volume -> arc -> volume.
      fixture.sqlite
        .prepare<[string, string]>('UPDATE plan_items SET parent_id = ? WHERE id = ?')
        .run(arc.id, volume.id)

      const error = captureAppError(() => fixture.repo.reparentPlanItem(arc.id, volume.id))
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('不能移动到自身或子节点下')
      const arcRow = fixture.sqlite
        .prepare<[string], { parent_id: string | null }>(
          'SELECT parent_id FROM plan_items WHERE id = ?'
        )
        .get(arc.id)
      expect(arcRow?.parent_id).toBe(second.id)
    } finally {
      dispose(fixture)
    }
  })

  it('locks reparenting once a volume or chapter row is materialized', () => {
    const fixture = createFixture()
    try {
      const original = fixture.repo.saveDraft(makeDraft())
      const volume = original.planItems.find((item) => item.level === 'volume')!
      const chapters = childItems(original, volume.id)
      const withSecond = fixture.repo.addPlanItem({
        parentId: null,
        level: 'volume',
        title: '第二卷 新篇'
      })
      const second = withSecond.planItems.find((item) => item.title === '第二卷 新篇')!
      const now = nowIso()
      fixture.sqlite
        .prepare<[string, string, number, string, string]>(
          'INSERT INTO volumes (id, title, "order", created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(volume.id, volume.title, 0, now, now)

      for (const parentId of [second.id, volume.id]) {
        const error = captureAppError(() =>
          fixture.repo.reparentPlanItem(chapters[0].id, parentId)
        )
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe('章节已开始生成，不能直接修改规划')
      }
      const row = fixture.sqlite
        .prepare<[string], { parent_id: string | null; order: number }>(
          'SELECT parent_id, "order" FROM plan_items WHERE id = ?'
        )
        .get(chapters[0].id)
      expect(row).toEqual({ parent_id: volume.id, order: 0 })
    } finally {
      dispose(fixture)
    }
  })
})
