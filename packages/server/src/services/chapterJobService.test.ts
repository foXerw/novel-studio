import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type AiRoutingFeature,
  type BlueprintDraft,
  type ChapterExtraction,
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
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { FactOverrideRepository } from '../repositories/factOverrideRepository'
import { ChapterAnalysisService } from './chapterAnalysisService'
import { ChapterContextService } from './chapterContext'
import { ChapterJobService } from './chapterJobService'
import { ChapterService } from './chapterService'
import { ExtractionService } from './extractionService'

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

/** Extraction that quotes the generated draft; chapter time covers the draft. */
function makeExtraction(heroId: string): ChapterExtraction {
  return {
    facts: [
      {
        subjectId: heroId,
        predicate: 'has_ability',
        objectId: null,
        value: '听见影子说话',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '雨落在城墙上。',
        confidence: 0.92
      }
    ],
    events: [],
    knowledge: [],
    foreshadows: [],
    chapterTime: { label: '雨夜', startTick: 1, endTick: 10 }
  }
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
        summary: '林昼的影子'
      }
    ],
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
  resolveAi?: (feature: AiRoutingFeature) => Promise<{ provider: AiProvider; model: string; providerId: string }>
}

interface JobFixture {
  dir: string
  projectSqlite: SqliteDatabase
  librarySqlite: SqliteDatabase
  projectId: string
  chapters: ChapterRepository
  consistency: ConsistencyRepository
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

/**
 * Marks a draft revision analysis-ready without calling AI so the Canon commit
 * gate is satisfied. The repository tests own candidate application details.
 */
function markAnalysisReady(
  sqlite: SqliteDatabase,
  chapterId: string,
  revisionId: string
): void {
  const now = nowIso()
  sqlite
    .prepare<[string]>(
      "UPDATE chapter_revisions SET analysis_status = 'ready', analysis_error = NULL WHERE id = ?"
    )
    .run(revisionId)
  sqlite
    .prepare<[string, string, string, string, string, string]>(
      `INSERT INTO extraction_runs (
         id, chapter_id, revision_id, status, stats_json, started_at, finished_at
       ) VALUES (?, ?, ?, 'done', ?, ?, ?)`
    )
    .run(
      newId(),
      chapterId,
      revisionId,
      JSON.stringify({
        chapterTime: { label: null, startTick: null, endTick: null },
        total: 0,
        pending: 0,
        accepted: 0,
        rejected: 0
      }),
      now,
      now
    )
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
  const approved = blueprint.approve()
  chapters.materializeFromPlan()
  const chapterIds = chapters.list().map((chapter) => chapter.id)
  const hero = approved.entities.find((entity) => entity.name === '林昼')
  if (hero === undefined) {
    throw new Error('测试蓝图缺少主角实体')
  }

  // The second chapter is canon so job-start rejection has a real target.
  const canonChapterId = chapterIds[1]!
  const canonDraft = chapters.createDraft(
    canonChapterId,
    { content: '第二章正文。', summary: '第二章摘要。' },
    draftMeta
  )
  markAnalysisReady(projectSqlite, canonChapterId, canonDraft.revision!.id)
  chapters.commit(canonChapterId, canonDraft.revision!.id)

  const provider =
    options.provider ??
    (() => {
      const fake = new FakeAiProvider()
      fake.enqueue(validDraftResponse, { inputTokens: 40, outputTokens: 20 })
      fake.enqueue(makeExtraction(hero.id), { inputTokens: 80, outputTokens: 30 })
      return fake
    })()
  const runner = new JobRunner(projectSqlite)
  const usage = new UsageRepository(librarySqlite)
  const consistency = new ConsistencyRepository(projectSqlite)
  const context = new ChapterContextService({ blueprint, chapters, consistency })
  const chapterService = new ChapterService({ chapters, consistency, context })
  const analysis = new ChapterAnalysisService({
    chapters,
    consistency,
    extraction: new ExtractionService({ blueprints: blueprint }),
    blueprints: blueprint,
    factOverrides: new FactOverrideRepository(projectSqlite)
  })
  const jobs = new ChapterJobService({
    projectId,
    chapters: chapterService,
    analysis,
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
    consistency,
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

function countRows(fixture: JobFixture, table: string): number {
  const row = fixture.projectSqlite
    .prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`)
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

/** Succeeds on the generation call, then fails the extraction with a typed error. */
class ExtractionFailingProvider implements AiProvider {
  calls = 0

  async generateObject<T>(req: AiGenerationRequest<T>): Promise<AiGenerationResult<T>> {
    void req
    this.calls += 1
    if (this.calls === 1) {
      return {
        object: validDraftResponse as T,
        usage: { inputTokens: 40, outputTokens: 20 }
      }
    }
    throw new AppError('AI_HTTP_TIMEOUT', '抽取服务暂不可用')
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
      // The generation job's output contract is unchanged by analysis.
      expect(output).toEqual({
        chapterId: fixture.chapterId,
        revisionId: expect.any(String)
      })

      const view = fixture.chapters.get(fixture.chapterId)
      expect(view.revision).toMatchObject({
        id: output.revisionId,
        status: 'draft',
        source: 'ai',
        model: 'test-model',
        analysisStatus: 'ready'
      })
      expect(view.summary).toBe(validDraftResponse.summary)

      const analysis = fixture.consistency.getAnalysis(fixture.chapterId)
      expect(analysis).toMatchObject({
        revisionId: output.revisionId,
        status: 'ready',
        candidates: { total: 1, pending: 1, accepted: 0, rejected: 0 },
        chapterTime: { label: '雨夜', startTick: 1, endTick: 10 }
      })

      const rows = fixture.usage.list(fixture.projectId)
      expect(rows).toHaveLength(2)
      expect(rows).toContainEqual(
        expect.objectContaining({
          projectId: fixture.projectId,
          feature: 'generation',
          providerId: 'provider-1',
          model: 'test-model',
          inputTokens: 40,
          outputTokens: 20
        })
      )
      expect(rows).toContainEqual(
        expect.objectContaining({
          projectId: fixture.projectId,
          feature: 'extraction',
          providerId: 'provider-1',
          model: 'test-model',
          inputTokens: 80,
          outputTokens: 30
        })
      )

      const calls = (fixture.provider as FakeAiProvider).calls
      expect(calls).toHaveLength(2)
      expect(calls[0]?.prompt).toContain('节奏快一点')
      const lines = [...calls[1]!.prompt.matchAll(/^\[L(\d+)\] (.*)$/gm)]
      expect(lines.length).toBeGreaterThan(1)
      expect(lines.map((row, index) => {
        expect(row[1]).toBe(String(index + 1))
        expect(row[2]!.length).toBeLessThanOrEqual(300)
        return row[2]
      }).join('')).toBe(longContent)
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
    provider.enqueue(
      {
        facts: [],
        events: [],
        knowledge: [],
        foreshadows: [],
        chapterTime: { label: null, startTick: null, endTick: null }
      },
      { inputTokens: 25, outputTokens: 7 }
    )
    const fixture = createJobFixture({ provider })
    try {
      const job = fixture.jobs.startGenerate({ chapterId: fixture.chapterId })
      await waitForJob(fixture, job.id, 'done')

      const rows = fixture.usage.list()
      expect(rows).toHaveLength(3)
      expect(rows.filter((row) => row.feature === 'generation')).toHaveLength(2)
      expect(rows.filter((row) => row.feature === 'extraction')).toHaveLength(1)
      expect(rows.every((row) => row.projectId === fixture.projectId)).toBe(true)
      expect(
        rows
          .filter((row) => row.feature === 'generation')
          .reduce((total, row) => total + row.inputTokens, 0)
      ).toBe(20)
      expect(fixture.chapters.get(fixture.chapterId).revision?.status).toBe('draft')
    } finally {
      dispose(fixture)
    }
  })

  it('keeps the draft and records an analysis error when analysis fails after generation', async () => {
    const provider = new ExtractionFailingProvider()
    const fixture = createJobFixture({ provider })
    try {
      const job = fixture.jobs.startGenerate({ chapterId: fixture.chapterId })
      const errored = await waitForJob(fixture, job.id, 'error')
      expect(errored.error).toContain('抽取服务暂不可用')

      const view = fixture.chapters.get(fixture.chapterId)
      expect(view.revision).toMatchObject({
        status: 'draft',
        model: 'test-model',
        analysisStatus: 'error'
      })
      expect(view.revision?.analysisError).toContain('抽取服务暂不可用')

      const analysis = fixture.consistency.getAnalysis(fixture.chapterId)
      expect(analysis?.status).toBe('error')
      expect(analysis?.candidates.total).toBe(0)

      expect(() => fixture.jobs.startGenerate({ chapterId: fixture.chapterId })).toThrow('已有草稿')
      expect(fixture.chapters.get(fixture.chapterId).revision?.id).toBe(view.revision?.id)

      // Only the provider call that completed recorded usage.
      const rows = fixture.usage.list()
      expect(rows).toHaveLength(1)
      expect(rows[0]?.feature).toBe('generation')
      for (const table of ['facts', 'events', 'knowledge', 'foreshadows']) {
        expect(countRows(fixture, table)).toBe(0)
      }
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
  it('resolves generation and extraction separately and records each model and usage row', async () => {
    const provider = new FakeAiProvider()
    const features: AiRoutingFeature[] = []
    const fixture = createJobFixture({
      provider,
      resolveAi: async (feature) => {
        features.push(feature)
        return {
          provider,
          model: feature === 'generation' ? 'gen-model' : 'extract-model',
          providerId: 'provider-1'
        }
      }
    })
    try {
      const hero = fixture.projectSqlite
        .prepare<[], { id: string }>("SELECT id FROM entities WHERE name = '林昼'")
        .get()
      if (hero === undefined) throw new Error('missing hero entity')
      provider.enqueue(validDraftResponse, { inputTokens: 40, outputTokens: 20 })
      provider.enqueue(makeExtraction(hero.id), { inputTokens: 80, outputTokens: 30 })

      const job = fixture.jobs.startGenerate({ chapterId: fixture.chapterId })
      const done = await waitForJob(fixture, job.id, 'done')
      expect(features).toEqual(['generation', 'extraction'])
      expect(provider.calls.map((call) => call.model)).toEqual(['gen-model', 'extract-model'])
      const output = JSON.parse(done.outputJson ?? 'null') as { revisionId: string }
      expect(fixture.chapters.get(fixture.chapterId).revision).toMatchObject({
        id: output.revisionId,
        model: 'gen-model'
      })
      const rows = fixture.usage.list(fixture.projectId)
      expect(rows).toContainEqual(
        expect.objectContaining({ feature: 'generation', model: 'gen-model', providerId: 'provider-1' })
      )
      expect(rows).toContainEqual(
        expect.objectContaining({ feature: 'extraction', model: 'extract-model', providerId: 'provider-1' })
      )
    } finally {
      dispose(fixture)
    }
  })

})
