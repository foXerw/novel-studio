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

/** Materialized chapter fixture: the starting state for every draft-flow test. */
function createMaterializedFixture(): ChapterFixture {
  const fixture = createChapterFixture()
  fixture.chapters.materializeFromPlan()
  return fixture
}

const draftMeta = {
  model: 'm',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

interface RawAuditRow {
  entity_type: string
  entity_id: string | null
  action: string
  actor: string
}

function readAuditRows(sqlite: SqliteDatabase): RawAuditRow[] {
  return sqlite
    .prepare<[], RawAuditRow>(
      'SELECT entity_type, entity_id, action, actor FROM audit_log ORDER BY rowid'
    )
    .all()
}

interface DraftFixture extends ChapterFixture {
  chapterId: string
  revisionId: string
  /** Current `project.ledger_version`. */
  projectLedgerVersion(): number
  /** Raw `audit_log` rows, keeping their snake_case column names. */
  auditRows(): RawAuditRow[]
  /**
   * Builds the invalid state the real API cannot produce — a draft revision
   * with no matching staged summary — then attempts to commit it.
   */
  commitWithoutSummary(): void
}

/** Materialized fixture with one AI draft on the first chapter. */
function createDraftFixture(): DraftFixture {
  const fixture = createMaterializedFixture()
  const chapterId = fixture.chapters.list()[0]!.id
  const draft = fixture.chapters.createDraft(
    chapterId,
    { content: '雨落在城墙上，钟声的结尾。', summary: '第一章摘要。' },
    draftMeta
  )
  const revisionId = draft.revision!.id

  return {
    ...fixture,
    chapterId,
    revisionId,
    projectLedgerVersion(): number {
      return (
        fixture.sqlite
          .prepare<[], { ledger_version: number }>('SELECT ledger_version FROM project')
          .get()?.ledger_version ?? 0
      )
    },
    auditRows(): RawAuditRow[] {
      return readAuditRows(fixture.sqlite)
    },
    commitWithoutSummary(): void {
      fixture.sqlite
        .prepare<[string]>(
          "UPDATE summaries SET status = 'superseded' WHERE scope = 'chapter' AND target_id = ? AND level = 1 AND status = 'draft'"
        )
        .run(chapterId)
      fixture.chapters.commit(chapterId, revisionId)
    }
  }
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

describe('ChapterRepository.createDraft', () => {
  it('creates a draft revision and a draft summary; later drafts supersede the old draft summary', () => {
    const fixture = createMaterializedFixture()
    try {
      const chapter = fixture.chapters.list()[0]!
      const first = fixture.chapters.createDraft(
        chapter.id,
        { content: '雨落在城墙上。', summary: '守夜人发现钟声停了。' },
        draftMeta
      )
      expect(first.revision).toMatchObject({
        revisionNo: 1,
        status: 'draft',
        content: '雨落在城墙上。',
        source: 'ai',
        model: 'm',
        promptVersionId: 'chapter.generate.v1',
        wordCount: 7,
        analysisStatus: 'none',
        analysisError: null
      })
      expect(first.summary).toBe('守夜人发现钟声停了。')
      expect(first.chapter.status).toBe('drafting')
      expect(first.chapter.wordCount).toBe(7)
      // The plan title stays authoritative; creating a draft never renames it.
      expect(first.chapter.title).toBe('第一章 雨夜')
      expect(ChapterViewSchema.safeParse(first).success).toBe(true)

      const second = fixture.chapters.createDraft(
        chapter.id,
        { content: '第二稿。', summary: '第二稿摘要。' },
        draftMeta
      )
      expect(second.revision).toMatchObject({
        revisionNo: 2,
        parentRevisionId: first.revision!.id,
        rootRevisionId: first.revision!.id,
        content: '第二稿。'
      })
      expect(second.summary).toBe('第二稿摘要。')
      expect(second.chapter.wordCount).toBe(4)

      const summaries = fixture.sqlite
        .prepare<[], { status: string; content: string }>(
          "SELECT status, content FROM summaries WHERE scope = 'chapter' ORDER BY rowid"
        )
        .all()
      expect(summaries).toEqual([
        { status: 'superseded', content: '守夜人发现钟声停了。' },
        { status: 'draft', content: '第二稿摘要。' }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a draft created after the chapter was committed during the provider await', () => {
    const fixture = createDraftFixture()
    try {
      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      const beforeLedger = fixture.projectLedgerVersion()
      const beforeAudit = fixture.auditRows()

      const error = captureAppError(() =>
        fixture.chapters.createDraft(
          fixture.chapterId,
          { content: '迟到的生成正文。', summary: '迟到的生成摘要。' },
          draftMeta
        )
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('已定稿章节不能重新生成')

      // The rejected write is atomic: canon, revisions, summaries, ledger, and
      // audit all stay exactly as the commit left them.
      const view = fixture.chapters.get(fixture.chapterId)
      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: fixture.revisionId,
        wordCount: 13
      })
      expect(view.revision).toMatchObject({ status: 'canon', content: '雨落在城墙上，钟声的结尾。' })
      expect(view.summary).toBe('第一章摘要。')
      expect(fixture.projectLedgerVersion()).toBe(beforeLedger)
      expect(fixture.auditRows()).toEqual(beforeAudit)
      const revisionCount = fixture.sqlite
        .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM chapter_revisions')
        .get()?.count
      expect(revisionCount).toBe(1)
      const summaryRows = fixture.sqlite
        .prepare<[], { status: string }>('SELECT status FROM summaries ORDER BY rowid')
        .all()
      expect(summaryRows).toEqual([{ status: 'active' }])
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.updateDraft', () => {
  it('autosaves only draft revisions and rejects a canon revision', () => {
    const fixture = createDraftFixture()
    try {
      const view = fixture.chapters.updateDraft(
        fixture.chapterId,
        fixture.revisionId,
        '人工改过的正文。'
      )
      expect(view.revision?.content).toBe('人工改过的正文。')
      expect(view.revision?.wordCount).toBe(8)
      expect(view.chapter.wordCount).toBe(8)
      // Autosave refreshes the body only; the draft summary is not regenerated.
      expect(view.summary).toBe('第一章摘要。')

      const missing = captureAppError(() =>
        fixture.chapters.updateDraft(fixture.chapterId, 'missing', 'x')
      )
      expect(missing.code).toBe('NOT_FOUND')

      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      expect(() =>
        fixture.chapters.updateDraft(fixture.chapterId, fixture.revisionId, '迟到的自动保存')
      ).toThrow('已定稿章节不能修改')
    } finally {
      dispose(fixture)
    }
  })

  it('marks a previously analyzed revision stale and clears its error on save', () => {
    const fixture = createDraftFixture()
    try {
      fixture.sqlite
        .prepare<[string]>(
          "UPDATE chapter_revisions SET analysis_status = 'error', analysis_error = '旧错误' WHERE id = ?"
        )
        .run(fixture.revisionId)

      const view = fixture.chapters.updateDraft(
        fixture.chapterId,
        fixture.revisionId,
        '分析后的人工修改。'
      )
      expect(view.revision).toMatchObject({
        analysisStatus: 'stale',
        analysisError: null
      })

      const row = fixture.sqlite
        .prepare<[string], { analysis_status: string; analysis_error: string | null }>(
          'SELECT analysis_status, analysis_error FROM chapter_revisions WHERE id = ?'
        )
        .get(fixture.revisionId)
      expect(row).toEqual({ analysis_status: 'stale', analysis_error: null })
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository context sources', () => {
  it('returns only active summaries and the previous canon ending', () => {
    const fixture = createDraftFixture()
    try {
      const chapter1Id = fixture.chapterId
      const chapter2Id = fixture.chapters.list()[1]!.id
      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      const committed = fixture.chapters.get(chapter1Id)
      expect(committed.revision).toMatchObject({
        status: 'canon',
        content: '雨落在城墙上，钟声的结尾。'
      })
      expect(committed.summary).toBe('第一章摘要。')
      expect(ChapterViewSchema.safeParse(committed).success).toBe(true)

      fixture.chapters.createDraft(
        chapter2Id,
        { content: '第二章草稿。', summary: '第二章草稿摘要。' },
        draftMeta
      )
      const draftChapter = fixture.chapters.get(chapter2Id)
      expect(draftChapter.revision).toMatchObject({ status: 'draft', content: '第二章草稿。' })
      expect(draftChapter.summary).toBe('第二章草稿摘要。')
      expect(ChapterViewSchema.safeParse(draftChapter).success).toBe(true)

      expect(fixture.chapters.listRecentSummaries(3)).toEqual([
        {
          chapterId: chapter1Id,
          chapterOrder: 1,
          chapterTitle: '第一章 雨夜',
          content: '第一章摘要。'
        }
      ])
      expect(fixture.chapters.previousCanonContent(chapter2Id, 4)).toBe('的结尾。')
      expect(fixture.chapters.previousCanonContent(chapter1Id, 500)).toBeNull()
    } finally {
      dispose(fixture)
    }
  })

  it('bounds the summary window to chapters earlier than the target order', () => {
    const fixture = createMaterializedFixture()
    try {
      const [first, second, third] = fixture.chapters.list()
      for (const chapter of [first!, second!, third!]) {
        const draft = fixture.chapters.createDraft(
          chapter.id,
          { content: `${chapter.title}正文。`, summary: `${chapter.title}摘要。` },
          draftMeta
        )
        fixture.chapters.commit(chapter.id, draft.revision!.id)
      }

      const summaryFor = (id: string, order: number, title: string) => ({
        chapterId: id,
        chapterOrder: order,
        chapterTitle: title,
        content: `${title}摘要。`
      })

      // Default behavior is unchanged: the latest N active summaries.
      expect(fixture.chapters.listRecentSummaries(2)).toEqual([
        summaryFor(second!.id, 2, '第二章 无光之城'),
        summaryFor(third!.id, 3, '第三章 守光会')
      ])
      // The bound keeps earlier chapters eligible when writing out of order.
      expect(fixture.chapters.listRecentSummaries(2, 3)).toEqual([
        summaryFor(first!.id, 1, '第一章 雨夜'),
        summaryFor(second!.id, 2, '第二章 无光之城')
      ])
      expect(fixture.chapters.listRecentSummaries(1, 2)).toEqual([
        summaryFor(first!.id, 1, '第一章 雨夜')
      ])
      expect(fixture.chapters.listRecentSummaries(3, 1)).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('caps recent summaries to the latest canon chapters in narrative order', () => {
    const fixture = createMaterializedFixture()
    try {
      const [first, second] = fixture.chapters.list()
      const firstDraft = fixture.chapters.createDraft(
        first!.id,
        { content: '第一章正文结尾。', summary: '第一章摘要。' },
        draftMeta
      )
      fixture.chapters.commit(first!.id, firstDraft.revision!.id)
      const secondDraft = fixture.chapters.createDraft(
        second!.id,
        { content: '第二章正文结尾。', summary: '第二章摘要。' },
        draftMeta
      )
      fixture.chapters.commit(second!.id, secondDraft.revision!.id)

      expect(fixture.chapters.listRecentSummaries(1)).toEqual([
        {
          chapterId: second!.id,
          chapterOrder: 2,
          chapterTitle: '第二章 无光之城',
          content: '第二章摘要。'
        }
      ])
      expect(
        fixture.chapters.listRecentSummaries(10).map((summary) => summary.chapterOrder)
      ).toEqual([1, 2])
      expect(fixture.chapters.previousCanonContent(second!.id, 5)).toBe('正文结尾。')
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.commit', () => {
  it('commits atomically and exposes the canon revision and active summary', () => {
    const fixture = createDraftFixture()
    try {
      const before = fixture.projectLedgerVersion()
      const view = fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: fixture.revisionId,
        wordCount: 13,
        verifiedLedgerVersion: before + 1
      })
      expect(view.revision).toMatchObject({
        id: fixture.revisionId,
        status: 'canon',
        approvedAt: expect.any(String)
      })
      expect(view.summary).toBe('第一章摘要。')
      expect(ChapterViewSchema.safeParse(view).success).toBe(true)
      expect(fixture.projectLedgerVersion()).toBe(before + 1)
      expect(fixture.auditRows()).toContainEqual(
        expect.objectContaining({ entity_type: 'chapter', action: 'approve', actor: 'user' })
      )

      const activeSummary = fixture.sqlite
        .prepare<[], { id: string; status: string; version: number }>(
          "SELECT id, status, version FROM summaries WHERE scope = 'chapter' AND status = 'active'"
        )
        .get()
      expect(activeSummary).toEqual({
        id: view.chapter.summaryId,
        status: 'active',
        version: 1
      })
    } finally {
      dispose(fixture)
    }
  })

  it('rejects empty and whitespace-only drafts without side effects', () => {
    const fixture = createMaterializedFixture()
    try {
      const chapterId = fixture.chapters.list()[0]!.id
      const ledgerVersion = (): number =>
        fixture.sqlite
          .prepare<[], { ledger_version: number }>('SELECT ledger_version FROM project')
          .get()?.ledger_version ?? -1
      const summaryRows = (): { id: string; status: string; content: string }[] =>
        fixture.sqlite
          .prepare<[], { id: string; status: string; content: string }>(
            'SELECT id, status, content FROM summaries ORDER BY rowid'
          )
          .all()
      const beforeLedger = ledgerVersion()
      const beforeAudit = readAuditRows(fixture.sqlite)

      for (const content of ['', '  \n\t ']) {
        const draft = fixture.chapters.createDraft(
          chapterId,
          { content, summary: '空稿摘要。' },
          draftMeta
        )
        const error = captureAppError(() =>
          fixture.chapters.commit(chapterId, draft.revision!.id)
        )
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe('正文不能为空，无法定稿')

        const view = fixture.chapters.get(chapterId)
        expect(view.chapter.status).toBe('drafting')
        expect(view.revision).toMatchObject({ id: draft.revision!.id, status: 'draft' })
        expect(ledgerVersion()).toBe(beforeLedger)
        expect(readAuditRows(fixture.sqlite).filter((row) => row.entity_type === 'chapter')).toEqual(
          beforeAudit.filter((row) => row.entity_type === 'chapter')
        )
      }

      // Draft summaries stay staged, never active.
      expect(summaryRows().every((row) => row.status !== 'active')).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a second commit and a draft without a summary', () => {
    const committed = createDraftFixture()
    try {
      committed.chapters.commit(committed.chapterId, committed.revisionId)
      const error = captureAppError(() =>
        committed.chapters.commit(committed.chapterId, committed.revisionId)
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('章节已经定稿')
    } finally {
      dispose(committed)
    }

    // A separate fixture stages a draft revision without a matching summary.
    const noSummary = createDraftFixture()
    try {
      const before = noSummary.projectLedgerVersion()
      const error = captureAppError(() => noSummary.commitWithoutSummary())
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('缺少本章摘要')
      // The rejected commit is atomic: no canon, ledger, or audit side effects.
      expect(noSummary.chapters.get(noSummary.chapterId).chapter.status).toBe('drafting')
      expect(noSummary.projectLedgerVersion()).toBe(before)
      expect(noSummary.auditRows().filter((row) => row.entity_type === 'chapter')).toEqual([])
    } finally {
      dispose(noSummary)
    }
  })

  it('supersedes the prior canon revision and active summary on a later commit', () => {
    const fixture = createDraftFixture()
    try {
      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      const firstLedger = fixture.projectLedgerVersion()
      const firstSummaryId = fixture.chapters.get(fixture.chapterId).chapter.summaryId

      // `createDraft` refuses canon chapters, so stage the legacy re-draft
      // state directly: a second draft revision, its staged summary, and a
      // `drafting` chapter row. This exercises commit's supersession branch.
      const secondRevisionId = newId()
      const secondSummaryId = newId()
      const stagedAt = nowIso()
      fixture.sqlite
        .prepare<[string, string, string, number, string]>(
          `INSERT INTO chapter_revisions (
             id, chapter_id, revision_no, content_text, format, source, status, word_count, created_at
           ) VALUES (?, ?, 2, ?, 'markdown', 'ai', 'draft', ?, ?)`
        )
        .run(secondRevisionId, fixture.chapterId, '第二稿正文。', 6, stagedAt)
      fixture.sqlite
        .prepare<[string, string, string, string, string, string]>(
          `INSERT INTO summaries (
             id, scope, target_id, level, content, source_revision_ids_json,
             version, status, created_at, updated_at
           ) VALUES (?, 'chapter', ?, 1, ?, ?, 1, 'draft', ?, ?)`
        )
        .run(
          secondSummaryId,
          fixture.chapterId,
          '第二稿摘要。',
          JSON.stringify([secondRevisionId]),
          stagedAt,
          stagedAt
        )
      fixture.sqlite
        .prepare<[string]>("UPDATE chapters SET status = 'drafting' WHERE id = ?")
        .run(fixture.chapterId)

      const view = fixture.chapters.commit(fixture.chapterId, secondRevisionId)
      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: secondRevisionId,
        verifiedLedgerVersion: firstLedger + 1
      })
      expect(view.summary).toBe('第二稿摘要。')
      expect(fixture.projectLedgerVersion()).toBe(firstLedger + 1)

      const revisions = fixture.sqlite
        .prepare<[], { id: string; status: string }>(
          'SELECT id, status FROM chapter_revisions ORDER BY revision_no'
        )
        .all()
      expect(revisions).toEqual([
        { id: fixture.revisionId, status: 'superseded' },
        { id: secondRevisionId, status: 'canon' }
      ])

      const summaryRows = fixture.sqlite
        .prepare<[], { id: string; content: string; status: string; version: number }>(
          'SELECT id, content, status, version FROM summaries ORDER BY rowid'
        )
        .all()
      expect(summaryRows).toEqual([
        { id: firstSummaryId, content: '第一章摘要。', status: 'superseded', version: 1 },
        { id: view.chapter.summaryId, content: '第二稿摘要。', status: 'active', version: 2 }
      ])
      expect(fixture.auditRows().filter((row) => row.entity_type === 'chapter')).toHaveLength(2)
    } finally {
      dispose(fixture)
    }
  })

  it('treats a draft summary that does not cite the revision as missing', () => {
    const fixture = createDraftFixture()
    try {
      fixture.sqlite
        .prepare<[string, string]>(
          "UPDATE summaries SET source_revision_ids_json = ? WHERE scope = 'chapter' AND target_id = ? AND level = 1 AND status = 'draft'"
        )
        .run(JSON.stringify(['another-revision']), fixture.chapterId)

      const error = captureAppError(() =>
        fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('缺少本章摘要')
    } finally {
      dispose(fixture)
    }
  })

  it('rejects unknown, foreign, non-draft revisions and unapproved plan items', () => {
    const fixture = createMaterializedFixture()
    try {
      const [first, second] = fixture.chapters.list()
      const draft = fixture.chapters.createDraft(
        first!.id,
        { content: '第一章正文。', summary: '第一章摘要。' },
        draftMeta
      )
      const revisionId = draft.revision!.id

      const missingChapter = captureAppError(() => fixture.chapters.commit('missing', revisionId))
      expect(missingChapter.code).toBe('NOT_FOUND')
      expect(missingChapter.message).toBe('章节不存在')

      const missingRevision = captureAppError(() => fixture.chapters.commit(first!.id, 'missing'))
      expect(missingRevision.code).toBe('NOT_FOUND')
      expect(missingRevision.message).toBe('版本不存在')

      const foreignRevision = captureAppError(() => fixture.chapters.commit(second!.id, revisionId))
      expect(foreignRevision.code).toBe('INVALID_INPUT')
      expect(foreignRevision.message).toBe('版本不属于该章节')

      fixture.sqlite
        .prepare<[string]>("UPDATE chapter_revisions SET status = 'superseded' WHERE id = ?")
        .run(revisionId)
      const nonDraftRevision = captureAppError(() => fixture.chapters.commit(first!.id, revisionId))
      expect(nonDraftRevision.code).toBe('INVALID_INPUT')
      expect(nonDraftRevision.message).toBe('只能定稿草稿版本')

      fixture.sqlite
        .prepare<[string]>("UPDATE chapter_revisions SET status = 'draft' WHERE id = ?")
        .run(revisionId)
      fixture.sqlite
        .prepare<[string]>("UPDATE plan_items SET status = 'proposed' WHERE id = ?")
        .run(first!.id)
      const unapprovedPlan = captureAppError(() => fixture.chapters.commit(first!.id, revisionId))
      expect(unapprovedPlan.code).toBe('INVALID_INPUT')
      expect(unapprovedPlan.message).toBe('章节规划未批准')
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
