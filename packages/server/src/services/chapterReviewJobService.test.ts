import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type AiRoutingFeature,
  type BlueprintDraft,
  type JobRecord,
  type L1IssuePayload
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { L1_REVIEW_PROMPT_VERSION_ID } from '../ai/prompts'
import { FakeAiProvider } from '../ai/providers/fake'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { JobRunner } from '../jobs/jobRunner'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { ChapterContextService } from './chapterContext'
import { ChapterReviewJobService } from './chapterReviewJobService'
import { ChapterReviewService } from './chapterReviewService'
import { ChapterService } from './chapterService'

const CHAPTER_CONTENT = '雨夜，林昼在钟楼下听见影说话。他握紧青铜钥匙。'
const VALID_QUOTE = '林昼在钟楼下听见影说话'

const draftMeta = {
  model: 'test-model',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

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
            beats: [],
            children: []
          },
          {
            key: 'v1c2',
            level: 'chapter',
            title: '第二章 无光之城',
            summary: '少年跟随影子进入被抹去的城市。',
            beats: [],
            children: []
          }
        ]
      }
    ]
  }
}

function makeIssue(overrides: Partial<L1IssuePayload> = {}): L1IssuePayload {
  return {
    severity: 'medium',
    category: 'pacing',
    title: '节奏偏慢',
    description: '中段信息密度偏低。',
    suggestion: '压缩过场描写。',
    anchorQuote: VALID_QUOTE,
    confidence: 0.7,
    ...overrides
  }
}

interface ReviewJobFixture {
  dir: string
  projectSqlite: SqliteDatabase
  librarySqlite: SqliteDatabase
  projectId: string
  emptyChapterId: string
  chapterId: string
  revisionId: string
  chapters: ChapterRepository
  runner: JobRunner
  usage: UsageRepository
  review: ChapterReviewService
  service: ChapterReviewJobService
  provider: FakeAiProvider
  resolvedFeatures: AiRoutingFeature[]
}

function createFixture(): ReviewJobFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-review-jobs-'))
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
    blueprints.approveAnchor(anchor.id)
  }
  blueprints.approve()

  const chapters = new ChapterRepository(projectSqlite)
  chapters.materializeFromPlan()
  const chapterIds = chapters.list().map((chapter) => chapter.id)
  const emptyChapterId = chapterIds[0]!
  const chapterId = chapterIds[1]!
  const created = chapters.createDraft(
    chapterId,
    { content: CHAPTER_CONTENT, summary: '林昼在雨夜听见影说话。' },
    draftMeta
  )

  const consistency = new ConsistencyRepository(projectSqlite)
  const usage = new UsageRepository(librarySqlite)
  const review = new ChapterReviewService({
    projectId,
    chapters,
    blueprints,
    consistency,
    usage
  })
  const chapterService = new ChapterService({
    chapters,
    consistency,
    context: new ChapterContextService({ blueprint: blueprints, chapters, consistency })
  })
  const runner = new JobRunner(projectSqlite)
  const provider = new FakeAiProvider()
  const resolvedFeatures: AiRoutingFeature[] = []
  const service = new ChapterReviewJobService({
    projectId,
    review,
    chapters: chapterService,
    jobs: runner,
    usage,
    resolveAi: async (feature: AiRoutingFeature) => {
      resolvedFeatures.push(feature)
      return { provider, model: 'review-model', providerId: 'provider-1' }
    }
  })

  return {
    dir,
    projectSqlite,
    librarySqlite,
    projectId,
    emptyChapterId,
    chapterId,
    revisionId: created.revision!.id,
    chapters,
    runner,
    usage,
    review,
    service,
    provider,
    resolvedFeatures
  }
}

function dispose(fixture: ReviewJobFixture): void {
  fixture.projectSqlite.close()
  fixture.librarySqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function countJobs(fixture: ReviewJobFixture): number {
  const row = fixture.projectSqlite
    .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM jobs')
    .get()
  return row?.count ?? 0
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
  fixture: ReviewJobFixture,
  id: string,
  status: JobRecord['status']
): Promise<JobRecord> {
  return waitFor(() => {
    const job = fixture.runner.get(id)
    return job?.status === status ? job : null
  }, `任务状态 ${status}`)
}

function rawTarget(fixture: ReviewJobFixture, jobId: string) {
  return fixture.projectSqlite
    .prepare<[string], { target_type: string | null; target_id: string | null }>(
      'SELECT target_type, target_id FROM jobs WHERE id = ?'
    )
    .get(jobId)
}

function l1Runs(fixture: ReviewJobFixture) {
  return fixture.projectSqlite
    .prepare<
      [],
      {
        id: string
        status: string
        input_tokens: number
        output_tokens: number
        prompt_version_id: string | null
      }
    >('SELECT id, status, input_tokens, output_tokens, prompt_version_id FROM review_runs ORDER BY rowid')
    .all()
}

describe('ChapterReviewJobService.startReview', () => {
  it('runs a review job, records review_l1 usage, and returns the newest L1 run id', async () => {
    const fixture = createFixture()
    try {
      fixture.provider.enqueue({ issues: [makeIssue()] }, { inputTokens: 60, outputTokens: 20 })
      const job = fixture.service.startReview({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId
      })

      expect(job).toMatchObject({ type: 'review', status: 'queued', progress: 0 })
      expect(JSON.parse(job.inputJson ?? 'null')).toEqual({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId
      })
      expect(rawTarget(fixture, job.id)).toEqual({
        target_type: 'chapter',
        target_id: fixture.chapterId
      })

      const done = await waitForJob(fixture, job.id, 'done')
      expect(done.progress).toBe(1)
      const output = JSON.parse(done.outputJson ?? 'null') as {
        chapterId: string
        revisionId: string
        runId: string
      }
      expect(output).toEqual({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        runId: expect.any(String)
      })

      const view = fixture.review.getView(fixture.chapterId)
      expect(view.runs[0]).toMatchObject({
        id: output.runId,
        layer: 'L1',
        status: 'done',
        promptVersionId: L1_REVIEW_PROMPT_VERSION_ID,
        inputTokens: 60,
        outputTokens: 20
      })
      expect(view.issues.map((issue) => issue.title)).toEqual(['节奏偏慢'])

      const usageRows = fixture.usage.list(fixture.projectId)
      expect(usageRows).toHaveLength(1)
      expect(usageRows[0]).toMatchObject({
        projectId: fixture.projectId,
        feature: 'review_l1',
        providerId: 'provider-1',
        model: 'review-model',
        inputTokens: 60,
        outputTokens: 20
      })
      expect(fixture.provider.calls[0]?.prompt).toContain(CHAPTER_CONTENT)
    } finally {
      dispose(fixture)
    }
  })

  it('defaults to the current revision when none is supplied', async () => {
    const fixture = createFixture()
    try {
      fixture.provider.enqueue({ issues: [makeIssue()] })
      const job = fixture.service.startReview({ chapterId: fixture.chapterId })
      expect(JSON.parse(job.inputJson ?? 'null')).toEqual({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId
      })

      const done = await waitForJob(fixture, job.id, 'done')
      const output = JSON.parse(done.outputJson ?? 'null') as { revisionId: string }
      expect(output.revisionId).toBe(fixture.revisionId)
      expect(l1Runs(fixture)).toHaveLength(1)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a revision that is not current before starting a job', () => {
    const fixture = createFixture()
    try {
      let error: unknown
      try {
        fixture.service.startReview({
          chapterId: fixture.chapterId,
          revisionId: 'missing-revision'
        })
      } catch (caught) {
        error = caught
      }
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('INVALID_INPUT')
      expect((error as AppError).message).toBe('只能审阅当前版本')
      expect(countJobs(fixture)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a chapter without a revision before starting a job', () => {
    const fixture = createFixture()
    try {
      let error: unknown
      try {
        fixture.service.startReview({ chapterId: fixture.emptyChapterId })
      } catch (caught) {
        error = caught
      }
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('NOT_FOUND')
      expect((error as AppError).message).toBe('版本不存在')
      expect(countJobs(fixture)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('marks the job and the L1 run as error when the provider fails', async () => {
    const fixture = createFixture()
    try {
      const job = fixture.service.startReview({ chapterId: fixture.chapterId })
      const errored = await waitForJob(fixture, job.id, 'error')
      expect(errored.error).toContain('FakeAiProvider')

      const runs = l1Runs(fixture)
      expect(runs).toHaveLength(1)
      expect(runs[0]).toMatchObject({
        status: 'error',
        input_tokens: 0,
        output_tokens: 0,
        prompt_version_id: L1_REVIEW_PROMPT_VERSION_ID
      })
      expect(fixture.usage.list(fixture.projectId)).toEqual([])
    } finally {
      dispose(fixture)
    }
  })
  it('resolves the review_l1 feature for chapter review jobs', async () => {
    const fixture = createFixture()
    try {
      fixture.provider.enqueue({ issues: [makeIssue()] }, { inputTokens: 10, outputTokens: 5 })
      const job = fixture.service.startReview({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId
      })
      await waitForJob(fixture, job.id, 'done')
      expect(fixture.resolvedFeatures).toEqual(['review_l1'])
    } finally {
      dispose(fixture)
    }
  })

})
