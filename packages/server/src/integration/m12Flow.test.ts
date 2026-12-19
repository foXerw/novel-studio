import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IpcChannels, type JobRecord } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { BudgetService } from '../ai/budget'
import { PricingService } from '../ai/pricing'
import { FakeAiProvider } from '../ai/providers/fake'
import { AiSettingsService } from '../ai/settings'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { createIpcHandlers, type IpcHandlers } from '../ipc/handlers'
import { ProjectRegistry } from '../projects/registry'
import { ExportRecordRepository } from '../repositories/exportRecordRepository'
import { MemorySecretStore } from '../secrets/memorySecretStore'
import { ManuscriptImportService } from '../services/manuscriptImportService'

const DECEMBER = '2026-12-18T10:00:00.000Z'
const INVALID_INPUT = {
  ok: false,
  error: { code: 'INVALID_INPUT', message: '输入参数无效' }
}

const INTAKE_AI = {
  premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
  anchors: [
    {
      title: '雨夜初遇',
      description: '少年第一次听见影子说话',
      type: 'event',
      hardness: 'must'
    }
  ],
  gaps: ['影子的真实身份'],
  directions: [
    {
      id: 'd1',
      title: '光与影的平衡',
      tone: '温暖而神秘',
      summary: '少年学会与影子共存。'
    }
  ]
}

const MANUSCRIPT = '# 雨夜\n\n雨落在无光之城的城墙上。\n\n# 归途\n\n少年推开城门，走进无光之城。\n'
const GENERATED_DRAFT = '雨落在无光之城的城墙上。'.repeat(80)
const EMPTY_EXTRACTION = {
  facts: [],
  events: [],
  knowledge: [],
  foreshadows: [],
  chapterTime: { label: null, startTick: null, endTick: null }
}

function providerInput(
  id: string,
  apiKey: string,
  defaultModel = 'default-model'
): {
  id: string
  name: string
  protocol: 'openai_compatible'
  baseUrl: string
  apiKey: string
  defaultModel: string
} {
  return {
    id,
    name: '路由测试服务',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey,
    defaultModel
  }
}

interface M12Environment {
  root: string
  workspaceDir: string
  library: SqliteDatabase
  registry: ProjectRegistry
  importer: ManuscriptImportService
  secrets: MemorySecretStore
  provider: FakeAiProvider
  aiSettings: AiSettingsService
  usage: UsageRepository
  pricing: PricingService
  budget: BudgetService
  handlers: IpcHandlers
  dispose(): void
}

function createEnvironment(): M12Environment {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m12-'))
  const workspaceDir = join(root, 'workspace')
  const library = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(library)
  const now = (): string => DECEMBER
  const registry = new ProjectRegistry({ library, workspaceDir, now })
  const importer = new ManuscriptImportService({ registry })
  const secrets = new MemorySecretStore()
  const provider = new FakeAiProvider()
  const aiSettings = new AiSettingsService({
    library,
    secretStore: secrets,
    providerFactory: () => provider
  })
  const usage = new UsageRepository(library, now)
  const pricing = new PricingService(library, now)
  const budget = new BudgetService(library, now)
  const handlers = createIpcHandlers({
    appInfo: { version: '0.1.0', platform: 'win32', workspaceDir },
    registry,
    aiSettings,
    usage,
    pricing,
    budget,
    exportRecords: new ExportRecordRepository(library),
    pickPath: async () => null
  })
  return {
    root,
    workspaceDir,
    library,
    registry,
    importer,
    secrets,
    provider,
    aiSettings,
    usage,
    pricing,
    budget,
    handlers,
    dispose(): void {
      try {
        registry.close()
      } finally {
        library.close()
      }
    }
  }
}

function disposeEnvironment(env: M12Environment): void {
  try {
    env.dispose()
  } catch {
    // Preserve the test failure.
  }
  try {
    rmSync(env.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Best-effort temp cleanup on Windows.
  }
}

async function waitForJob(
  handlers: IpcHandlers,
  jobId: string,
  status: 'done' | 'error',
  timeoutMs = 2000
): Promise<JobRecord> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const result = await handlers[IpcChannels.jobsGet]({ jobId })
    if (result.ok) {
      const job = result.data as JobRecord | null
      if (job !== null && job.status === status) {
        return job
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`等待任务状态超时：${status}`)
}

async function startIntake(handlers: IpcHandlers): Promise<JobRecord> {
  const started = await handlers[IpcChannels.blueprintIntake]({ seed: '雨夜，少年听见影子低语。' })
  if (!started.ok) {
    throw new Error(`expected intake to start: ${JSON.stringify(started.error)}`)
  }
  return started.data as JobRecord
}

async function importAndOpenProject(
  env: M12Environment
): Promise<{ id: string; chapterIds: string[] }> {
  const manuscriptPath = join(env.root, 'm12-manuscript.md')
  writeFileSync(manuscriptPath, MANUSCRIPT, 'utf8')
  const project = env.importer.importManuscript({ path: manuscriptPath, genre: '奇幻' })
  const opened = await env.handlers[IpcChannels.projectsOpen]({ projectId: project.id })
  if (!opened.ok) {
    throw new Error(`expected project to open: ${JSON.stringify(opened.error)}`)
  }
  const list = await env.handlers[IpcChannels.chaptersList](undefined)
  if (!list.ok) throw new Error('expected chapter list')
  const chapters = list.data as Array<{ id: string }>
  return { id: project.id, chapterIds: chapters.map((chapter) => chapter.id) }
}

describe('M12 feature model routing flow', () => {
  it('routes AI jobs through IPC overrides, prices each model, and falls back after clearing', async () => {
    const env = createEnvironment()
    try {
      expect(
        await env.handlers[IpcChannels.aiSaveSettings]({
          provider: providerInput('p1', 'sk-m12-secret-123456')
        })
      ).toMatchObject({ ok: true, data: { defaultProviderId: 'p1' } })
      const prices = [
        { model: 'default-model', inputPerMillion: 1, outputPerMillion: 2, cachedInputPerMillion: 0.5 },
        { model: 'blueprint-model', inputPerMillion: 2, outputPerMillion: 4, cachedInputPerMillion: 1 },
        { model: 'review-model', inputPerMillion: 3, outputPerMillion: 6 }
      ]
      for (const price of prices) {
        expect(await env.handlers[IpcChannels.costSavePrice](price)).toMatchObject({ ok: true })
      }

      expect(await env.handlers[IpcChannels.aiGetFeatureModels](undefined)).toEqual({
        ok: true,
        data: [
          { feature: 'blueprint', model: null },
          { feature: 'generation', model: null },
          { feature: 'extraction', model: null },
          { feature: 'review_l1', model: null },
          { feature: 'review_l2', model: null },
          { feature: 'review_l3', model: null },
          { feature: 'impact', model: null },
          { feature: 'story_doctor', model: null }
        ]
      })

      expect(
        await env.handlers[IpcChannels.aiSetFeatureModel]({
          feature: 'blueprint',
          model: '  blueprint-model  '
        })
      ).toMatchObject({ ok: true })
      expect(
        await env.handlers[IpcChannels.aiSetFeatureModel]({
          feature: 'review_l1',
          model: 'review-model'
        })
      ).toMatchObject({ ok: true })

      const listed = await env.handlers[IpcChannels.aiGetFeatureModels](undefined)
      expect(listed).toMatchObject({ ok: true })
      if (!listed.ok) throw new Error('expected feature models')
      const rows = listed.data as Array<{ feature: string; model: string | null }>
      expect(rows.filter((row) => row.model !== null)).toEqual([
        { feature: 'blueprint', model: 'blueprint-model' },
        { feature: 'review_l1', model: 'review-model' }
      ])

      const project = await importAndOpenProject(env)

      // 1) Blueprint intake uses the blueprint override and its price tier.
      env.provider.enqueue(INTAKE_AI, {
        inputTokens: 1_000_000,
        outputTokens: 500_000,
        cachedTokens: 200_000
      })
      const intakeJob = await startIntake(env.handlers)
      await waitForJob(env.handlers, intakeJob.id, 'done')
      expect(env.provider.calls[0]?.model).toBe('blueprint-model')
      const intakeRow = env.usage.list(project.id).find((row) => row.feature === 'blueprint')
      expect(intakeRow).toMatchObject({
        model: 'blueprint-model',
        providerId: 'p1',
        inputTokens: 1_000_000,
        outputTokens: 500_000,
        cachedTokens: 200_000,
        // 0.8M billable input * 2 + 0.2M cached * 1 + 0.5M output * 4 = 3.8
        costEstimate: 3.8
      })

      // 2) L1 review uses the review_l1 override and its price tier.
      env.provider.enqueue({ issues: [] }, { inputTokens: 1000, outputTokens: 500 })
      const reviewStart = await env.handlers[IpcChannels.chaptersRunReview]({
        chapterId: project.chapterIds[0]!
      })
      if (!reviewStart.ok) throw new Error('expected review job to start')
      await waitForJob(env.handlers, (reviewStart.data as JobRecord).id, 'done')
      expect(env.provider.calls[1]?.model).toBe('review-model')
      const reviewRow = env.usage.list(project.id).find((row) => row.feature === 'review_l1')
      expect(reviewRow).toMatchObject({
        model: 'review-model',
        providerId: 'p1',
        // 1000 * 3 / 1M + 500 * 6 / 1M = 0.006
        costEstimate: 0.006
      })

      expect(await env.handlers[IpcChannels.budgetGetOverview](undefined)).toMatchObject({
        ok: true,
        data: {
          projectSpent: 3.806,
          globalSpent: 3.806,
          unpricedCalls: 0,
          byFeature: [
            {
              feature: 'blueprint',
              inputTokens: 1_000_000,
              outputTokens: 500_000,
              cachedTokens: 200_000,
              costEstimate: 3.8
            },
            {
              feature: 'review_l1',
              inputTokens: 1000,
              outputTokens: 500,
              cachedTokens: 0,
              costEstimate: 0.006
            }
          ]
        }
      })

      // 3) Clearing the blueprint override falls back to the provider default model.
      expect(
        await env.handlers[IpcChannels.aiSetFeatureModel]({ feature: 'blueprint', model: null })
      ).toMatchObject({ ok: true })
      env.provider.enqueue(INTAKE_AI, { inputTokens: 1_000_000, outputTokens: 0 })
      const fallbackJob = await startIntake(env.handlers)
      await waitForJob(env.handlers, fallbackJob.id, 'done')
      expect(env.provider.calls[2]?.model).toBe('default-model')
      expect(env.usage.list(project.id)).toContainEqual(
        expect.objectContaining({
          feature: 'blueprint',
          model: 'default-model',
          inputTokens: 1_000_000,
          outputTokens: 0,
          costEstimate: 1
        })
      )
      expect(await env.handlers[IpcChannels.budgetGetOverview](undefined)).toMatchObject({
        ok: true,
        data: { projectSpent: 4.806, globalSpent: 4.806 }
      })

      // 4) Invalid payloads are rejected with the generic input error.
      for (const input of [
        { feature: 'plan', model: 'm' },
        { feature: 'blueprint', model: '   ' },
        { feature: 'blueprint', model: 'x'.repeat(101) },
        { feature: 'blueprint' },
        { feature: 'blueprint', model: 'm', extra: true }
      ]) {
        expect(await env.handlers[IpcChannels.aiSetFeatureModel](input)).toEqual(INVALID_INPUT)
      }
      expect(await env.handlers[IpcChannels.aiGetFeatureModels]({ extra: true })).toEqual(
        INVALID_INPUT
      )

      // 5) Overrides persist in the library database for a fresh service instance.
      const fresh = new AiSettingsService({
        library: env.library,
        secretStore: env.secrets,
        providerFactory: () => env.provider
      })
      expect((await fresh.getFeatureModels()).filter((row) => row.model !== null)).toEqual([
        { feature: 'review_l1', model: 'review-model' }
      ])
    } finally {
      disposeEnvironment(env)
    }
  })

  it('restores an intake and failed blueprint direction after actual SQLite reopens', async () => {
    const env = createEnvironment()
    try {
      const { handlers, provider } = env
      await handlers[IpcChannels.aiSaveSettings]({ provider: providerInput('test', 'test-key') })
      const project = env.registry.create({ title: '旧书', permissionMode: 'director', reviewPreset: 'standard' })
      const reopen = async () => {
        await handlers[IpcChannels.projectsClose](undefined)
        expect((await handlers[IpcChannels.projectsOpen]({ projectId: project.id })).ok).toBe(true)
        return handlers[IpcChannels.blueprintResume](undefined)
      }
      await reopen()
      const interrupted = await startIntake(handlers)
      await waitForJob(handlers, interrupted.id, 'error')
      expect(await reopen()).toMatchObject({ data: { seed: '雨夜，少年听见影子低语。', intake: null } })
      provider.enqueue(INTAKE_AI)
      const job = await startIntake(handlers)
      await waitForJob(handlers, job.id, 'done')
      expect(await reopen()).toMatchObject({ data: { intake: INTAKE_AI, directionId: null } })
      const generate = await handlers[IpcChannels.blueprintGenerate]({
        intake: INTAKE_AI, direction: INTAKE_AI.directions[0]
      })
      if (!generate.ok) throw new Error('generation did not start')
      await waitForJob(handlers, (generate.data as JobRecord).id, 'error')
      expect(await reopen()).toMatchObject({ data: { intake: INTAKE_AI, directionId: 'd1' } })
      expect(env.registry.list()).toHaveLength(1)
      expect(provider.calls).toHaveLength(1)
      expect(env.registry.getActive()!.db.prepare('SELECT COUNT(*) AS n FROM jobs').get()).toEqual({ n: 3 })
    } finally {
      disposeEnvironment(env)
    }
  })

  it('reopens a failed extraction, edits and analyzes the saved draft with just one generation', async () => {
    const env = createEnvironment()
    try {
      const { handlers, provider } = env
      await handlers[IpcChannels.aiSaveSettings]({ provider: providerInput('test', 'test-key') })
      const project = await importAndOpenProject(env)
      const appended = await handlers[IpcChannels.chaptersAppend]({ title: '第三章', summary: '' })
      if (!appended.ok) throw new Error('append failed')
      const chapterId = (appended.data as Array<{ id: string }>).at(-1)!.id
      provider.enqueue({ content: GENERATED_DRAFT, summary: '旧稿' })
      provider.enqueue({})
      provider.enqueue({})
      const start = await handlers[IpcChannels.chaptersGenerate]({ chapterId })
      if (!start.ok) throw new Error('generation failed')
      await waitForJob(handlers, (start.data as JobRecord).id, 'error')
      expect((await handlers[IpcChannels.projectsClose](undefined)).ok).toBe(true)
      expect((await handlers[IpcChannels.projectsOpen]({ projectId: project.id })).ok).toBe(true)
      const saved = await handlers[IpcChannels.chaptersGet]({ chapterId })
      if (!saved.ok) throw new Error('missing draft')
      const { revision } = saved.data as { revision: { id: string; content: string } }
      expect(revision.content).toBe(GENERATED_DRAFT)
      const pair = { chapterId, revisionId: revision.id }
      expect((await handlers[IpcChannels.chaptersGenerate]({ chapterId })).ok).toBe(false)
      expect((await handlers[IpcChannels.chaptersUpdateDraft]({ ...pair, content: '他藏起了铜铃。' })).ok).toBe(true)
      provider.enqueue({ ...EMPTY_EXTRACTION, summary: '铜铃已藏好。' })
      const retry = await handlers[IpcChannels.chaptersAnalyze](pair)
      if (!retry.ok) throw new Error('analysis did not start')
      await waitForJob(handlers, (retry.data as JobRecord).id, 'done')
      expect(provider.calls.at(-1)?.prompt).toContain('他藏起了铜铃。')
      expect(provider.calls.filter(call => call.system === provider.calls[0]!.system)).toHaveLength(1)
      expect(env.usage.list(project.id).filter(row => row.feature === 'generation')).toHaveLength(1)
      expect(await handlers[IpcChannels.chaptersCommit](pair)).toMatchObject({
        ok: true, data: { summary: '铜铃已藏好。', revision: { id: revision.id } }
      })
      expect(env.registry.list()[0]).toMatchObject({ chapterCount: 3, canonChapterCount: 3 })
    } finally {
      disposeEnvironment(env)
    }
  })

  it('routes generation and its extraction analysis to different models within one job', async () => {
    const env = createEnvironment()
    try {
      await env.handlers[IpcChannels.aiSaveSettings]({
        provider: providerInput('p1', 'sk-m12-secret-654321')
      })
      for (const price of [
        { model: 'generation-model', inputPerMillion: 4, outputPerMillion: 8, cachedInputPerMillion: 1 },
        { model: 'extraction-model', inputPerMillion: 0.5, outputPerMillion: 1 }
      ]) {
        expect(await env.handlers[IpcChannels.costSavePrice](price)).toMatchObject({ ok: true })
      }
      await env.handlers[IpcChannels.aiSetFeatureModel]({
        feature: 'generation',
        model: 'generation-model'
      })
      await env.handlers[IpcChannels.aiSetFeatureModel]({
        feature: 'extraction',
        model: 'extraction-model'
      })

      const project = await importAndOpenProject(env)
      const chapterId = project.chapterIds[0]!
      const started = await env.handlers[IpcChannels.chaptersStartRevision]({ chapterId })
      expect(started).toMatchObject({ ok: true })

      env.provider.enqueue(
        { content: GENERATED_DRAFT, summary: '守夜人发现钟声停了。' },
        { inputTokens: 1000, outputTokens: 2000, cachedTokens: 100 }
      )
      env.provider.enqueue(EMPTY_EXTRACTION, { inputTokens: 500, outputTokens: 1000 })

      if (!started.ok) throw new Error('expected a revision')
      const regenerateRevisionId = (started.data as { revision: { id: string } }).revision.id
      const generateStart = await env.handlers[IpcChannels.chaptersGenerate]({ chapterId, regenerateRevisionId })
      if (!generateStart.ok) {
        throw new Error(`expected generation job to start: ${JSON.stringify(generateStart.error)}`)
      }
      const done = await waitForJob(env.handlers, (generateStart.data as JobRecord).id, 'done')
      expect(env.provider.calls.map((call) => call.model)).toEqual([
        'generation-model',
        'extraction-model'
      ])

      const output = JSON.parse(done.outputJson ?? 'null') as { revisionId: string }
      const chapter = await env.handlers[IpcChannels.chaptersGet]({ chapterId })
      if (!chapter.ok) throw new Error('expected chapter view')
      expect(
        (chapter.data as { revision: { id: string; model: string | null } | null }).revision
      ).toMatchObject({ id: output.revisionId, model: 'generation-model' })

      const rows = env.usage.list(project.id)
      const generationRow = rows.find((row) => row.feature === 'generation')
      const extractionRow = rows.find((row) => row.feature === 'extraction')
      expect(generationRow).toMatchObject({
        model: 'generation-model',
        providerId: 'p1',
        inputTokens: 1000,
        outputTokens: 2000,
        cachedTokens: 100,
        // 900 billable input * 4 + 100 cached * 1 + 2000 output * 8 = 19700 / 1M
        costEstimate: 0.0197
      })
      expect(extractionRow).toMatchObject({
        model: 'extraction-model',
        providerId: 'p1',
        inputTokens: 500,
        outputTokens: 1000,
        // 500 * 0.5 + 1000 * 1 = 1250 / 1M
        costEstimate: 0.00125
      })

      expect(await env.handlers[IpcChannels.budgetGetOverview](undefined)).toMatchObject({
        ok: true,
        data: {
          projectSpent: 0.02095,
          unpricedCalls: 0,
          byFeature: [
            {
              feature: 'generation',
              inputTokens: 1000,
              outputTokens: 2000,
              cachedTokens: 100,
              costEstimate: 0.0197
            },
            {
              feature: 'extraction',
              inputTokens: 500,
              outputTokens: 1000,
              cachedTokens: 0,
              costEstimate: 0.00125
            }
          ]
        }
      })
    } finally {
      disposeEnvironment(env)
    }
  })
})
