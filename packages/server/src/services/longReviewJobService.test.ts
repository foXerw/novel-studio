import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type AiRoutingFeature,
  type BlueprintDraft,
  type ChapterTime,
  type ExtractionCandidate,
  type JobRecord,
  type LongReviewIssuePayload
} from '@novel-studio/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { L2_REVIEW_PROMPT_VERSION_ID, L3_REVIEW_PROMPT_VERSION_ID } from '../ai/prompts'
import { FakeAiProvider } from '../ai/providers/fake'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { JobRunner } from '../jobs/jobRunner'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { ReviewInboxRepository } from '../repositories/reviewInboxRepository'
import { LongReviewJobService } from './longReviewJobService'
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
      }
    ],
    bibleEntries: [],
    anchors: [
      {
        title: '雨夜初遇',
        description: '林昼第一次听见影说话',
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
            beats: ['雨夜初遇'],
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
        title: '第二卷 钟楼真相',
        summary: '少年在钟楼揭开钥匙的秘密。',
        beats: [],
        children: [
          {
            key: 'v2c1',
            level: 'chapter',
            title: '第三章 钟楼',
            summary: '少年登上钟楼。',
            beats: ['抵达钟楼'],
            children: []
          }
        ]
      }
    ]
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
  summary: string
): void {
  const draft = chapters.createDraft(chapterId, { content, summary }, DRAFT_META)
  const revisionId = draft.revision!.id
  markAnalysisReady(sqlite, consistency, chapterId, revisionId)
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

function expectAppError(error: unknown, code: string, message: string): void {
  expect(error).toBeInstanceOf(AppError)
  expect((error as AppError).code).toBe(code)
  expect((error as AppError).message).toBe(message)
}

interface FixtureOptions {
  commitCanon?: boolean
}

interface LongReviewJobFixture {
  dir: string
  projectSqlite: SqliteDatabase
  librarySqlite: SqliteDatabase
  projectId: string
  blueprints: BlueprintRepository
  chapters: ChapterRepository
  consistency: ConsistencyRepository
  inbox: ReviewInboxRepository
  usage: UsageRepository
  runner: JobRunner
  provider: FakeAiProvider
  review: LongReviewService
  service: LongReviewJobService
  chapterIds: { c1: string; c2: string; c3: string }
  volumeIds: { v1: string; v2: string }
  resolvedFeatures: AiRoutingFeature[]
}

const activeFixtures: LongReviewJobFixture[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const fixture of activeFixtures.splice(0)) {
    fixture.projectSqlite.close()
    fixture.librarySqlite.close()
    rmSync(fixture.dir, { recursive: true, force: true })
  }
})

function createFixture(options: FixtureOptions = {}): LongReviewJobFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-long-review-jobs-'))
  const projectSqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(projectSqlite)
  const librarySqlite = openSqlite(join(dir, 'library.db'))
  applyLibraryMigrations(librarySqlite)

  const projectId = newId()
  const now = nowIso()
  projectSqlite
    .prepare<[string, string, string, string]>(
      `INSERT INTO project (id, title, story_contract_json, created_at, updated_at)
       VALUES (?, ?, '{}', ?, ?)`
    )
    .run(projectId, '测试项目', now, now)
  librarySqlite
    .prepare<[string, string, string, string, string]>(
      `INSERT INTO projects (id, name, folder_path, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(projectId, '测试项目', join(dir, 'project-1'), now, now)

  const blueprints = new BlueprintRepository(projectSqlite)
  const saved = blueprints.saveDraft(makeDraft())
  for (const anchor of saved.anchors) {
    if (anchor.hardness === 'must') {
      blueprints.approveAnchor(anchor.id)
    }
  }
  blueprints.approve()

  const chapters = new ChapterRepository(projectSqlite)
  const consistency = new ConsistencyRepository(projectSqlite)
  const inbox = new ReviewInboxRepository(projectSqlite)
  chapters.materializeFromPlan()
  const list = chapters.list()
  if (list.length !== 3) {
    throw new Error(`测试蓝图应有 3 章，实际 ${list.length}`)
  }
  const byOrder = new Map(list.map((chapter) => [chapter.order, chapter]))
  const c1 = byOrder.get(1)
  const c2 = byOrder.get(2)
  const c3 = byOrder.get(3)
  if (c1 === undefined || c2 === undefined || c3 === undefined) {
    throw new Error('测试蓝图章节顺序不完整')
  }
  const v1 = c1.volumeId
  const v2 = c3.volumeId
  if (v1 === null || v2 === null) {
    throw new Error('测试蓝图缺少卷')
  }
  const chapterIds = { c1: c1.id, c2: c2.id, c3: c3.id }
  const volumeIds = { v1, v2 }

  if (options.commitCanon !== false) {
    commitCanonChapter(
      projectSqlite,
      consistency,
      chapters,
      c1.id,
      '雨夜，林昼在钟楼下听见影说话。',
      '林昼在雨夜听见影说话。'
    )
  }

  const usage = new UsageRepository(librarySqlite)
  const runner = new JobRunner(projectSqlite)
  const provider = new FakeAiProvider()
  const resolvedFeatures: AiRoutingFeature[] = []
  const review = new LongReviewService({
    projectId,
    chapters,
    blueprints,
    consistency,
    inbox
  })
  const service = new LongReviewJobService({
    projectId,
    reviews: review,
    jobs: runner,
    usage,
    resolveAi: async (feature: AiRoutingFeature) => {
      resolvedFeatures.push(feature)
      return { provider, model: 'review-model', providerId: 'provider-1' }
    }
  })

  const fixture: LongReviewJobFixture = {
    dir,
    projectSqlite,
    librarySqlite,
    projectId,
    blueprints,
    chapters,
    consistency,
    inbox,
    usage,
    runner,
    provider,
    review,
    service,
    chapterIds,
    volumeIds,
    resolvedFeatures
  }
  activeFixtures.push(fixture)
  return fixture
}

function countJobs(fixture: LongReviewJobFixture): number {
  const row = fixture.projectSqlite
    .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM jobs')
    .get()
  return row?.count ?? 0
}

function rawTarget(fixture: LongReviewJobFixture, jobId: string) {
  return fixture.projectSqlite
    .prepare<[string], { target_type: string | null; target_id: string | null }>(
      'SELECT target_type, target_id FROM jobs WHERE id = ?'
    )
    .get(jobId)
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
}

function longRuns(fixture: LongReviewJobFixture): RawLongRun[] {
  return fixture.projectSqlite
    .prepare<[], RawLongRun>(
      `SELECT id, scope, layer, target_id AS targetId, status, model,
              prompt_version_id AS promptVersionId, input_tokens AS inputTokens,
              output_tokens AS outputTokens, error
       FROM review_runs
       WHERE layer IN ('L2', 'L3')
       ORDER BY rowid`
    )
    .all()
}

async function waitFor<T>(
  probe: () => T | null | undefined | false,
  label: string,
  timeoutMs = 3000
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = probe()
    if (value) {
      return value
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`等待超时：${label}`)
}

function waitForJob(
  fixture: LongReviewJobFixture,
  id: string,
  status: JobRecord['status']
): Promise<JobRecord> {
  return waitFor(() => {
    const job = fixture.runner.get(id)
    return job?.status === status ? job : null
  }, `任务状态 ${status}`)
}

describe('LongReviewJobService validation', () => {
  it('rejects missing volumes and volumes without canon chapters before creating a job', () => {
    const fixture = createFixture()
    expectAppError(
      captureError(() => fixture.service.startVolumeReview({ volumeId: 'missing-volume' })),
      'NOT_FOUND',
      '卷不存在'
    )
    expectAppError(
      captureError(() => fixture.service.startVolumeReview({ volumeId: fixture.volumeIds.v2 })),
      'INVALID_INPUT',
      '本卷尚无已定稿章节，无法进行卷级审阅'
    )
    expect(countJobs(fixture)).toBe(0)
  })

  it('rejects missing or unapproved blueprints before creating a job', () => {
    const fixture = createFixture()
    const spy = vi.spyOn(fixture.blueprints, 'get').mockReturnValue(null)
    expectAppError(
      captureError(() => fixture.service.startVolumeReview({ volumeId: fixture.volumeIds.v1 })),
      'BLUEPRINT_NOT_READY',
      '尚未生成故事蓝图'
    )
    expectAppError(
      captureError(() => fixture.service.startBookReview()),
      'BLUEPRINT_NOT_READY',
      '尚未生成故事蓝图'
    )
    spy.mockRestore()

    fixture.projectSqlite.prepare("UPDATE plan_items SET status = 'proposed'").run()
    expect(fixture.blueprints.get()?.approved).toBe(false)
    expectAppError(
      captureError(() => fixture.service.startVolumeReview({ volumeId: fixture.volumeIds.v1 })),
      'BLUEPRINT_NOT_READY',
      '蓝图尚未批准'
    )
    expectAppError(
      captureError(() => fixture.service.startBookReview()),
      'BLUEPRINT_NOT_READY',
      '蓝图尚未批准'
    )
    expect(countJobs(fixture)).toBe(0)
  })

  it('rejects volume and book reviews when no chapter is canon before creating a job', () => {
    const fixture = createFixture({ commitCanon: false })
    expectAppError(
      captureError(() => fixture.service.startVolumeReview({ volumeId: fixture.volumeIds.v1 })),
      'INVALID_INPUT',
      '本卷尚无已定稿章节，无法进行卷级审阅'
    )
    expectAppError(
      captureError(() => fixture.service.startBookReview()),
      'INVALID_INPUT',
      '尚无已定稿章节，无法进行全书审阅'
    )
    expect(countJobs(fixture)).toBe(0)
  })
})

describe('LongReviewJobService.startVolumeReview', () => {
  it('creates a review job with volume target, records project-scoped review_l2 usage, and returns the run id', async () => {
    const fixture = createFixture()
    // A usage row with no project attribution must not leak into project views.
    fixture.usage.record({ feature: 'review_l2', inputTokens: 1, outputTokens: 1 })
    fixture.provider.enqueue(
      {
        issues: [
          makeLongIssue({ chapterOrder: 1, title: '卷级问题' }),
          makeLongIssue({ chapterOrder: null, title: '全局问题' })
        ]
      },
      { inputTokens: 60, outputTokens: 20, cachedTokens: 7 }
    )

    const job = fixture.service.startVolumeReview({ volumeId: fixture.volumeIds.v1 })
    expect(job).toMatchObject({ type: 'review', status: 'queued', progress: 0 })
    expect(JSON.parse(job.inputJson ?? 'null')).toEqual({ volumeId: fixture.volumeIds.v1 })
    expect(rawTarget(fixture, job.id)).toEqual({
      target_type: 'volume',
      target_id: fixture.volumeIds.v1
    })

    const done = await waitForJob(fixture, job.id, 'done')
    expect(done.progress).toBe(1)
    const output = JSON.parse(done.outputJson ?? 'null') as {
      volumeId: string
      runId: string
    }
    expect(output).toEqual({
      volumeId: fixture.volumeIds.v1,
      runId: expect.any(String)
    })

    const runs = longRuns(fixture)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      id: output.runId,
      layer: 'L2',
      scope: 'volume',
      targetId: fixture.volumeIds.v1,
      status: 'done',
      model: 'review-model',
      promptVersionId: L2_REVIEW_PROMPT_VERSION_ID,
      inputTokens: 60,
      outputTokens: 20,
      error: null
    })

    const inbox = fixture.inbox.getInbox()
    expect(inbox.runs[0]).toMatchObject({
      id: output.runId,
      layer: 'L2',
      scope: 'volume',
      targetId: fixture.volumeIds.v1,
      targetTitle: '第一卷 雨夜启程',
      status: 'done'
    })
    const l2Issues = inbox.issues.filter((issue) => issue.layer === 'L2')
    expect(l2Issues.find((issue) => issue.title === '卷级问题')).toMatchObject({
      chapterId: fixture.chapterIds.c1,
      chapterTitle: '第一章 雨夜',
      status: 'open'
    })
    expect(l2Issues.find((issue) => issue.title === '全局问题')).toMatchObject({
      chapterId: null
    })

    const usageRows = fixture.usage.list(fixture.projectId)
    expect(usageRows).toHaveLength(1)
    expect(usageRows[0]).toMatchObject({
      projectId: fixture.projectId,
      feature: 'review_l2',
      providerId: 'provider-1',
      model: 'review-model',
      inputTokens: 60,
      outputTokens: 20,
      cachedTokens: 7
    })
    expect(fixture.usage.list('other-project')).toEqual([])
    expect(fixture.usage.list()).toHaveLength(2)
    expect(fixture.usage.summary(fixture.projectId).byFeature).toEqual([
      { feature: 'review_l2', inputTokens: 60, outputTokens: 20, costEstimate: 0, unpricedCalls: 1 }
    ])
    expect(fixture.provider.calls[0]?.prompt).toContain('《第一卷 雨夜启程》进行卷级（L2）语义审阅')
  })

  it('sums repair-retry tokens on the run and records each call in the ledger', async () => {
    const fixture = createFixture()
    fixture.provider.enqueue(
      { issues: [makeLongIssue({ chapterOrder: 0 })] },
      { inputTokens: 100, outputTokens: 50, cachedTokens: 10 }
    )
    fixture.provider.enqueue(
      { issues: [makeLongIssue({ title: '修复后问题', chapterOrder: 1 })] },
      { inputTokens: 120, outputTokens: 60, cachedTokens: 5 }
    )

    const job = fixture.service.startVolumeReview({ volumeId: fixture.volumeIds.v1 })
    const done = await waitForJob(fixture, job.id, 'done')
    const output = JSON.parse(done.outputJson ?? 'null') as { runId: string }
    expect(output.runId).toEqual(expect.any(String))

    const runs = longRuns(fixture)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      id: output.runId,
      status: 'done',
      inputTokens: 220,
      outputTokens: 110
    })
    const usageRows = fixture.usage.list(fixture.projectId)
    expect(usageRows).toHaveLength(2)
    expect(usageRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          feature: 'review_l2',
          inputTokens: 100,
          outputTokens: 50,
          cachedTokens: 10
        }),
        expect.objectContaining({
          feature: 'review_l2',
          inputTokens: 120,
          outputTokens: 60,
          cachedTokens: 5
        })
      ])
    )
  })

  it('marks the job and L2 run error when the provider fails', async () => {
    const fixture = createFixture()
    const job = fixture.service.startVolumeReview({ volumeId: fixture.volumeIds.v1 })

    const errored = await waitForJob(fixture, job.id, 'error')
    expect(errored.error).toContain('FakeAiProvider')
    const runs = longRuns(fixture)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ layer: 'L2', scope: 'volume', status: 'error' })
    expect(runs[0]!.error).toContain('FakeAiProvider')
    expect(fixture.usage.list(fixture.projectId)).toEqual([])
  })
})

describe('LongReviewJobService.startBookReview', () => {
  it('creates a review job with project target, records project-scoped review_l3 usage, and returns the run id', async () => {
    const fixture = createFixture()
    fixture.provider.enqueue(
      {
        issues: [
          makeLongIssue({ chapterOrder: 1, title: '全书问题' }),
          makeLongIssue({ chapterOrder: 2, title: '未定稿问题' })
        ]
      },
      { inputTokens: 70, outputTokens: 25, cachedTokens: 4 }
    )

    const job = fixture.service.startBookReview()
    expect(job).toMatchObject({ type: 'review', status: 'queued', progress: 0 })
    expect(JSON.parse(job.inputJson ?? 'null')).toEqual({})
    expect(rawTarget(fixture, job.id)).toEqual({
      target_type: 'project',
      target_id: fixture.projectId
    })

    const done = await waitForJob(fixture, job.id, 'done')
    expect(done.progress).toBe(1)
    const output = JSON.parse(done.outputJson ?? 'null') as { runId: string }
    expect(output).toEqual({ runId: expect.any(String) })

    const runs = longRuns(fixture)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      id: output.runId,
      layer: 'L3',
      scope: 'book',
      targetId: fixture.projectId,
      status: 'done',
      model: 'review-model',
      promptVersionId: L3_REVIEW_PROMPT_VERSION_ID,
      inputTokens: 70,
      outputTokens: 25,
      error: null
    })

    const inbox = fixture.inbox.getInbox()
    expect(inbox.runs[0]).toMatchObject({
      id: output.runId,
      layer: 'L3',
      scope: 'book',
      targetId: fixture.projectId,
      targetTitle: '测试项目',
      status: 'done'
    })
    const l3Issues = inbox.issues.filter((issue) => issue.layer === 'L3')
    expect(l3Issues.find((issue) => issue.title === '全书问题')).toMatchObject({
      chapterId: fixture.chapterIds.c1,
      chapterTitle: '第一章 雨夜',
      status: 'open'
    })
    expect(l3Issues.find((issue) => issue.title === '未定稿问题')).toMatchObject({
      chapterId: null
    })

    const usageRows = fixture.usage.list(fixture.projectId)
    expect(usageRows).toHaveLength(1)
    expect(usageRows[0]).toMatchObject({
      projectId: fixture.projectId,
      feature: 'review_l3',
      providerId: 'provider-1',
      model: 'review-model',
      inputTokens: 70,
      outputTokens: 25,
      cachedTokens: 4
    })
    expect(fixture.usage.list('other-project')).toEqual([])
    expect(fixture.usage.summary(fixture.projectId).byFeature).toEqual([
      { feature: 'review_l3', inputTokens: 70, outputTokens: 25, costEstimate: 0, unpricedCalls: 1 }
    ])
    const prompt = fixture.provider.calls[0]?.prompt ?? ''
    expect(prompt).toContain('《测试项目》进行全书（L3）语义审阅')
    expect(prompt).toContain('## 全书概要')
    expect(prompt).toContain('第一卷 雨夜启程')
  })
  it('resolves review_l2 for volume reviews and review_l3 for book reviews', async () => {
    const fixture = createFixture()
    fixture.provider.enqueue({ issues: [] }, { inputTokens: 5, outputTokens: 2 })
    const volumeJob = fixture.service.startVolumeReview({ volumeId: fixture.volumeIds.v1 })
    await waitForJob(fixture, volumeJob.id, 'done')
    fixture.provider.enqueue({ issues: [] }, { inputTokens: 5, outputTokens: 2 })
    const bookJob = fixture.service.startBookReview()
    await waitForJob(fixture, bookJob.id, 'done')
    expect(fixture.resolvedFeatures).toEqual(['review_l2', 'review_l3'])
  })

})
