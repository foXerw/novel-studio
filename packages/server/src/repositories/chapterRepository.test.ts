import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  ChapterListItemSchema,
  ChapterViewSchema,
  newId,
  nowIso,
  type BlueprintDraft,
  type StoryContract
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { BlueprintRepository } from './blueprintRepository'
import { ChapterRepository } from './chapterRepository'

const storyContract: StoryContract = {
  genre: '奇幻',
  tone: '温暖而神秘',
  themes: ['成长', '身份认同'],
  audience: '青少年与成年奇幻读者',
  endingDirection: '少年接受光影共存，选择守护两个世界'
}

/**
 * Two-volume/three-chapter plan used by every materialization test. The plan
 * repository assigns root plan-item orders 0/1 and chapter orders 0/1 within
 * each parent, so materialized chapter order must be volume order then
 * plan-item order: 雨夜, 无光之城, 守光会.
 */
function makeDraft(): BlueprintDraft {
  return {
    premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
    storyContract: { ...storyContract, themes: [...storyContract.themes] },
    entities: [],
    bibleEntries: [],
    anchors: [
      {
        title: '雨夜初遇',
        description: '少年第一次听见影子说话',
        type: 'event',
        hardness: 'must'
      }
    ],
    plan: [
      {
        key: 'v1',
        level: 'volume',
        title: '第一卷 雨夜启程',
        summary: '少年发现自己能与影子对话。',
        beats: [],
        children: [
          {
            key: 'v1c1',
            level: 'chapter',
            title: '第一章 雨夜',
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
      },
      {
        key: 'v2',
        level: 'volume',
        title: '第二卷 守光会',
        summary: '守光会的阴影浮出水面。',
        beats: [],
        children: [
          {
            key: 'v2c1',
            level: 'chapter',
            title: '第三章 守光会',
            summary: '少年直面守光会的秘密。',
            beats: ['会面', '真相'],
            children: []
          }
        ]
      }
    ]
  }
}

interface ChapterFixture {
  dir: string
  sqlite: SqliteDatabase
  chapters: ChapterRepository
  blueprint: BlueprintRepository
  projectId: string
}

/**
 * Creates a project database plus an approved two-volume/three-chapter plan.
 * Approval flows through `BlueprintRepository` so the fixture exercises the
 * same `plan_items.status` state the real app produces.
 */
function createChapterFixture(
  options: { planStatus?: 'approved' | 'proposed' } = {}
): ChapterFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-chapter-repo-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)

  const projectId = newId()
  const now = nowIso()
  sqlite
    .prepare<[string, string, string, string]>(
      'INSERT INTO project (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)'
    )
    .run(projectId, '测试项目', now, now)

  const blueprint = new BlueprintRepository(sqlite)
  const blueprintView = blueprint.saveDraft(makeDraft())
  if (options.planStatus !== 'proposed') {
    for (const anchor of blueprintView.anchors.filter((item) => item.hardness === 'must')) {
      blueprint.approveAnchor(anchor.id)
    }
    blueprint.approve()
  }

  return { dir, sqlite, chapters: new ChapterRepository(sqlite), blueprint, projectId }
}

function dispose(fixture: ChapterFixture): void {
  fixture.sqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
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

interface RawChapterRow {
  id: string
  title: string
  sort_order: number
  volume_id: string | null
  status: string
  consistency_status: string
  verified_ledger_version: number | null
  word_count: number
}

function readChapterRows(sqlite: SqliteDatabase): RawChapterRow[] {
  return sqlite
    .prepare<[], RawChapterRow>(
      'SELECT id, title, "order" AS sort_order, volume_id, status, consistency_status, verified_ledger_version, word_count FROM chapters ORDER BY "order"'
    )
    .all()
}

describe('ChapterRepository.materializeFromPlan', () => {
  it('materializes approved volume/chapter plan items once with dense order', () => {
    const fixture = createChapterFixture()
    try {
      expect(fixture.chapters.materializeFromPlan()).toBe(5) // 2 volumes + 3 chapters
      expect(fixture.chapters.list().map((chapter) => [chapter.order, chapter.title])).toEqual([
        [1, '第一章 雨夜'],
        [2, '第二章 无光之城'],
        [3, '第三章 守光会']
      ])
      expect(fixture.chapters.materializeFromPlan()).toBe(0)
      expect(fixture.chapters.list()).toHaveLength(3)

      const chapterRows = readChapterRows(fixture.sqlite)
      expect(chapterRows.map((row) => row.sort_order)).toEqual([1, 2, 3])
      expect(chapterRows.every((row) => row.status === 'planned')).toBe(true)
      expect(chapterRows.every((row) => row.consistency_status === 'ok')).toBe(true)
      expect(chapterRows.every((row) => row.verified_ledger_version === 0)).toBe(true)
      expect(chapterRows.every((row) => row.word_count === 0)).toBe(true)

      // Volume/chapter ids mirror approved plan-item ids; volume order uses the
      // plan item's order.
      const planRows = fixture.sqlite
        .prepare<[], { id: string; title: string; level: string; sort_order: number }>(
          'SELECT id, title, level, "order" AS sort_order FROM plan_items ORDER BY "order", rowid'
        )
        .all()
      const planIdByTitle = new Map(planRows.map((row) => [row.title, row.id]))
      const volumeRows = fixture.sqlite
        .prepare<[], { id: string; title: string; sort_order: number }>(
          'SELECT id, title, "order" AS sort_order FROM volumes ORDER BY "order"'
        )
        .all()
      expect(volumeRows.map((row) => row.id)).toEqual([
        planIdByTitle.get('第一卷 雨夜启程'),
        planIdByTitle.get('第二卷 守光会')
      ])
      expect(volumeRows.map((row) => row.sort_order)).toEqual([0, 1])
      expect(chapterRows.map((row) => row.id)).toEqual([
        planIdByTitle.get('第一章 雨夜'),
        planIdByTitle.get('第二章 无光之城'),
        planIdByTitle.get('第三章 守光会')
      ])
      expect(chapterRows[0]?.volume_id).toBe(planIdByTitle.get('第一卷 雨夜启程'))
      expect(chapterRows[1]?.volume_id).toBe(planIdByTitle.get('第一卷 雨夜启程'))
      expect(chapterRows[2]?.volume_id).toBe(planIdByTitle.get('第二卷 守光会'))

      for (const chapter of fixture.chapters.list()) {
        expect(ChapterListItemSchema.safeParse(chapter).success).toBe(true)
      }
    } finally {
      dispose(fixture)
    }
  })

  it('does not materialize proposed plan items', () => {
    const fixture = createChapterFixture({ planStatus: 'proposed' })
    try {
      expect(fixture.chapters.materializeFromPlan()).toBe(0)
      expect(fixture.chapters.list()).toEqual([])
      const countRows = (table: string): number =>
        fixture.sqlite.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`).get()
          ?.count ?? 0
      expect(countRows('volumes')).toBe(0)
      expect(countRows('chapters')).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('inserts a chapter with a null volume when its parent volume is not approved', () => {
    const fixture = createChapterFixture()
    try {
      const firstVolume = fixture.sqlite
        .prepare<[], { id: string }>(
          'SELECT id FROM plan_items WHERE level = \'volume\' ORDER BY "order" LIMIT 1'
        )
        .get()
      expect(firstVolume).toBeDefined()
      fixture.sqlite
        .prepare<[string]>("UPDATE plan_items SET status = 'proposed' WHERE id = ?")
        .run(firstVolume!.id)

      // One approved volume + all three approved chapters.
      expect(fixture.chapters.materializeFromPlan()).toBe(4)

      const rows = fixture.chapters.list()
      expect(rows).toHaveLength(3)
      expect(rows.find((chapter) => chapter.title === '第一章 雨夜')?.volumeId).toBeNull()
      expect(rows.find((chapter) => chapter.title === '第二章 无光之城')?.volumeId).toBeNull()
      const secondVolume = fixture.sqlite
        .prepare<[], { id: string }>(
          'SELECT id FROM plan_items WHERE level = \'volume\' ORDER BY "order" DESC LIMIT 1'
        )
        .get()
      expect(rows.find((chapter) => chapter.title === '第三章 守光会')?.volumeId).toBe(
        secondVolume?.id
      )
      expect(rows.map((chapter) => chapter.order)).toEqual([1, 2, 3])
    } finally {
      dispose(fixture)
    }
  })

  it('never updates existing chapters when the plan item changes', () => {
    const fixture = createChapterFixture()
    try {
      expect(fixture.chapters.materializeFromPlan()).toBe(5)
      fixture.sqlite
        .prepare<[string]>("UPDATE plan_items SET title = ? WHERE title = '第一章 雨夜'")
        .run('第一章 改名')

      expect(fixture.chapters.materializeFromPlan()).toBe(0)
      expect(fixture.chapters.list().map((chapter) => chapter.title)).toEqual([
        '第一章 雨夜',
        '第二章 无光之城',
        '第三章 守光会'
      ])
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.list/get', () => {
  it('returns plan beats and the volume title in one chapter view', () => {
    const fixture = createChapterFixture()
    try {
      fixture.chapters.materializeFromPlan()
      const first = fixture.chapters.list()[0]!
      const view = fixture.chapters.get(first.id)
      expect(view).toMatchObject({
        chapter: {
          title: '第一章 雨夜',
          volumeTitle: '第一卷 雨夜启程',
          status: 'planned',
          wordCount: 0
        },
        plan: {
          title: '第一章 雨夜',
          summary: '少年第一次听见影子说话。',
          beats: ['雨夜相遇', '影子开口']
        },
        revision: null,
        summary: null
      })
      expect(view.chapter.id).toBe(first.id)
      expect(view.chapter.order).toBe(1)
      expect(view.chapter.canonRevisionId).toBeNull()
      expect(view.chapter.consistencyStatus).toBe('ok')
      expect(view.chapter.verifiedLedgerVersion).toBe(0)
      expect(ChapterViewSchema.safeParse(view).success).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('throws NOT_FOUND for an unknown chapter', () => {
    const fixture = createChapterFixture()
    try {
      const error = captureAppError(() => fixture.chapters.get('missing'))
      expect(error.code).toBe('NOT_FOUND')
    } finally {
      dispose(fixture)
    }
  })
})

describe('BlueprintRepository chapter lock', () => {
  it('blocks blueprint regeneration and plan-item edits once chapters exist', () => {
    const fixture = createChapterFixture()
    try {
      fixture.chapters.materializeFromPlan()
      expect(() => fixture.blueprint.saveDraft(makeDraft())).toThrow(
        '已有章节草稿或定稿，不能重新生成蓝图'
      )
      const chapterPlanId = fixture.chapters.list()[0]!.id
      expect(() =>
        fixture.blueprint.updatePlanItem(chapterPlanId, { title: '改名' })
      ).toThrow('章节已开始生成，不能直接修改规划')
    } finally {
      dispose(fixture)
    }
  })
})
