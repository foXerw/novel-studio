import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { AnchorRepository } from './anchors'
import { AuditRepository } from './audit'
import { BibleRepository } from './bible'
import { EntityRepository } from './entities'
import { PlanRepository } from './plans'

interface RepositoriesFixture {
  dir: string
  sqlite: SqliteDatabase
  entities: EntityRepository
  bible: BibleRepository
  anchors: AnchorRepository
  plans: PlanRepository
  audit: AuditRepository
}

function createFixture(): RepositoriesFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-repositories-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)
  return {
    dir,
    sqlite,
    entities: new EntityRepository(sqlite),
    bible: new BibleRepository(sqlite),
    anchors: new AnchorRepository(sqlite),
    plans: new PlanRepository(sqlite),
    audit: new AuditRepository(sqlite)
  }
}

function dispose(fixture: RepositoriesFixture): void {
  fixture.sqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

describe('EntityRepository', () => {
  it('creates, lists, finds, and updates entities with aliases', () => {
    const fixture = createFixture()
    try {
      const created = fixture.entities.create({
        type: 'character',
        name: '林澈',
        aliases: ['阿澈', '小澈'],
        summary: '主角'
      })

      expect(created.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
      expect(created).toMatchObject({
        type: 'character',
        name: '林澈',
        aliases: ['阿澈', '小澈'],
        summary: '主角',
        status: 'active'
      })
      expect(Number.isFinite(Date.parse(created.createdAt))).toBe(true)
      expect(created.createdAt.endsWith('Z')).toBe(true)

      expect(fixture.entities.list()).toEqual([created])
      expect(fixture.entities.findById(created.id)).toEqual(created)
      expect(fixture.entities.findById('missing')).toBeNull()

      const updated = fixture.entities.update(created.id, {
        name: '林澈（修订）',
        summary: '修订后的主角',
        aliases: ['阿澈']
      })

      expect(updated).toMatchObject({
        id: created.id,
        name: '林澈（修订）',
        summary: '修订后的主角',
        aliases: ['阿澈'],
        status: 'active'
      })
      expect(updated.updatedAt >= created.updatedAt).toBe(true)
      expect(fixture.entities.findById(created.id)).toEqual(updated)

      const aliasRows = fixture.sqlite
        .prepare<[string], { alias: string }>(
          'SELECT alias FROM entity_aliases WHERE entity_id = ? ORDER BY rowid'
        )
        .all(created.id)
        .map((row) => row.alias)
      expect(aliasRows).toEqual(['阿澈'])
    } finally {
      dispose(fixture)
    }
  })

  it('enforces alias uniqueness per entity and rolls back a duplicate create', () => {
    const fixture = createFixture()
    try {
      const first = fixture.entities.create({
        type: 'character',
        name: '林澈',
        aliases: ['同名']
      })
      const second = fixture.entities.create({
        type: 'character',
        name: '苏晚',
        aliases: ['同名']
      })

      expect(first.id).not.toBe(second.id)
      expect(fixture.entities.list()).toHaveLength(2)

      expect(() =>
        fixture.entities.create({
          type: 'location',
          name: '失败地点',
          aliases: ['重复', '重复']
        })
      ).toThrow(/UNIQUE/)
      expect(fixture.entities.list()).toHaveLength(2)
    } finally {
      dispose(fixture)
    }
  })
})

describe('BibleRepository', () => {
  it('creates, lists, and updates Bible entries', () => {
    const fixture = createFixture()
    try {
      const entity = fixture.entities.create({ type: 'character', name: '林澈' })
      const entry = fixture.bible.create({
        entityId: null,
        kind: 'rule',
        title: '灵气守恒',
        content: '灵气不会凭空产生或消失。'
      })

      expect(entry).toMatchObject({
        entityId: null,
        kind: 'rule',
        title: '灵气守恒',
        content: '灵气不会凭空产生或消失。',
        status: 'active'
      })
      expect(Number.isFinite(Date.parse(entry.createdAt))).toBe(true)

      const linked = fixture.bible.create({
        entityId: entity.id,
        kind: 'trait',
        title: '性格',
        content: '谨慎但有好奇心'
      })
      expect(linked.entityId).toBe(entity.id)

      expect(fixture.bible.list()).toEqual([entry, linked])

      const updated = fixture.bible.update(entry.id, {
        title: '灵气守恒（修订）',
        content: '修订后的规则。',
        status: 'superseded'
      })
      expect(updated).toMatchObject({
        id: entry.id,
        title: '灵气守恒（修订）',
        content: '修订后的规则。',
        status: 'superseded'
      })
      expect(fixture.bible.list()[0]).toEqual(updated)
    } finally {
      dispose(fixture)
    }
  })
})

describe('AnchorRepository', () => {
  it('creates anchors and approve() sets approved_at', () => {
    const fixture = createFixture()
    try {
      const anchor = fixture.anchors.create({
        title: '主角获得灵视',
        description: '林澈第一次看见村长身上的黑气',
        type: 'event',
        hardness: 'must'
      })

      expect(anchor).toMatchObject({
        title: '主角获得灵视',
        description: '林澈第一次看见村长身上的黑气',
        type: 'event',
        hardness: 'must',
        status: 'planned',
        approvedAt: null
      })

      const approved = fixture.anchors.approve(anchor.id)
      expect(approved.approvedAt).not.toBeNull()
      expect(Number.isFinite(Date.parse(approved.approvedAt as string))).toBe(true)
      expect(approved.updatedAt >= anchor.updatedAt).toBe(true)

      const updated = fixture.anchors.update(anchor.id, {
        title: '主角觉醒了灵视',
        hardness: 'should',
        status: 'achieved'
      })
      expect(updated).toMatchObject({
        id: anchor.id,
        title: '主角觉醒了灵视',
        hardness: 'should',
        status: 'achieved'
      })
      expect(updated.approvedAt).toBe(approved.approvedAt)
      expect(fixture.anchors.list()).toEqual([updated])
    } finally {
      dispose(fixture)
    }
  })
})

describe('PlanRepository', () => {
  it('replaces the plan tree atomically and keeps parent links', () => {
    const fixture = createFixture()
    try {
      const volumeId = newId()
      const chapterId = newId()
      fixture.plans.replaceTree([
        {
          id: volumeId,
          parentId: null,
          level: 'volume',
          title: '第一卷',
          summary: '废土开端',
          beats: [],
          order: 0
        },
        {
          id: chapterId,
          parentId: volumeId,
          level: 'chapter',
          title: '第一章',
          summary: '黑气',
          beats: ['林澈进村', '初次看见黑气'],
          order: 0
        }
      ])

      const before = fixture.plans.list()
      expect(before).toHaveLength(2)
      expect(before.find((item) => item.id === volumeId)).toMatchObject({
        parentId: null,
        level: 'volume',
        title: '第一卷',
        summary: '废土开端',
        status: 'proposed',
        order: 0,
        beats: []
      })
      expect(before.find((item) => item.id === chapterId)).toMatchObject({
        parentId: volumeId,
        level: 'chapter',
        title: '第一章',
        summary: '黑气',
        beats: ['林澈进村', '初次看见黑气'],
        status: 'proposed',
        order: 0
      })

      // The second insert violates the primary key and must roll back the whole
      // replace, restoring the previous tree.
      const duplicateId = newId()
      expect(() =>
        fixture.plans.replaceTree([
          { id: duplicateId, level: 'volume', title: '第二卷', order: 0 },
          { id: duplicateId, level: 'chapter', title: '第二章', order: 1 }
        ])
      ).toThrow()
      expect(fixture.plans.list()).toEqual(before)

      const newVolumeId = newId()
      fixture.plans.replaceTree([
        { id: newVolumeId, level: 'volume', title: '第三卷', order: 0 }
      ])
      expect(fixture.plans.list().map((item) => item.id)).toEqual([newVolumeId])
    } finally {
      dispose(fixture)
    }
  })
})

describe('AuditRepository', () => {
  it('appends audit entries and lists them in insertion order', () => {
    const fixture = createFixture()
    try {
      const entity = fixture.entities.create({ type: 'character', name: '林澈' })

      fixture.audit.append({
        entityType: 'entity',
        entityId: entity.id,
        action: 'create',
        afterJson: JSON.stringify({ name: '林澈' }),
        reason: '蓝图导入'
      })
      fixture.audit.append({
        entityType: 'anchor',
        entityId: null,
        action: 'approve',
        afterJson: JSON.stringify({ approved: true }),
        actor: 'ai',
        model: 'test-model',
        promptVersionId: 'prompt-v1'
      })

      const rows = fixture.audit.list()
      expect(rows).toHaveLength(2)
      expect(rows[0]).toMatchObject({
        entityType: 'entity',
        entityId: entity.id,
        action: 'create',
        actor: 'user',
        reason: '蓝图导入'
      })
      expect(rows[1]).toMatchObject({
        entityType: 'anchor',
        entityId: null,
        action: 'approve',
        actor: 'ai',
        model: 'test-model',
        promptVersionId: 'prompt-v1'
      })
      expect(Number.isFinite(Date.parse(rows[0].createdAt))).toBe(true)
      expect(Number.isFinite(Date.parse(rows[1].createdAt))).toBe(true)
    } finally {
      dispose(fixture)
    }
  })
})
