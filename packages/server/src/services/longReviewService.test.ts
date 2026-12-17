import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type BlueprintDraft,
  type ChapterTime,
  type ExtractedFact,
  type ExtractionCandidate,
  type FactPredicate,
  type LongReviewIssuePayload
} from '@novel-studio/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  L2_REVIEW_PROMPT_VERSION_ID,
  L2_REVIEW_SYSTEM,
  L3_REVIEW_PROMPT_VERSION_ID,
  L3_REVIEW_SYSTEM
} from '../ai/prompts'
import { FakeAiProvider } from '../ai/providers/fake'
import type { AiGenerationUsage } from '../ai/types'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import {
  L2_REPLACED_RESOLUTION_REASON,
  L3_REPLACED_RESOLUTION_REASON,
  ReviewInboxRepository
} from '../repositories/reviewInboxRepository'
import { LongReviewService } from './longReviewService'

const DRAFT_META = {
  model: 'test-model',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

const DEFAULT_CHAPTER_TIME: ChapterTime = { label: '雨夜', startTick: 10, endTick: 12 }

function makeDraft(): BlueprintDraft {
  return {
    premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
    storyContract: {
      genre: '奇幻',
      tone: '温暖而神秘',
      themes: ['成长', '身份认同'],
      audience: '青少年奇幻读者',
      endingDirection: '少年接受光影共存。'
    },
    entities: [
      {
        key: 'hero',
        type: 'character',
        name: '林昼',
        aliases: ['影子少年'],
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
        aliases: [],
        summary: '被抹去的王国残影'
      },
      {
        key: 'key',
        type: 'item',
        name: '青铜钥匙',
        aliases: [],
        summary: '开启无光之城的钥匙'
      }
    ],
    bibleEntries: [],
    anchors: [
      {
        title: '雨夜初遇',
        description: '林昼第一次听见影说话',
        type: 'event',
        hardness: 'must',
        targetChapterStart: 1,
        targetChapterEnd: 2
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
            beats: ['雨夜初遇', '影子开口'],
            children: []
          },
          {
            key: 'v1c2',
            level: 'chapter',
            title: '第二章 无光之城',
            summary: '少年跟随影子进入被抹去的城市。',
            beats: ['踏入城门', '钥匙发光'],
            children: []
          },
          {
            key: 'v1c3',
            level: 'chapter',
            title: '第三章 守光会',
            summary: '少年直面守光会的秘密。',
            beats: ['会面'],
            children: []
          }
        ]
      },
      {
        key: 'v2',
        level: 'volume',
        title: '第二卷 钟楼真相',
        summary: '少年在钟楼揭开钥匙的秘密。',
        beats: [],
        children: [
          {
            key: 'v2c1',
            level: 'chapter',
            title: '第四章 钟楼',
            summary: '少年登上钟楼。',
            beats: ['钟楼钟声'],
            children: []
          },
          {
            key: 'v2c2',
            level: 'chapter',
            title: '第五章 终局',
            summary: '少年接受光影共存。',
            beats: ['终局对决'],
            children: []
          }
        ]
      },
      {
        key: 'v3',
        level: 'volume',
        title: '第三卷 未启',
        summary: '尚未定稿的第三卷。',
        beats: [],
        children: [
          {
            key: 'v3c1',
            level: 'chapter',
            title: '第六章 未定',
            summary: '尚未规划定稿的章节。',
            beats: ['待定'],
            children: []
          }
        ]
      }
    ]
  }
}

function makeFactCandidate(
  subjectId: string,
  predicate: FactPredicate,
  overrides: Partial<Omit<ExtractedFact, 'subjectId' | 'predicate'>> = {}
): ExtractionCandidate {
  return {
    kind: 'fact',
    data: {
      subjectId,
      predicate,
      objectId: null,
      value: null,
      validFromTick: null,
      validToTick: null,
      timePrecision: 'unknown',
      narrativeMode: 'reality',
      truthStatus: 'true',
      quote: '雨落在城墙上',
      confidence: 0.92,
      ...overrides
    }
  }
}

function makeForeshadowPlantCandidate(
  title: string,
  description: string,
  quote: string
): ExtractionCandidate {
  return {
    kind: 'foreshadow',
    data: {
      action: 'plant',
      title,
      description,
      relatedEntityIds: [],
      dueByChapterOrder: 5,
      quote,
      confidence: 0.9
    }
  }
}

function markAnalysisReady(
  sqlite: SqliteDatabase,
  consistency: ConsistencyRepository,
  chapterId: string,
  revisionId: string,
  candidates: readonly ExtractionCandidate[] = []
): void {
  const revision = sqlite
    .prepare<[string], { content_text: string }>(
      'SELECT content_text FROM chapter_revisions WHERE id = ?'
    )
    .get(revisionId)
  if (revision === undefined) {
    throw new Error('测试版本不存在')
  }
  consistency.setAnalysisStatus(chapterId, revisionId, 'running')
  const runId = consistency.startExtractionRun({
    chapterId,
    revisionId,
    model: 'analysis-model',
    promptVersionId: 'chapter.extract.v1'
  })
  consistency.completeAnalysis({
    runId,
    chapterId,
    revisionId,
    expectedContent: revision.content_text,
    candidates: [...candidates],
    issues: [],
    stats: {
      chapterTime: DEFAULT_CHAPTER_TIME,
      total: candidates.length,
      pending: candidates.length,
      accepted: 0,
      rejected: 0
    }
  })
}

function commitCanonChapter(
  sqlite: SqliteDatabase,
  consistency: ConsistencyRepository,
  chapters: ChapterRepository,
  chapterId: string,
  content: string,
  summary: string,
  candidates: readonly ExtractionCandidate[] = []
): void {
  const draft = chapters.createDraft(chapterId, { content, summary }, DRAFT_META)
  const revisionId = draft.revision!.id
  markAnalysisReady(sqlite, consistency, chapterId, revisionId, candidates)
  chapters.commit(chapterId, revisionId)
}

function makeLongIssue(overrides: Partial<LongReviewIssuePayload> = {}): LongReviewIssuePayload {
  return {
    severity: 'medium',
    category: 'pacing',
    title: '节奏偏慢',
    description: '中段信息密度偏低。',
    suggestion: '压缩过场描写。',
    chapterOrder: null,
    confidence: 0.7,
    ...overrides
  }
}

function captureError(fn: () => unknown): unknown {
  try {
    fn()
  } catch (error) {
    return error
  }
  return undefined
}

async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  return undefined
}

function expectAppError(error: unknown, code: string, message: string): void {
  expect(error).toBeInstanceOf(AppError)
  expect((error as AppError).code).toBe(code)
  expect((error as AppError).message).toBe(message)
}

interface FixtureOptions {
  commitCanon?: boolean
}

interface LongReviewFixture {
  dir: string
  sqlite: SqliteDatabase
  projectId: string
  blueprints: BlueprintRepository
  chapters: ChapterRepository
  consistency: ConsistencyRepository
  inbox: ReviewInboxRepository
  service: LongReviewService
  ids: { hero: string; shadow: string; city: string; key: string }
  chapterIds: { c1: string; c2: string; c3: string; c4: string; c5: string; c6: string }
  volumeIds: { v1: string; v2: string; v3: string }
}

const activeFixtures: LongReviewFixture[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const fixture of activeFixtures.splice(0)) {
    fixture.sqlite.close()
    rmSync(fixture.dir, { recursive: true, force: true })
  }
})

function createFixture(options: FixtureOptions = {}): LongReviewFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-long-review-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)

  const projectId = newId()
  const now = nowIso()
  sqlite
    .prepare<[string, string, string, string]>(
      `INSERT INTO project (id, title, story_contract_json, created_at, updated_at)
       VALUES (?, ?, '{}', ?, ?)`
    )
    .run(projectId, '测试项目', now, now)

  const blueprints = new BlueprintRepository(sqlite)
  const saved = blueprints.saveDraft(makeDraft())
  for (const anchor of saved.anchors) {
    if (anchor.hardness === 'must') {
      blueprints.approveAnchor(anchor.id)
    }
  }
  const approved = blueprints.approve()
  const entityId = (name: string): string => {
    const entity = approved.entities.find((candidate) => candidate.name === name)
    if (entity === undefined) {
      throw new Error(`测试蓝图缺少实体：${name}`)
    }
    return entity.id
  }
  const ids = {
    hero: entityId('林昼'),
    shadow: entityId('影'),
    city: entityId('无光之城'),
    key: entityId('青铜钥匙')
  }

  const chapters = new ChapterRepository(sqlite)
  const consistency = new ConsistencyRepository(sqlite)
  const inbox = new ReviewInboxRepository(sqlite)
  chapters.materializeFromPlan()
  const list = chapters.list()
  if (list.length !== 6) {
    throw new Error(`测试蓝图应有 6 章，实际 ${list.length}`)
  }
  const byOrder = new Map(list.map((chapter) => [chapter.order, chapter]))
  const c1 = byOrder.get(1)
  const c2 = byOrder.get(2)
  const c3 = byOrder.get(3)
  const c4 = byOrder.get(4)
  const c5 = byOrder.get(5)
  const c6 = byOrder.get(6)
  if (
    c1 === undefined ||
    c2 === undefined ||
    c3 === undefined ||
    c4 === undefined ||
    c5 === undefined ||
    c6 === undefined
  ) {
    throw new Error('测试蓝图章节顺序不完整')
  }
  const v1 = c1.volumeId
  const v2 = c4.volumeId
  const v3 = c6.volumeId
  if (v1 === null || v2 === null || v3 === null) {
    throw new Error('测试蓝图缺少卷')
  }
  const chapterIds = {
    c1: c1.id,
    c2: c2.id,
    c3: c3.id,
    c4: c4.id,
    c5: c5.id,
    c6: c6.id
  }
  const volumeIds = { v1, v2, v3 }

  if (options.commitCanon !== false) {
    commitCanonChapter(
      sqlite,
      consistency,
      chapters,
      c1.id,
      '雨落在城墙上。林昼听见影说话，钟楼的信号闪烁。',
      '林昼在雨夜听见影说话。',
      [
        makeFactCandidate(ids.hero, 'has_ability', {
          value: '灵视',
          quote: '雨落在城墙上'
        }),
        makeFactCandidate(ids.hero, 'status', {
          value: '被追捕',
          truthStatus: 'claim',
          quote: '林昼听见影说话'
        }),
        makeForeshadowPlantCandidate('青铜钥匙的秘密', '钥匙会开启无光之城。', '钟楼的信号')
      ]
    )
    commitCanonChapter(
      sqlite,
      consistency,
      chapters,
      c2.id,
      '林昼跟随影进入无光之城，城门紧闭。',
      '林昼跟随影进入无光之城。'
    )
    commitCanonChapter(
      sqlite,
      consistency,
      chapters,
      c4.id,
      '林昼登上钟楼，钟楼的信号再次响起。',
      '林昼在钟楼发现青铜钥匙的秘密。',
      [
        makeFactCandidate(ids.hero, 'located_at', {
          objectId: ids.city,
          quote: '再次响起'
        })
      ]
    )
    sqlite
      .prepare<[string]>("UPDATE chapters SET consistency_status = 'stale' WHERE id = ?")
      .run(c2.id)
  }

  const service = new LongReviewService({
    projectId,
    chapters,
    blueprints,
    consistency,
    inbox
  })

  const fixture: LongReviewFixture = {
    dir,
    sqlite,
    projectId,
    blueprints,
    chapters,
    consistency,
    inbox,
    service,
    ids,
    chapterIds,
    volumeIds
  }
  activeFixtures.push(fixture)
  return fixture
}

interface RawLongRun {
  id: string
  scope: string
  layer: string
  targetId: string
  status: string
  model: string | null
  promptVersionId: string | null
  inputTokens: number
  outputTokens: number
  error: string | null
  finishedAt: string | null
}

function longRuns(sqlite: SqliteDatabase): RawLongRun[] {
  return sqlite
    .prepare<[], RawLongRun>(
      `SELECT id, scope, layer, target_id AS targetId, status, model,
              prompt_version_id AS promptVersionId, input_tokens AS inputTokens,
              output_tokens AS outputTokens, error, finished_at AS finishedAt
       FROM review_runs
       WHERE layer IN ('L2', 'L3')
       ORDER BY rowid`
    )
    .all()
}

function insertL0Issue(
  sqlite: SqliteDatabase,
  chapterId: string,
  severity: string,
  title: string
): string {
  const runId = newId()
  const issueId = newId()
  const now = nowIso()
  sqlite
    .prepare<[string, string, string, string]>(
      `INSERT INTO review_runs (
         id, scope, target_id, revision_id, layer, status, created_at, finished_at
       ) VALUES (?, 'chapter', ?, NULL, 'L0', 'done', ?, ?)`
    )
    .run(runId, chapterId, now, now)
  sqlite
    .prepare<[string, string, string, string, string, string]>(
      `INSERT INTO review_issues (
         id, run_id, severity, category, title, description, suggestion,
         status, created_at, updated_at
       ) VALUES (?, ?, ?, 'consistency', ?, '描述', '建议', 'open', ?, ?)`
    )
    .run(issueId, runId, severity, title, now, now)
  return issueId
}

function insertForeshadowRow(
  sqlite: SqliteDatabase,
  row: {
    title: string
    description?: string | null
    status: 'open' | 'resolved' | 'abandoned'
    plantedChapterId?: string | null
    dueByChapterId?: string | null
    importance?: 'low' | 'medium' | 'high'
    createdAt?: string
  }
): string {
  const id = newId()
  const now = row.createdAt ?? nowIso()
  sqlite
    .prepare<
      [
        string,
        string,
        string | null,
        string | null,
        string | null,
        string,
        string,
        string,
        string
      ]
    >(
      `INSERT INTO foreshadows (
         id, title, description, planted_chapter_id, due_by_chapter_id, status,
         importance, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      row.title,
      row.description ?? null,
      row.plantedChapterId ?? null,
      row.dueByChapterId ?? null,
      row.status,
      row.importance ?? 'medium',
      now,
      now
    )
  return id
}

function snapshotProjectTables(sqlite: SqliteDatabase): Record<string, unknown[]> {
  const tables = sqlite
    .prepare<[], { name: string }>(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
       ORDER BY name`
    )
    .all()
  const snapshot: Record<string, unknown[]> = {}
  for (const { name } of tables) {
    if (name === 'review_runs' || name === 'review_issues') {
      continue
    }
    snapshot[name] = sqlite.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()
  }
  return snapshot
}

describe('LongReviewService validation', () => {
  it('rejects missing volumes and volumes without canon chapters', () => {
    const fixture = createFixture()
    expectAppError(
      captureError(() => fixture.service.assertVolumeReviewable('missing-volume')),
      'NOT_FOUND',
      '卷不存在'
    )
    expectAppError(
      captureError(() => fixture.service.assertVolumeReviewable(fixture.volumeIds.v3)),
      'INVALID_INPUT',
      '本卷尚无已定稿章节，无法进行卷级审阅'
    )
  })

  it('checks scope and canon before blueprint readiness', () => {
    const fixture = createFixture()
    vi.spyOn(fixture.blueprints, 'get').mockReturnValue(null)

    expectAppError(
      captureError(() => fixture.service.assertVolumeReviewable('missing-volume')),
      'NOT_FOUND',
      '卷不存在'
    )
    expectAppError(
      captureError(() => fixture.service.assertVolumeReviewable(fixture.volumeIds.v3)),
      'INVALID_INPUT',
      '本卷尚无已定稿章节，无法进行卷级审阅'
    )
    expectAppError(
      captureError(() => fixture.service.assertVolumeReviewable(fixture.volumeIds.v1)),
      'BLUEPRINT_NOT_READY',
      '尚未生成故事蓝图'
    )
    expectAppError(
      captureError(() => fixture.service.assertBookReviewable()),
      'BLUEPRINT_NOT_READY',
      '尚未生成故事蓝图'
    )
  })

  it('rejects unapproved blueprints for volume and book reviews', () => {
    const fixture = createFixture()
    fixture.sqlite.prepare("UPDATE plan_items SET status = 'proposed'").run()
    expect(fixture.blueprints.get()?.approved).toBe(false)

    expectAppError(
      captureError(() => fixture.service.assertVolumeReviewable(fixture.volumeIds.v1)),
      'BLUEPRINT_NOT_READY',
      '蓝图尚未批准'
    )
    expectAppError(
      captureError(() => fixture.service.assertBookReviewable()),
      'BLUEPRINT_NOT_READY',
      '蓝图尚未批准'
    )
  })

  it('rejects book reviews when no chapter is canon, before checking the blueprint', async () => {
    const fixture = createFixture({ commitCanon: false })
    const spy = vi.spyOn(fixture.blueprints, 'get').mockReturnValue(null)
    expectAppError(
      captureError(() => fixture.service.assertBookReviewable()),
      'INVALID_INPUT',
      '尚无已定稿章节，无法进行全书审阅'
    )
    spy.mockRestore()

    const provider = new FakeAiProvider()
    const error = await captureRejection(
      fixture.service.runBook({ provider, model: 'review-model' })
    )
    expectAppError(error, 'INVALID_INPUT', '尚无已定稿章节，无法进行全书审阅')
    expect(provider.calls).toHaveLength(0)
    expect(longRuns(fixture.sqlite)).toEqual([])
  })

  it('rejects invalid runs before creating a run or calling the provider', async () => {
    const fixture = createFixture()
    vi.spyOn(fixture.blueprints, 'get').mockReturnValue(null)
    const provider = new FakeAiProvider()

    const volumeError = await captureRejection(
      fixture.service.runVolume({
        volumeId: fixture.volumeIds.v1,
        provider,
        model: 'review-model'
      })
    )
    expectAppError(volumeError, 'BLUEPRINT_NOT_READY', '尚未生成故事蓝图')

    const bookError = await captureRejection(
      fixture.service.runBook({ provider, model: 'review-model' })
    )
    expectAppError(bookError, 'BLUEPRINT_NOT_READY', '尚未生成故事蓝图')

    expect(provider.calls).toHaveLength(0)
    expect(longRuns(fixture.sqlite)).toEqual([])
  })
})

describe('LongReviewService.getInbox and dismissIssue', () => {
  it('delegates getInbox to the review inbox repository', () => {
    const fixture = createFixture()
    fixture.inbox.startLongReviewRun({
      layer: 'L2',
      scope: 'volume',
      targetId: fixture.volumeIds.v1,
      model: 'review-model',
      promptVersionId: L2_REVIEW_PROMPT_VERSION_ID
    })
    expect(fixture.service.getInbox()).toEqual(fixture.inbox.getInbox())
  })

  it('requires a non-empty reason and an existing issue', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue({ issues: [makeLongIssue({ title: '待驳回', chapterOrder: 1 })] })
    await fixture.service.runVolume({
      volumeId: fixture.volumeIds.v1,
      provider,
      model: 'review-model'
    })
    const issue = fixture.service
      .getInbox()
      .issues.find((candidate) => candidate.layer === 'L2' && candidate.title === '待驳回')
    expect(issue).toBeDefined()

    expectAppError(
      captureError(() => fixture.service.dismissIssue(issue!.id, '   ')),
      'INVALID_INPUT',
      '驳回理由不能为空'
    )
    expectAppError(
      captureError(() => fixture.service.dismissIssue('missing-issue', '原因')),
      'NOT_FOUND',
      '问题不存在'
    )
    expect(
      fixture.service.getInbox().issues.find((candidate) => candidate.id === issue!.id)
    ).toMatchObject({ status: 'open', resolutionReason: null })
  })

  it('dismisses an open issue with the trimmed reason and rejects repeat dismissal', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue({ issues: [makeLongIssue({ title: '待驳回', chapterOrder: 1 })] })
    await fixture.service.runVolume({
      volumeId: fixture.volumeIds.v1,
      provider,
      model: 'review-model'
    })
    const issue = fixture.service
      .getInbox()
      .issues.find((candidate) => candidate.layer === 'L2' && candidate.title === '待驳回')
    expect(issue).toBeDefined()

    const view = fixture.service.dismissIssue(issue!.id, '  不采纳  ')
    expect(view.issues.find((candidate) => candidate.id === issue!.id)).toMatchObject({
      status: 'dismissed',
      resolutionReason: '不采纳'
    })
    expectAppError(
      captureError(() => fixture.service.dismissIssue(issue!.id, '再次驳回')),
      'INVALID_INPUT',
      '只能驳回未处理的问题'
    )
  })

  it('blocks dismissing L0 blockers while allowing other L0 findings', () => {
    const fixture = createFixture()
    const blockerId = insertL0Issue(fixture.sqlite, fixture.chapterIds.c1, 'blocker', 'L0 硬冲突')
    expectAppError(
      captureError(() => fixture.service.dismissIssue(blockerId, '理由')),
      'INVALID_INPUT',
      'L0 硬冲突不能驳回，请修复或标为例外'
    )
    expect(fixture.inbox.getIssue(blockerId)).toMatchObject({
      layer: 'L0',
      severity: 'blocker',
      status: 'open'
    })

    const highId = insertL0Issue(fixture.sqlite, fixture.chapterIds.c1, 'high', 'L0 高危')
    const view = fixture.service.dismissIssue(highId, '  已确认  ')
    expect(view.issues.find((candidate) => candidate.id === highId)).toMatchObject({
      status: 'dismissed',
      resolutionReason: '已确认'
    })
  })
})

describe('LongReviewService.runVolume', () => {
  it('runs an L2 review, builds the context prompt, and maps chapterOrder to canon chapter ids', async () => {
    const fixture = createFixture()
    insertForeshadowRow(fixture.sqlite, {
      title: '已回收伏笔',
      description: '已回收描述',
      status: 'resolved',
      plantedChapterId: fixture.chapterIds.c1,
      dueByChapterId: fixture.chapterIds.c2,
      createdAt: '2026-01-01T00:00:01.000Z'
    })
    insertForeshadowRow(fixture.sqlite, {
      title: '已放弃伏笔',
      description: '已放弃描述',
      status: 'abandoned',
      plantedChapterId: fixture.chapterIds.c2,
      createdAt: '2026-01-01T00:00:02.000Z'
    })
    const volumeId = fixture.volumeIds.v1
    const provider = new FakeAiProvider()
    provider.enqueue(
      {
        issues: [
          makeLongIssue({
            chapterOrder: 1,
            title: '节奏偏慢',
            category: 'pacing',
            severity: 'medium'
          }),
          makeLongIssue({
            chapterOrder: 2,
            title: '跨章矛盾',
            category: 'consistency',
            severity: 'high'
          }),
          makeLongIssue({ chapterOrder: 3, title: '未定稿引用', category: 'consistency' }),
          makeLongIssue({ chapterOrder: 4, title: '他卷引用', category: 'consistency' }),
          makeLongIssue({ chapterOrder: null, title: '全局人物弧', category: 'character' })
        ]
      },
      { inputTokens: 100, outputTokens: 40, cachedTokens: 12 }
    )
    const usages: AiGenerationUsage[] = []

    const view = await fixture.service.runVolume({
      volumeId,
      provider,
      model: 'review-model',
      onUsage: (usage) => usages.push(usage)
    })

    expect(view).toEqual(fixture.inbox.getInbox())
    expect(fixture.service.getInbox()).toEqual(fixture.inbox.getInbox())

    const runs = longRuns(fixture.sqlite)
    expect(runs).toHaveLength(1)
    const run = runs[0]!
    expect(run).toMatchObject({
      layer: 'L2',
      scope: 'volume',
      targetId: volumeId,
      status: 'done',
      model: 'review-model',
      promptVersionId: L2_REVIEW_PROMPT_VERSION_ID,
      inputTokens: 100,
      outputTokens: 40,
      error: null,
      finishedAt: expect.any(String)
    })
    expect(view.runs).toHaveLength(1)
    expect(view.runs[0]).toMatchObject({
      id: run.id,
      layer: 'L2',
      scope: 'volume',
      targetId: volumeId,
      targetTitle: '第一卷 雨夜启程',
      status: 'done',
      model: 'review-model',
      promptVersionId: L2_REVIEW_PROMPT_VERSION_ID,
      inputTokens: 100,
      outputTokens: 40
    })

    const l2Issues = view.issues.filter((issue) => issue.layer === 'L2')
    expect(l2Issues).toHaveLength(5)
    expect(l2Issues.find((issue) => issue.title === '节奏偏慢')).toMatchObject({
      runId: run.id,
      chapterId: fixture.chapterIds.c1,
      chapterTitle: '第一章 雨夜',
      volumeId,
      volumeTitle: '第一卷 雨夜启程',
      dedupKey: `l2:${volumeId}:pacing:节奏偏慢`,
      status: 'open',
      resolutionReason: null
    })
    expect(l2Issues.find((issue) => issue.title === '跨章矛盾')).toMatchObject({
      chapterId: fixture.chapterIds.c2,
      chapterTitle: '第二章 无光之城',
      severity: 'high'
    })
    expect(l2Issues.find((issue) => issue.title === '未定稿引用')).toMatchObject({
      chapterId: null,
      chapterTitle: null,
      volumeId
    })
    expect(l2Issues.find((issue) => issue.title === '他卷引用')).toMatchObject({
      chapterId: null,
      chapterTitle: null
    })
    expect(l2Issues.find((issue) => issue.title === '全局人物弧')).toMatchObject({
      chapterId: null
    })

    expect(usages).toEqual([{ inputTokens: 100, outputTokens: 40, cachedTokens: 12 }])

    const request = provider.calls[0]!
    expect(request.model).toBe('review-model')
    expect(request.maxTokens).toBe(4000)
    expect(request.system).toBe(L2_REVIEW_SYSTEM)
    expect(request.schema.safeParse({ issues: [makeLongIssue()] }).success).toBe(true)
    const prompt = request.prompt
    expect(prompt).toContain('《第一卷 雨夜启程》进行卷级（L2）语义审阅')
    expect(prompt).toContain('## 本卷规划')
    expect(prompt).toContain('卷摘要：少年发现自己能与影子对话。')
    expect(prompt).toContain('第 1 章《第一章 雨夜》')
    expect(prompt).toContain('计划摘要：少年第一次听见影子说话。')
    expect(prompt).toContain('- 雨夜初遇')
    expect(prompt).toContain('- 影子开口')
    expect(prompt).toContain('## 一致性提示')
    expect(prompt).toContain('本卷存在 1 个待修复章节')
    expect(prompt).toContain('## 章节摘要：第 1 章《第一章 雨夜》')
    expect(prompt).toContain('林昼在雨夜听见影说话。')
    expect(prompt).toContain('## 章节摘要：第 2 章《第二章 无光之城》')
    expect(prompt).toContain('林昼跟随影进入无光之城。')
    expect(prompt).toContain('## 主要角色')
    expect(prompt).toContain('林昼：能听见影子说话的失忆少年')
    expect(prompt).toContain('影：林昼的影子，拥有王国记忆')
    expect(prompt).toContain('## 未回收伏笔')
    expect(prompt).toContain(
      '- 青铜钥匙的秘密（埋设：第1章；应于：第5章；重要度：一般；钥匙会开启无光之城。）'
    )
    expect(prompt).not.toContain('已回收伏笔')
    expect(prompt).not.toContain('已放弃伏笔')
    expect(prompt).not.toContain('状态：已回收')
    expect(prompt).not.toContain('状态：已放弃')
    expect(prompt).toContain('## 卷末状态切片')
    expect(prompt).toContain('- 林昼 拥有能力：灵视（真实·现实；有效期不限）')
    expect(prompt).toContain('- 林昼 身份/状态：被追捕（声称·现实；有效期不限）')
    expect(prompt).not.toContain('林昼在钟楼发现青铜钥匙的秘密。')
    expect(prompt).not.toContain('雨落在城墙上。林昼听见影说话，钟楼的信号闪烁。')
  })

  it('closes prior open issues with the L2 replacement reason and skips author-dismissed keys', async () => {
    const fixture = createFixture()
    const volumeId = fixture.volumeIds.v1
    const firstProvider = new FakeAiProvider()
    firstProvider.enqueue(
      {
        issues: [
          makeLongIssue({ title: '需要驳回', category: 'consistency' }),
          makeLongIssue({
            title: '重复 问题',
            category: 'pacing',
            description: '第一次描述'
          })
        ]
      },
      { inputTokens: 40, outputTokens: 10 }
    )
    const view1 = await fixture.service.runVolume({
      volumeId,
      provider: firstProvider,
      model: 'review-model'
    })
    const dismissedTarget = view1.issues.find(
      (issue) => issue.layer === 'L2' && issue.title === '需要驳回'
    )
    expect(dismissedTarget).toBeDefined()

    fixture.service.dismissIssue(dismissedTarget!.id, '  不采纳  ')
    expect(fixture.inbox.listDismissedKeys('L2', volumeId)).toEqual([
      `l2:${volumeId}:consistency:需要驳回`
    ])

    const secondProvider = new FakeAiProvider()
    secondProvider.enqueue(
      {
        issues: [
          makeLongIssue({
            title: '重复 问题',
            category: 'pacing',
            description: '第二次保留',
            chapterOrder: 2
          }),
          makeLongIssue({
            title: '  重复   问题  ',
            category: 'pacing',
            description: '重复副本',
            chapterOrder: 1
          }),
          makeLongIssue({
            title: '需要驳回',
            category: 'consistency',
            description: '不应再次出现'
          }),
          makeLongIssue({ title: '人物弧不足', category: 'character' })
        ]
      },
      { inputTokens: 50, outputTokens: 20 }
    )
    const view2 = await fixture.service.runVolume({
      volumeId,
      provider: secondProvider,
      model: 'review-model'
    })

    const l2Issues = view2.issues.filter((issue) => issue.layer === 'L2')
    const openIssues = l2Issues.filter((issue) => issue.status === 'open')
    expect(openIssues).toHaveLength(2)
    const repeatOpen = openIssues.find(
      (issue) => issue.dedupKey === `l2:${volumeId}:pacing:重复 问题`
    )
    expect(repeatOpen).toMatchObject({
      title: '重复 问题',
      description: '第二次保留',
      chapterId: fixture.chapterIds.c2,
      chapterTitle: '第二章 无光之城'
    })
    expect(l2Issues.filter((issue) => issue.description === '重复副本')).toHaveLength(0)
    expect(openIssues.find((issue) => issue.title === '人物弧不足')).toBeDefined()
    expect(
      l2Issues.filter((issue) => issue.dedupKey === `l2:${volumeId}:consistency:需要驳回`)
    ).toHaveLength(1)
    expect(l2Issues.find((issue) => issue.id === dismissedTarget!.id)).toMatchObject({
      status: 'dismissed',
      resolutionReason: '不采纳'
    })
    const priorOpen = l2Issues.find(
      (issue) => issue.title === '重复 问题' && issue.description === '第一次描述'
    )
    expect(priorOpen).toMatchObject({
      status: 'dismissed',
      resolutionReason: L2_REPLACED_RESOLUTION_REASON
    })
    expect(fixture.inbox.listDismissedKeys('L2', volumeId)).toEqual([
      `l2:${volumeId}:consistency:需要驳回`
    ])
  })

  it('accumulates tokens across the repair retry and forwards each usage', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue(
      { issues: [makeLongIssue({ chapterOrder: 0 })] },
      { inputTokens: 100, outputTokens: 50, cachedTokens: 10 }
    )
    provider.enqueue(
      { issues: [makeLongIssue({ title: '修好后的结果', chapterOrder: 1 })] },
      { inputTokens: 120, outputTokens: 60, cachedTokens: 5 }
    )
    const usages: AiGenerationUsage[] = []

    const view = await fixture.service.runVolume({
      volumeId: fixture.volumeIds.v1,
      provider,
      model: 'review-model',
      onUsage: (usage) => usages.push(usage)
    })

    expect(provider.calls).toHaveLength(2)
    expect(provider.calls[1]!.prompt).toContain('上一次输出未通过结构校验')
    expect(usages).toEqual([
      { inputTokens: 100, outputTokens: 50, cachedTokens: 10 },
      { inputTokens: 120, outputTokens: 60, cachedTokens: 5 }
    ])
    const runs = longRuns(fixture.sqlite)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      status: 'done',
      inputTokens: 220,
      outputTokens: 110
    })
    const l2Issues = view.issues.filter((issue) => issue.layer === 'L2')
    expect(l2Issues).toHaveLength(1)
    expect(l2Issues[0]).toMatchObject({
      title: '修好后的结果',
      chapterId: fixture.chapterIds.c1
    })
  })

  it('marks the run error with accumulated tokens when structured generation fails', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue(
      { issues: [makeLongIssue({ chapterOrder: 0 })] },
      { inputTokens: 10, outputTokens: 5 }
    )
    provider.enqueue(
      { issues: [makeLongIssue({ chapterOrder: 0 })] },
      { inputTokens: 20, outputTokens: 7 }
    )

    const error = await captureRejection(
      fixture.service.runVolume({
        volumeId: fixture.volumeIds.v1,
        provider,
        model: 'review-model'
      })
    )

    expect(error).toBeInstanceOf(AppError)
    expect((error as AppError).code).toBe('AI_INVALID_OUTPUT')
    expect((error as AppError).message).toContain('AI 生成的卷级审阅不符合结构要求')
    const runs = longRuns(fixture.sqlite)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      layer: 'L2',
      scope: 'volume',
      targetId: fixture.volumeIds.v1,
      status: 'error',
      promptVersionId: L2_REVIEW_PROMPT_VERSION_ID,
      inputTokens: 30,
      outputTokens: 12,
      finishedAt: expect.any(String)
    })
    expect(runs[0]!.error).toContain('卷级审阅不符合结构要求')
    expect(fixture.service.getInbox().issues.filter((issue) => issue.layer === 'L2')).toEqual([])
  })

  it('marks the run cancelled when the signal is already aborted', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue({ issues: [] }, { inputTokens: 1, outputTokens: 1 })
    const controller = new AbortController()
    controller.abort()

    const error = await captureRejection(
      fixture.service.runVolume({
        volumeId: fixture.volumeIds.v1,
        provider,
        model: 'review-model',
        signal: controller.signal
      })
    )

    expectAppError(error, 'AI_CANCELLED', 'AI 请求已取消')
    expect(provider.calls).toHaveLength(0)
    const runs = longRuns(fixture.sqlite)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      status: 'cancelled',
      inputTokens: 0,
      outputTokens: 0
    })
    expect(runs[0]!.error).toBe('AI 请求已取消')
    expect(fixture.service.getInbox().issues.filter((issue) => issue.layer === 'L2')).toEqual([])
  })

  it('marks the run cancelled without persisting issues when aborted after generation', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue(
      { issues: [makeLongIssue({ title: '不应保存' })] },
      { inputTokens: 30, outputTokens: 10 }
    )
    const controller = new AbortController()

    const error = await captureRejection(
      fixture.service.runVolume({
        volumeId: fixture.volumeIds.v1,
        provider,
        model: 'review-model',
        signal: controller.signal,
        onUsage: () => controller.abort()
      })
    )

    expectAppError(error, 'AI_CANCELLED', 'AI 请求已取消')
    expect(provider.calls).toHaveLength(1)
    const runs = longRuns(fixture.sqlite)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      status: 'cancelled',
      inputTokens: 30,
      outputTokens: 10
    })
    expect(runs[0]!.error).toBe('AI 请求已取消')
    expect(fixture.service.getInbox().issues.filter((issue) => issue.layer === 'L2')).toEqual([])
  })
})

describe('LongReviewService.runBook', () => {
  it('runs an L3 review with entity names resolved in facts and maps chapterOrder across volumes', async () => {
    const fixture = createFixture()
    insertForeshadowRow(fixture.sqlite, {
      title: '已回收伏笔',
      description: '回收描述',
      status: 'resolved',
      plantedChapterId: fixture.chapterIds.c1,
      dueByChapterId: fixture.chapterIds.c2,
      createdAt: '2026-01-01T00:00:01.000Z'
    })
    insertForeshadowRow(fixture.sqlite, {
      title: '已放弃伏笔',
      description: '放弃描述',
      status: 'abandoned',
      plantedChapterId: fixture.chapterIds.c2,
      dueByChapterId: fixture.chapterIds.c4,
      importance: 'high',
      createdAt: '2026-01-01T00:00:02.000Z'
    })
    const provider = new FakeAiProvider()
    provider.enqueue(
      {
        issues: [
          makeLongIssue({
            chapterOrder: 4,
            title: '第四章节问题',
            category: 'pacing',
            severity: 'high'
          }),
          makeLongIssue({ chapterOrder: 2, title: '第二章节问题', category: 'timeline' }),
          makeLongIssue({ chapterOrder: 3, title: '未定稿章节问题', category: 'consistency' }),
          makeLongIssue({ chapterOrder: null, title: '全书结构问题', category: 'character' })
        ]
      },
      { inputTokens: 200, outputTokens: 80, cachedTokens: 20 }
    )
    const usages: AiGenerationUsage[] = []

    const view = await fixture.service.runBook({
      provider,
      model: 'book-model',
      onUsage: (usage) => usages.push(usage)
    })

    expect(view).toEqual(fixture.inbox.getInbox())
    const runs = longRuns(fixture.sqlite)
    expect(runs).toHaveLength(1)
    const run = runs[0]!
    expect(run).toMatchObject({
      layer: 'L3',
      scope: 'book',
      targetId: fixture.projectId,
      status: 'done',
      model: 'book-model',
      promptVersionId: L3_REVIEW_PROMPT_VERSION_ID,
      inputTokens: 200,
      outputTokens: 80,
      error: null,
      finishedAt: expect.any(String)
    })
    expect(view.runs[0]).toMatchObject({
      id: run.id,
      layer: 'L3',
      scope: 'book',
      targetId: fixture.projectId,
      targetTitle: '测试项目',
      status: 'done',
      promptVersionId: L3_REVIEW_PROMPT_VERSION_ID,
      inputTokens: 200,
      outputTokens: 80
    })

    const l3Issues = view.issues.filter((issue) => issue.layer === 'L3')
    expect(l3Issues).toHaveLength(4)
    expect(l3Issues.find((issue) => issue.title === '第四章节问题')).toMatchObject({
      runId: run.id,
      chapterId: fixture.chapterIds.c4,
      chapterTitle: '第四章 钟楼',
      volumeId: fixture.volumeIds.v2,
      volumeTitle: '第二卷 钟楼真相',
      dedupKey: `l3:${fixture.projectId}:pacing:第四章节问题`,
      status: 'open'
    })
    expect(l3Issues.find((issue) => issue.title === '第二章节问题')).toMatchObject({
      chapterId: fixture.chapterIds.c2,
      chapterTitle: '第二章 无光之城',
      volumeId: fixture.volumeIds.v1
    })
    expect(l3Issues.find((issue) => issue.title === '未定稿章节问题')).toMatchObject({
      chapterId: null,
      chapterTitle: null,
      volumeId: null
    })
    expect(l3Issues.find((issue) => issue.title === '全书结构问题')).toMatchObject({
      chapterId: null
    })

    expect(usages).toEqual([{ inputTokens: 200, outputTokens: 80, cachedTokens: 20 }])

    const request = provider.calls[0]!
    expect(request.model).toBe('book-model')
    expect(request.maxTokens).toBe(4000)
    expect(request.system).toBe(L3_REVIEW_SYSTEM)
    expect(request.schema.safeParse({ issues: [makeLongIssue()] }).success).toBe(true)
    const prompt = request.prompt
    expect(prompt).toContain('《测试项目》进行全书（L3）语义审阅')
    expect(prompt).toContain('## 全书概要')
    expect(prompt).toContain('前提：失忆少年与自己的影子结盟，寻找被抹去的王国真相。')
    expect(prompt).toContain('题材：奇幻')
    expect(prompt).toContain('基调：温暖而神秘')
    expect(prompt).toContain('主题：成长、身份认同')
    expect(prompt).toContain('目标读者：青少年奇幻读者')
    expect(prompt).toContain('结局方向：少年接受光影共存。')
    expect(prompt).toContain('## 一致性提示')
    expect(prompt).toContain('全书存在 1 个待修复章节')
    expect(prompt).toContain('## 分卷规划')
    expect(prompt).toContain('第 0 卷《第一卷 雨夜启程》')
    expect(prompt).toContain('第 2 卷《第三卷 未启》')
    expect(prompt).toContain('- 第 4 章《第四章 钟楼》：少年登上钟楼。')
    expect(prompt).toContain('## 章节摘要：第 1 章《第一章 雨夜》')
    expect(prompt).toContain('## 章节摘要：第 4 章《第四章 钟楼》')
    expect(prompt).toContain('林昼在钟楼发现青铜钥匙的秘密。')
    expect(prompt).toContain('## 伏笔总览')
    expect(prompt).toContain(
      '- 青铜钥匙的秘密（状态：未回收；埋设：第1章；应于：第5章；重要度：一般；钥匙会开启无光之城。）'
    )
    expect(prompt).toContain(
      '- 已回收伏笔（状态：已回收；埋设：第1章；应于：第2章；重要度：一般；回收描述）'
    )
    expect(prompt).toContain(
      '- 已放弃伏笔（状态：已放弃；埋设：第2章；应于：第4章；重要度：重要；放弃描述）'
    )
    expect(prompt).toContain('## 事实账本概览')
    expect(prompt).toContain('- 林昼 拥有能力：灵视（真实·现实；有效期不限）')
    expect(prompt).toContain('- 林昼 身份/状态：被追捕（声称·现实；有效期不限）')
    expect(prompt).toContain('- 林昼 位于：无光之城（真实·现实；有效期不限）')
    expect(prompt).not.toContain(fixture.ids.hero)
    expect(prompt).not.toContain(fixture.ids.city)
    expect(prompt).not.toContain('林昼登上钟楼，钟楼的信号再次响起。')
  })

  it('closes prior open L3 issues with the L3 replacement reason and skips author-dismissed keys', async () => {
    const fixture = createFixture()
    const firstProvider = new FakeAiProvider()
    firstProvider.enqueue(
      {
        issues: [
          makeLongIssue({ title: '全书需驳回', category: 'consistency' }),
          makeLongIssue({
            title: '全书重复 问题',
            category: 'pacing',
            description: '第一次描述',
            chapterOrder: 4
          })
        ]
      },
      { inputTokens: 40, outputTokens: 10 }
    )
    const view1 = await fixture.service.runBook({
      provider: firstProvider,
      model: 'book-model'
    })
    const dismissedTarget = view1.issues.find(
      (issue) => issue.layer === 'L3' && issue.title === '全书需驳回'
    )
    expect(dismissedTarget).toBeDefined()

    fixture.service.dismissIssue(dismissedTarget!.id, '不采纳')
    expect(fixture.inbox.listDismissedKeys('L3', fixture.projectId)).toEqual([
      `l3:${fixture.projectId}:consistency:全书需驳回`
    ])

    const secondProvider = new FakeAiProvider()
    secondProvider.enqueue(
      {
        issues: [
          makeLongIssue({
            title: '全书重复 问题',
            category: 'pacing',
            description: '第二次保留',
            chapterOrder: 4
          }),
          makeLongIssue({
            title: '  全书重复   问题  ',
            category: 'pacing',
            description: '重复副本',
            chapterOrder: 2
          }),
          makeLongIssue({
            title: '全书需驳回',
            category: 'consistency',
            description: '不应再次出现'
          })
        ]
      },
      { inputTokens: 50, outputTokens: 20 }
    )
    const view2 = await fixture.service.runBook({
      provider: secondProvider,
      model: 'book-model'
    })

    const l3Issues = view2.issues.filter((issue) => issue.layer === 'L3')
    const openIssues = l3Issues.filter((issue) => issue.status === 'open')
    expect(openIssues).toHaveLength(1)
    expect(openIssues[0]).toMatchObject({
      title: '全书重复 问题',
      description: '第二次保留',
      chapterId: fixture.chapterIds.c4,
      dedupKey: `l3:${fixture.projectId}:pacing:全书重复 问题`
    })
    expect(l3Issues.filter((issue) => issue.description === '重复副本')).toHaveLength(0)
    expect(
      l3Issues.filter(
        (issue) => issue.dedupKey === `l3:${fixture.projectId}:consistency:全书需驳回`
      )
    ).toHaveLength(1)
    const priorOpen = l3Issues.find(
      (issue) => issue.title === '全书重复 问题' && issue.description === '第一次描述'
    )
    expect(priorOpen).toMatchObject({
      status: 'dismissed',
      resolutionReason: L3_REPLACED_RESOLUTION_REASON
    })
    expect(fixture.inbox.listDismissedKeys('L3', fixture.projectId)).toEqual([
      `l3:${fixture.projectId}:consistency:全书需驳回`
    ])
  })
})

describe('LongReviewService ledger and canon safety', () => {
  it('L2 and L3 reviews never write facts or change canon', async () => {
    const fixture = createFixture()
    const before = snapshotProjectTables(fixture.sqlite)

    const volumeProvider = new FakeAiProvider()
    volumeProvider.enqueue(
      { issues: [makeLongIssue({ title: '卷级建议', chapterOrder: 1 })] },
      { inputTokens: 10, outputTokens: 5 }
    )
    await fixture.service.runVolume({
      volumeId: fixture.volumeIds.v1,
      provider: volumeProvider,
      model: 'review-model'
    })

    const bookProvider = new FakeAiProvider()
    bookProvider.enqueue(
      { issues: [makeLongIssue({ title: '全书建议', chapterOrder: 4 })] },
      { inputTokens: 12, outputTokens: 6 }
    )
    await fixture.service.runBook({
      provider: bookProvider,
      model: 'book-model'
    })

    const after = snapshotProjectTables(fixture.sqlite)
    expect(after).toEqual(before)
    expect(longRuns(fixture.sqlite).map((run) => run.status)).toEqual(['done', 'done'])
  })
})

describe('LongReviewService.dismissIssues', () => {
  it('validates reason and empty selections before touching any issue', () => {
    const fixture = createFixture()
    const highId = insertL0Issue(fixture.sqlite, fixture.chapterIds.c1, 'high', 'L0 高危批量一')

    expectAppError(
      captureError(() => fixture.service.dismissIssues([highId], '   ')),
      'INVALID_INPUT',
      '驳回理由不能为空'
    )
    expectAppError(
      captureError(() => fixture.service.dismissIssues([], '统一原因')),
      'INVALID_INPUT',
      '请选择要驳回的问题'
    )
    expect(fixture.inbox.getIssue(highId)).toMatchObject({ status: 'open' })
  })

  it('dismisses multiple issues with one trimmed reason, dedupes ids, and leaves others open', () => {
    const fixture = createFixture()
    const firstId = insertL0Issue(fixture.sqlite, fixture.chapterIds.c1, 'high', 'L0 高危批量二')
    const secondId = insertL0Issue(fixture.sqlite, fixture.chapterIds.c1, 'medium', 'L0 中危批量三')
    const untouchedId = insertL0Issue(fixture.sqlite, fixture.chapterIds.c1, 'low', 'L0 低危批量四')

    const view = fixture.service.dismissIssues([firstId, secondId, firstId], '  批量误报  ')

    expect(view.issues.find((issue) => issue.id === firstId)).toMatchObject({
      status: 'dismissed',
      resolutionReason: '批量误报'
    })
    expect(view.issues.find((issue) => issue.id === secondId)).toMatchObject({
      status: 'dismissed',
      resolutionReason: '批量误报'
    })
    expect(view.issues.find((issue) => issue.id === untouchedId)).toMatchObject({
      status: 'open',
      resolutionReason: null
    })
  })

  it('rejects the whole batch without partial updates for missing, resolved, or blocked targets', () => {
    const fixture = createFixture()
    const openId = insertL0Issue(fixture.sqlite, fixture.chapterIds.c1, 'high', 'L0 高危批量五')
    const blockerId = insertL0Issue(fixture.sqlite, fixture.chapterIds.c1, 'blocker', 'L0 硬冲突批量')
    const alreadyDismissedId = insertL0Issue(fixture.sqlite, fixture.chapterIds.c1, 'low', 'L0 已驳回批量')
    fixture.service.dismissIssue(alreadyDismissedId, '先前已驳回')

    expectAppError(
      captureError(() => fixture.service.dismissIssues([openId, 'missing-issue'], '原因')),
      'NOT_FOUND',
      '问题不存在'
    )
    expect(
      fixture.service.getInbox().issues.find((issue) => issue.id === openId)
    ).toMatchObject({ status: 'open', resolutionReason: null })

    expectAppError(
      captureError(() => fixture.service.dismissIssues([openId, blockerId], '原因')),
      'INVALID_INPUT',
      'L0 硬冲突不能驳回，请修复或标为例外'
    )
    expect(
      fixture.service.getInbox().issues.find((issue) => issue.id === openId)
    ).toMatchObject({ status: 'open', resolutionReason: null })

    expectAppError(
      captureError(() => fixture.service.dismissIssues([openId, alreadyDismissedId], '原因')),
      'INVALID_INPUT',
      '只能驳回未处理的问题'
    )
    expect(
      fixture.service.getInbox().issues.find((issue) => issue.id === openId)
    ).toMatchObject({ status: 'open', resolutionReason: null })
  })

  it('dismisses an L2 issue through the bulk path and keeps single dismissal working', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue({
      issues: [
        makeLongIssue({ title: '批量 L2 一', chapterOrder: 1 }),
        makeLongIssue({ title: '批量 L2 二', chapterOrder: 1 })
      ]
    })
    await fixture.service.runVolume({
      volumeId: fixture.volumeIds.v1,
      provider,
      model: 'review-model'
    })
    const inbox = fixture.service.getInbox()
    const l2Issues = inbox.issues.filter(
      (issue) => issue.layer === 'L2' && issue.title.startsWith('批量 L2')
    )
    expect(l2Issues).toHaveLength(2)

    const view = fixture.service.dismissIssues(
      l2Issues.map((issue) => issue.id),
      '  统一忽略  '
    )
    for (const issue of l2Issues) {
      expect(view.issues.find((candidate) => candidate.id === issue.id)).toMatchObject({
        status: 'dismissed',
        resolutionReason: '统一忽略'
      })
    }

    const extraId = insertL0Issue(fixture.sqlite, fixture.chapterIds.c1, 'high', '单独驳回仍可用')
    const singleView = fixture.service.dismissIssue(extraId, '单条原因')
    expect(singleView.issues.find((issue) => issue.id === extraId)).toMatchObject({
      status: 'dismissed',
      resolutionReason: '单条原因'
    })
  })
})
