import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type AiRoutingFeature,
  type BlueprintDirection,
  type BlueprintDraft,
  type BlueprintIntake,
  type BlueprintView,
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
import { BlueprintJobService } from './blueprintJobService'

const seed = '雨夜，失忆少年发现自己能听见影子的低语。'

const intake: BlueprintIntake = {
  premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
  anchors: [
    {
      title: '雨夜初遇',
      description: '少年第一次听见影子说话',
      type: 'event',
      hardness: 'must'
    },
    {
      title: '光影抉择',
      description: '少年必须在两个世界之间做出选择',
      type: 'ending',
      hardness: 'should'
    }
  ],
  gaps: ['影子的真实身份'],
  directions: [
    {
      id: 'd1',
      title: '光与影的平衡',
      tone: '温暖而神秘',
      summary: '少年学会与影子共存，重建两个世界的联系。'
    }
  ]
}

const direction: BlueprintDirection = intake.directions[0]!

const draft: BlueprintDraft = {
  premise: intake.premise,
  storyContract: {
    genre: '奇幻',
    tone: '温暖而神秘',
    themes: ['成长', '身份认同'],
    audience: '青少年与成年奇幻读者',
    endingDirection: '少年接受光影共存，选择守护两个世界'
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
  bibleEntries: [
    { entityKey: 'hero', kind: 'trait', title: '影语者', content: '能听见影子低语的人。' },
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
      title: '光影抉择',
      description: '少年在两个世界之间做出选择',
      type: 'ending',
      hardness: 'should',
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
        }
      ]
    }
  ]
}

interface JobServiceFixture {
  dir: string
  projectSqlite: SqliteDatabase
  librarySqlite: SqliteDatabase
  projectId: string
  repo: BlueprintRepository
  jobs: JobRunner
  usage: UsageRepository
}

function createFixture(): JobServiceFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-blueprint-jobs-'))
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

  return {
    dir,
    projectSqlite,
    librarySqlite,
    projectId,
    repo: new BlueprintRepository(projectSqlite),
    jobs: new JobRunner(projectSqlite),
    usage: new UsageRepository(librarySqlite)
  }
}

function dispose(fixture: JobServiceFixture): void {
  fixture.projectSqlite.close()
  fixture.librarySqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function createService(
  fixture: JobServiceFixture,
  provider: AiProvider,
  options: { model?: string; providerId?: string; features?: AiRoutingFeature[] } = {}
): BlueprintJobService {
  const model = options.model ?? 'test-model'
  const providerId = options.providerId ?? 'provider-1'
  return new BlueprintJobService({
    repo: fixture.repo,
    jobs: fixture.jobs,
    usage: fixture.usage,
    resolveAi: async (feature: AiRoutingFeature) => {
      options.features?.push(feature)
      return { provider, model, providerId }
    }
  })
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

function waitForJob(fixture: JobServiceFixture, id: string, status: JobRecord['status']) {
  return waitFor(() => {
    const job = fixture.jobs.get(id)
    return job?.status === status ? job : null
  }, `任务状态 ${status}`)
}

function rawTarget(fixture: JobServiceFixture, jobId: string) {
  return fixture.projectSqlite
    .prepare<[string], { target_type: string | null; target_id: string | null }>(
      'SELECT target_type, target_id FROM jobs WHERE id = ?'
    )
    .get(jobId)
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

describe('BlueprintJobService intake', () => {
  it('persists the original seed on the project row before the job runs', async () => {
    const fixture = createFixture()
    try {
      const provider = new FakeAiProvider()
      provider.enqueue(intake, { inputTokens: 10, outputTokens: 5 })
      const service = createService(fixture, provider)

      const job = service.startIntake({ seed, projectId: fixture.projectId })

      const row = fixture.projectSqlite
        .prepare<[], { seed_text: string | null }>('SELECT seed_text FROM project')
        .get()
      expect(row?.seed_text).toBe(seed)

      await waitForJob(fixture, job.id, 'done')
      const after = fixture.projectSqlite
        .prepare<[], { seed_text: string | null }>('SELECT seed_text FROM project')
        .get()
      expect(after?.seed_text).toBe(seed)
    } finally {
      dispose(fixture)
    }
  })

  it('runs intake in a job and records its usage', async () => {
    const fixture = createFixture()
    try {
      const provider = new FakeAiProvider()
      provider.enqueue(intake, { inputTokens: 30, outputTokens: 12, cachedTokens: 4 })
      const service = createService(fixture, provider)

      const job = service.startIntake({ seed, projectId: fixture.projectId })
      expect(job).toMatchObject({ type: 'blueprint', status: 'queued', progress: 0 })
      expect(JSON.parse(job.inputJson ?? 'null')).toEqual({ seed, projectId: fixture.projectId })
      expect(rawTarget(fixture, job.id)).toEqual({
        target_type: 'intake',
        target_id: fixture.projectId
      })

      const done = await waitForJob(fixture, job.id, 'done')
      expect(done.progress).toBe(1)
      expect(JSON.parse(done.outputJson ?? 'null')).toEqual(intake)
      expect(fixture.repo.get()).toBeNull()

      const usageRows = fixture.usage.list(fixture.projectId)
      expect(usageRows).toHaveLength(1)
      expect(usageRows[0]).toMatchObject({
        projectId: fixture.projectId,
        feature: 'blueprint',
        providerId: 'provider-1',
        model: 'test-model',
        inputTokens: 30,
        outputTokens: 12,
        cachedTokens: 4
      })
    } finally {
      dispose(fixture)
    }
  })

  it('marks the job as error when AI resolution fails', async () => {
    const fixture = createFixture()
    try {
      const service = new BlueprintJobService({
        repo: fixture.repo,
        jobs: fixture.jobs,
        usage: fixture.usage,
        resolveAi: async () => {
          throw new AppError('AI_NOT_CONFIGURED', '尚未配置 AI 服务商，请先在设置中添加')
        }
      })

      const job = service.startIntake({ seed, projectId: fixture.projectId })
      const errored = await waitForJob(fixture, job.id, 'error')
      expect(errored.error).toContain('尚未配置')
      expect(fixture.usage.list(fixture.projectId)).toEqual([])
    } finally {
      dispose(fixture)
    }
  })
})

describe('BlueprintJobService generate', () => {
  it('saves the generated draft and returns the blueprint view', async () => {
    const fixture = createFixture()
    try {
      const provider = new FakeAiProvider()
      provider.enqueue(draft, { inputTokens: 100, outputTokens: 50 })
      const service = createService(fixture, provider)

      const job = service.startGenerate({
        intake,
        direction,
        projectId: fixture.projectId
      })
      expect(job.type).toBe('blueprint')
      expect(rawTarget(fixture, job.id)).toEqual({
        target_type: 'generate',
        target_id: fixture.projectId
      })

      const done = await waitForJob(fixture, job.id, 'done')
      const view = JSON.parse(done.outputJson ?? 'null') as BlueprintView
      expect(view.premise).toBe(draft.premise)
      expect(view.storyContract).toEqual(draft.storyContract)
      expect(view.entities).toHaveLength(2)
      expect(view.bibleEntries).toHaveLength(2)
      expect(view.anchors).toHaveLength(2)
      expect(view.planItems).toHaveLength(2)
      expect(view.mustAnchorCount).toBe(1)
      expect(view.approvedMustAnchorCount).toBe(0)
      expect(view.approved).toBe(false)
      expect(fixture.repo.get()).toEqual(view)

      const usageRows = fixture.usage.list(fixture.projectId)
      expect(usageRows).toHaveLength(1)
      expect(usageRows[0]).toMatchObject({
        projectId: fixture.projectId,
        feature: 'blueprint',
        providerId: 'provider-1',
        model: 'test-model',
        inputTokens: 100,
        outputTokens: 50
      })
    } finally {
      dispose(fixture)
    }
  })

  it('records usage for every provider call, including a validation retry', async () => {
    const fixture = createFixture()
    try {
      const provider = new FakeAiProvider()
      provider.enqueue(
        { ...draft, plan: 'not-an-array' },
        { inputTokens: 5, outputTokens: 3 }
      )
      provider.enqueue(draft, { inputTokens: 15, outputTokens: 9 })
      const service = createService(fixture, provider)

      const job = service.startGenerate({ intake, direction, projectId: fixture.projectId })
      await waitForJob(fixture, job.id, 'done')

      const usageRows = fixture.usage.list(fixture.projectId)
      expect(usageRows).toHaveLength(2)
      expect(usageRows.every((row) => row.feature === 'blueprint')).toBe(true)
      expect(usageRows.every((row) => row.projectId === fixture.projectId)).toBe(true)
      expect(usageRows.reduce((total, row) => total + row.inputTokens, 0)).toBe(20)
      expect(usageRows.reduce((total, row) => total + row.outputTokens, 0)).toBe(12)
      expect(fixture.repo.get()).not.toBeNull()
    } finally {
      dispose(fixture)
    }
  })

  it('leaves no blueprint when a generate job is cancelled', async () => {
    const fixture = createFixture()
    try {
      const provider = new HangingProvider()
      const service = createService(fixture, provider)

      const job = service.startGenerate({ intake, direction, projectId: fixture.projectId })
      await provider.started

      const cancelled = fixture.jobs.cancel(job.id)
      expect(cancelled.status).toBe('cancelled')
      await provider.settled
      await new Promise((resolve) => setTimeout(resolve, 20))

      const final = fixture.jobs.get(job.id)
      expect(final?.status).toBe('cancelled')
      expect(final?.outputJson).toBeUndefined()
      expect(fixture.repo.get()).toBeNull()
      expect(fixture.usage.list(fixture.projectId)).toEqual([])
    } finally {
      dispose(fixture)
    }
  })
  it('resolves the blueprint feature for intake and generate', async () => {
    const fixture = createFixture()
    try {
      const provider = new FakeAiProvider()
      const features: AiRoutingFeature[] = []
      const service = createService(fixture, provider, { features })
      provider.enqueue(intake, { inputTokens: 1, outputTokens: 1 })
      const seed = '雨夜\n必留：主角绝不说谎。'
      const intakeJob = service.startIntake({ seed, projectId: fixture.projectId })
      await waitForJob(fixture, intakeJob.id, 'done')
      provider.enqueue(draft, { inputTokens: 1, outputTokens: 1 })
      const generateJob = service.startGenerate({
        intake,
        direction: intake.directions[0]!,
        projectId: fixture.projectId
      })
      await waitForJob(fixture, generateJob.id, 'done')
      expect(provider.calls[1]?.prompt).toContain(seed)
      expect(fixture.repo.get()?.seed).toBe(seed)
      expect(features).toEqual(['blueprint', 'blueprint'])
    } finally {
      dispose(fixture)
    }
  })

})
