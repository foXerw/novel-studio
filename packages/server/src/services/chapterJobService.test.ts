import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type BlueprintDraft,
  type JobRecord
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { FakeAiProvider } from '../ai/providers/fake'
import type { AiGenerationRequest, AiGenerationResult, AiProvider } from '../ai/types'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { JobRunner } from '../jobs/jobRunner'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ChapterContextService } from './chapterContext'
import { ChapterJobService } from './chapterJobService'
import { ChapterService } from './chapterService'

const draftMeta = {
  model: 'test-model',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

const longContent = '雨落在城墙上。'.repeat(80)
const validDraftResponse = {
  content: longContent,
  summary: '守夜人发现钟声停了。'
}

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
      }
    ]
  }
}

interface JobFixtureOptions {
  /** Provider used by the job; defaults to a fake with one valid response queued. */
  provider?: AiProvider
  /** Override AI resolution so tests can force a setup failure. */
  resolveAi?: () => Promise<{ provider: AiProvider; model: string; providerId: string }>
}

interface JobFixture {
  dir: string
  projectSqlite: SqliteDatabase
  librarySqlite: SqliteDatabase
  projectId: string
  chapters: ChapterRepository
  runner: JobRunner
  /** The service under test, named to match the brief's fixture snippet. */
  jobs: ChapterJobService
  usage: UsageRepository
  provider: AiProvider
  /** Materialized chapter ids in narrative order. */
  chapterIds: string[]
  chapterId: string
  /** Second chapter already committed to canon. */
  canonChapterId: string
}

function createJobFixture(options: JobFixtureOptions = {}): JobFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-chapter-jobs-'))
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

  // Usage rows are attributed to the project, so the library row must exist.
  librarySqlite
    .prepare<[string, string, string, string, string]>(
      `INSERT INTO projects (id, name, folder_path, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(projectId, '测试项目', join(dir, 'project-1'), now, now)

  const blueprint = new BlueprintRepository(projectSqlite)
  const chapters = new ChapterRepository(projectSqlite)
  const view = blueprint.saveDraft(makeDraft())
  for (const anchor of view.anchors) {
    if (anchor.hardness === 'must') {
      blueprint.approveAnchor(anchor.id)
    }
  }
  blueprint.approve()
  chapters.materializeFromPlan()
  const chapterIds = chapters.list().map((chapter) => chapter.id)

  // The second chapter is canon so job-start rejection has a real target.
  const canonChapterId = chapterIds[1]!
  const canonDraft = chapters.createDraft(
    canonChapterId,
    { content: '第二章正文。', summary: '第二章摘要。' },
    draftMeta
  )
  chapters.commit(canonChapterId, canonDraft.revision!.id)

  const provider =
    options.provider ??
    (() => {
      const fake = new FakeAiProvider()
      fake.enqueue(validDraftResponse, { inputTokens: 40, outputTokens: 20 })
      return fake
    })()
  const runner = new JobRunner(projectSqlite)
  const usage = new UsageRepository(librarySqlite)
  const context = new ChapterContextService({ blueprint, chapters })
  const chapterService = new ChapterService({ chapters, context })
  const jobs = new ChapterJobService({
    projectId,
    chapters: chapterService,
    jobs: runner,
    usage,
    resolveAi:
      options.resolveAi ??
      (async () => ({ provider, model: 'test-model', providerId: 'provider-1' }))
  })

  return {
    dir,
    projectSqlite,
    librarySqlite,
    projectId,
    chapters,
    runner,
    jobs,
    usage,
    provider,
    chapterIds,
    chapterId: chapterIds[0]!,
    canonChapterId
  }
}

function dispose(fixture: JobFixture): void {
  fixture.projectSqlite.close()
  fixture.librarySqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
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
  fixture: JobFixture,
  id: string,
  status: JobRecord['status']
): Promise<JobRecord> {
  return waitFor(() => {
    const job = fixture.runner.get(id)
    return job?.status === status ? job : null
  }, `任务状态 ${status}`)
}

function rawTarget(fixture: JobFixture, jobId: string) {
  return fixture.projectSqlite
    .prepare<[string], { target_type: string | null; target_id: string | null }>(
      'SELECT target_type, target_id FROM jobs WHERE id = ?'
    )
    .get(jobId)
}

function jobCount(fixture: JobFixture): number {
  const row = fixture.projectSqlite
    .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM jobs')
    .get()
  return row?.count ?? 0
}

/** A provider that blocks until its request signal is aborted. */
class HangingProvider implements AiProvider {
  private startedResolve!: () => void
  private settledResolve!: () => void
  readonly started: Promise<void>
  readonly settled: Promise<void>

  constructor() {
    this.started = new Promise<void>((resolve) => {
      this.startedResolve = resolve
    })
    this.settled = new Promise<void>((resolve) => {
      this.settledResolve = resolve
    })
  }

  async generateObject<T>(req: AiGenerationRequest<T>): Promise<AiGenerationResult<T>> {
    this.startedResolve()
    try {
      await new Promise<never>((_, reject) => {
        const abort = () => reject(new AppError('AI_CANCELLED', 'AI 请求已取消'))
        if (req.signal?.aborted === true) {
          abort()
          return
        }
        req.signal?.addEventListener('abort', abort, { once: true })
      })
      throw new Error('unreachable')
    } finally {
      this.settledResolve()
    }
  }

  async testConnection(): Promise<void> {
    // Unused in these tests.
  }
}

describe('ChapterJobService', () => {
  it('runs a generation job, persists the draft, and records usage', async () => {
    const fixture = createJobFixture()
    try {
      const job = fixture.jobs.startGenerate({
        chapterId: fixture.chapterId,
        instruction: '节奏快一点'
      })

      expect(job).toMatchObject({ type: 'generation', status: 'queued', progress: 0 })
      expect(JSON.parse(job.inputJson ?? 'null')).toEqual({
        chapterId: fixture.chapterId,
        instruction: '节奏快一点'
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
      }
      expect(output.chapterId).toBe(fixture.chapterId)

      const view = fixture.chapters.get(fixture.chapterId)
      expect(view.revision).toMatchObject({
        id: output.revisionId,
        status: 'draft',
        source: 'ai',
        model: 'test-model'
      })
      expect(view.summary).toBe(validDraftResponse.summary)

      expect(fixture.usage.list()).toContainEqual(
        expect.objectContaining({
          projectId: fixture.projectId,
          feature: 'generation',
          providerId: 'provider-1',
          model: 'test-model',
          inputTokens: 40,
          outputTokens: 20
        })
      )
      // The row is attributed to the supplied project, not a null project.
      expect(fixture.usage.list(fixture.projectId)).toHaveLength(1)

      const request = (fixture.provider as FakeAiProvider).calls[0]
      expect(request?.prompt).toContain('节奏快一点')
    } finally {
      dispose(fixture)
    }
  })

  it('does not start a generation job for a canon chapter', () => {
    const fixture = createJobFixture()
    try {
      expect(() =>
        fixture.jobs.startGenerate({ chapterId: fixture.canonChapterId })
      ).toThrow('已定稿章节不能重新生成')

      try {
        fixture.jobs.startGenerate({ chapterId: fixture.canonChapterId })
        throw new Error('预期 startGenerate 抛出 AppError')
      } catch (error) {
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('INVALID_INPUT')
      }

      expect(jobCount(fixture)).toBe(0)
      expect(fixture.usage.list()).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a missing chapter before starting a job', () => {
    const fixture = createJobFixture()
    try {
      expect(() => fixture.jobs.startGenerate({ chapterId: 'missing' })).toThrow('章节不存在')
      expect(jobCount(fixture)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('records usage for every provider call, including a validation retry', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue({ content: '', summary: '' }, { inputTokens: 5, outputTokens: 3 })
    provider.enqueue(validDraftResponse, { inputTokens: 15, outputTokens: 9 })
    const fixture = createJobFixture({ provider })
    try {
      const job = fixture.jobs.startGenerate({ chapterId: fixture.chapterId })
      await waitForJob(fixture, job.id, 'done')

      const rows = fixture.usage.list()
      expect(rows).toHaveLength(2)
      expect(rows.every((row) => row.feature === 'generation')).toBe(true)
      expect(rows.every((row) => row.projectId === fixture.projectId)).toBe(true)
      expect(rows.reduce((total, row) => total + row.inputTokens, 0)).toBe(20)
      expect(fixture.chapters.get(fixture.chapterId).revision?.status).toBe('draft')
    } finally {
      dispose(fixture)
    }
  })

  it('marks the job as error when AI resolution fails', async () => {
    const fixture = createJobFixture({
      resolveAi: async () => {
        throw new AppError('AI_NOT_CONFIGURED', '尚未配置 AI 服务商，请先在设置中添加')
      }
    })
    try {
      const job = fixture.jobs.startGenerate({ chapterId: fixture.chapterId })
      const errored = await waitForJob(fixture, job.id, 'error')
      expect(errored.error).toContain('尚未配置')
      expect(fixture.chapters.get(fixture.chapterId).revision).toBeNull()
      expect(fixture.usage.list()).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('leaves no draft when a generation job is cancelled', async () => {
    const provider = new HangingProvider()
    const fixture = createJobFixture({ provider })
    try {
      const job = fixture.jobs.startGenerate({ chapterId: fixture.chapterId })
      await provider.started

      const cancelled = fixture.runner.cancel(job.id)
      expect(cancelled.status).toBe('cancelled')
      await provider.settled
      await new Promise((resolve) => setTimeout(resolve, 20))

      const final = fixture.runner.get(job.id)
      expect(final?.status).toBe('cancelled')
      expect(final?.outputJson).toBeUndefined()
      expect(fixture.chapters.get(fixture.chapterId).revision).toBeNull()
      expect(fixture.usage.list()).toEqual([])
    } finally {
      dispose(fixture)
    }
  })
})
