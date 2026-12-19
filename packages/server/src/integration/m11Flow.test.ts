import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IpcChannels, type AiSettingsView, type JobRecord } from '@novel-studio/core'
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
const JANUARY = '2027-01-05T08:00:00.000Z'
const INVALID_INPUT = {
  ok: false,
  error: { code: 'INVALID_INPUT', message: '输入参数无效' }
}
const NO_ACTIVE_PROJECT = {
  ok: false,
  error: { code: 'NO_ACTIVE_PROJECT', message: '请先打开一个项目' }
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

function providerInput(
  id: string,
  name: string,
  apiKey: string,
  defaultModel = 'deepseek-chat'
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
    name,
    protocol: 'openai_compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey,
    defaultModel
  }
}

interface M11Environment {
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
  clock: { now: string }
  dispose(): void
}

function createEnvironment(): M11Environment {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m11-'))
  const workspaceDir = join(root, 'workspace')
  const library = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(library)
  const clock = { now: DECEMBER }
  const now = (): string => clock.now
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
    clock,
    dispose(): void {
      try {
        registry.close()
      } finally {
        library.close()
      }
    }
  }
}

function disposeEnvironment(env: M11Environment): void {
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

async function importAndOpenProject(env: M11Environment): Promise<{ id: string }> {
  const manuscriptPath = join(env.root, 'm11-manuscript.md')
  writeFileSync(manuscriptPath, MANUSCRIPT, 'utf8')
  const project = env.importer.importManuscript({ path: manuscriptPath, genre: '奇幻' })
  const opened = await env.handlers[IpcChannels.projectsOpen]({ projectId: project.id })
  if (!opened.ok) {
    throw new Error(`expected project to open: ${JSON.stringify(opened.error)}`)
  }
  return { id: project.id }
}

describe('M11 cost, budget, and provider flow', () => {
  it('prices AI usage automatically, reports CNY summaries, and counts unpriced calls', async () => {
    const env = createEnvironment()
    try {
      const saved = await env.handlers[IpcChannels.aiSaveSettings]({
        provider: providerInput('p1', 'DeepSeek', 'sk-m11-secret-123456')
      })
      expect(saved).toMatchObject({ ok: true, data: { defaultProviderId: 'p1' } })
      expect(
        await env.handlers[IpcChannels.costSavePrice]({
          model: 'deepseek-chat',
          inputPerMillion: 2,
          outputPerMillion: 8,
          cachedInputPerMillion: 1
        })
      ).toMatchObject({ ok: true })

      const created = await env.handlers[IpcChannels.projectsCreate]({
        title: 'M11 集成项目',
        genre: '奇幻',
        targetLength: 100_000,
        permissionMode: 'director',
        reviewPreset: 'standard'
      })
      if (!created.ok) throw new Error('expected project creation to succeed')
      const projectId = (created.data as { id: string }).id
      expect(
        await env.handlers[IpcChannels.projectsOpen]({ projectId })
      ).toMatchObject({ ok: true })

      env.provider.enqueue(INTAKE_AI, {
        inputTokens: 1_000_000,
        outputTokens: 500_000,
        cachedTokens: 200_000
      })
      const firstJob = await startIntake(env.handlers)
      expect((await waitForJob(env.handlers, firstJob.id, 'done')).status).toBe('done')

      const rows = env.usage.list(projectId)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        projectId,
        feature: 'blueprint',
        providerId: 'p1',
        model: 'deepseek-chat',
        inputTokens: 1_000_000,
        outputTokens: 500_000,
        cachedTokens: 200_000,
        costEstimate: 5.8
      })

      expect(env.usage.summary(projectId)).toEqual({
        inputTokens: 1_000_000,
        outputTokens: 500_000,
        cachedTokens: 200_000,
        costEstimate: 5.8,
        byFeature: [
          { feature: 'blueprint', inputTokens: 1_000_000, outputTokens: 500_000, costEstimate: 5.8 }
        ]
      })

      expect(await env.handlers[IpcChannels.budgetGetOverview](undefined)).toEqual({
        ok: true,
        data: {
          currency: 'CNY',
          month: '2026-12',
          projectSpent: 5.8,
          globalSpent: 5.8,
          projectLimitOverride: null,
          globalMonthlyLimit: null,
          effectiveLimit: null,
          tokensUsed: 1_500_000,
          projectTokenLimitOverride: null,
          globalMonthlyTokenLimit: null,
          effectiveTokenLimit: null,
          enforcement: 'warn',
          overBudget: false,
          overTokenLimit: false,
          unpricedCalls: 0,
          byFeature: [
            {
              feature: 'blueprint',
              inputTokens: 1_000_000,
              outputTokens: 500_000,
              cachedTokens: 200_000,
              costEstimate: 5.8
            }
          ]
        }
      })

      // Switch to an unpriced model: tokens are recorded, cost stays unknown.
      expect(
        await env.handlers[IpcChannels.aiSaveSettings]({
          provider: providerInput('p1', 'DeepSeek', 'sk-m11-secret-654321', 'mystery-model')
        })
      ).toMatchObject({ ok: true })
      env.provider.enqueue(INTAKE_AI, { inputTokens: 1_000, outputTokens: 500 })
      const secondJob = await startIntake(env.handlers)
      expect((await waitForJob(env.handlers, secondJob.id, 'done')).status).toBe('done')

      const updatedRows = env.usage.list(projectId)
      expect(updatedRows).toHaveLength(2)
      expect(updatedRows.find((row) => row.model === 'mystery-model')?.costEstimate).toBeNull()

      expect(env.usage.summary(projectId)).toEqual({
        inputTokens: 1_001_000,
        outputTokens: 500_500,
        cachedTokens: 200_000,
        costEstimate: 5.8,
        byFeature: [
          {
            feature: 'blueprint',
            inputTokens: 1_001_000,
            outputTokens: 500_500,
            unpricedCalls: 1,
            costEstimate: 5.8
          }
        ]
      })

      expect(await env.handlers[IpcChannels.budgetGetOverview](undefined)).toMatchObject({
        ok: true,
        data: {
          projectSpent: 5.8,
          globalSpent: 5.8,
          unpricedCalls: 1,
          byFeature: [
            {
              feature: 'blueprint',
              inputTokens: 1_001_000,
              outputTokens: 500_500,
              cachedTokens: 200_000,
              costEstimate: 5.8
            }
          ]
        }
      })
    } finally {
      disposeEnvironment(env)
    }
  })

  it('warns, then blocks AI jobs with BUDGET_EXCEEDED, honors project overrides, and resets monthly', async () => {
    const env = createEnvironment()
    try {
      await env.handlers[IpcChannels.aiSaveSettings]({
        provider: providerInput('p1', 'DeepSeek', 'sk-m11-secret-123456')
      })
      await env.handlers[IpcChannels.costSavePrice]({
        model: 'deepseek-chat',
        inputPerMillion: 2,
        outputPerMillion: 8,
        cachedInputPerMillion: 1
      })
      const project = await importAndOpenProject(env)
      const chapters = await env.handlers[IpcChannels.chaptersList](undefined)
      if (!chapters.ok) throw new Error('expected chapters')
      const chapterId = (chapters.data as Array<{ id: string }>)[0]!.id

      // First priced call: 5.8 CNY this month.
      env.provider.enqueue(INTAKE_AI, {
        inputTokens: 1_000_000,
        outputTokens: 500_000,
        cachedTokens: 200_000
      })
      const firstJob = await startIntake(env.handlers)
      await waitForJob(env.handlers, firstJob.id, 'done')

      // Warn mode: over budget (5.8 >= 5) but calls still go through and accrue spend.
      expect(
        await env.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: 5,
          monthlyTokenLimit: null,
          enforcement: 'warn'
        })
      ).toEqual({ ok: true, data: { monthlyLimit: 5, monthlyTokenLimit: null, enforcement: 'warn' } })
      expect(await env.handlers[IpcChannels.budgetGetOverview](undefined)).toMatchObject({
        ok: true,
        data: { projectSpent: 5.8, effectiveLimit: 5, overBudget: true, enforcement: 'warn' }
      })
      env.provider.enqueue(INTAKE_AI, { inputTokens: 1_000_000, outputTokens: 0 })
      const warnedJob = await startIntake(env.handlers)
      expect((await waitForJob(env.handlers, warnedJob.id, 'done')).status).toBe('done')
      expect(env.provider.calls).toHaveLength(2)
      expect(await env.handlers[IpcChannels.budgetGetOverview](undefined)).toMatchObject({
        ok: true,
        data: { projectSpent: 7.8, overBudget: true }
      })

      // Block mode: jobs fail before calling the provider.
      expect(
        await env.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: 5,
          monthlyTokenLimit: null,
          enforcement: 'block'
        })
      ).toMatchObject({ ok: true })
      const blockedJob = await startIntake(env.handlers)
      const blocked = await waitForJob(env.handlers, blockedJob.id, 'error')
      expect(blocked.error).toBe('本月 AI 预算已用尽（已用 ¥7.80 / 预算 ¥5.00），本次调用已阻止')
      expect(env.provider.calls).toHaveLength(2)
      expect(env.usage.list(project.id)).toHaveLength(2)

      // A second AI job service (chapter review) goes through the same guard.
      const reviewStart = await env.handlers[IpcChannels.chaptersRunReview]({ chapterId })
      if (!reviewStart.ok) throw new Error('expected review job to start')
      const blockedReview = await waitForJob(
        env.handlers,
        (reviewStart.data as JobRecord).id,
        'error'
      )
      expect(blockedReview.error).toBe(
        '本月 AI 预算已用尽（已用 ¥7.80 / 预算 ¥5.00），本次调用已阻止'
      )
      expect(env.provider.calls).toHaveLength(2)

      // A project override lifts the block; clearing it inherits the global limit again.
      const overridden = await env.handlers[IpcChannels.budgetSaveProject]({
        monthlyLimit: 100,
        monthlyTokenLimit: null
      })
      expect(overridden).toMatchObject({
        ok: true,
        data: {
          projectLimitOverride: 100,
          globalMonthlyLimit: 5,
          effectiveLimit: 100,
          overBudget: false
        }
      })
      env.provider.enqueue(INTAKE_AI, { inputTokens: 0, outputTokens: 0 })
      const allowedJob = await startIntake(env.handlers)
      expect((await waitForJob(env.handlers, allowedJob.id, 'done')).status).toBe('done')
      expect(env.provider.calls).toHaveLength(3)

      const cleared = await env.handlers[IpcChannels.budgetSaveProject]({
        monthlyLimit: null,
        monthlyTokenLimit: null
      })
      expect(cleared).toMatchObject({
        ok: true,
        data: { projectLimitOverride: null, effectiveLimit: 5, overBudget: true }
      })
      const blockedAgainJob = await startIntake(env.handlers)
      const blockedAgain = await waitForJob(env.handlers, blockedAgainJob.id, 'error')
      expect(blockedAgain.error).toBe(
        '本月 AI 预算已用尽（已用 ¥7.80 / 预算 ¥5.00），本次调用已阻止'
      )
      expect(env.provider.calls).toHaveLength(3)

      // A new UTC month starts from zero spend and is no longer over budget.
      env.clock.now = JANUARY
      expect(await env.handlers[IpcChannels.budgetGetOverview](undefined)).toMatchObject({
        ok: true,
        data: {
          month: '2027-01',
          projectSpent: 0,
          globalSpent: 0,
          effectiveLimit: 5,
          overBudget: false
        }
      })
      env.provider.enqueue(INTAKE_AI, { inputTokens: 0, outputTokens: 0 })
      const januaryJob = await startIntake(env.handlers)
      expect((await waitForJob(env.handlers, januaryJob.id, 'done')).status).toBe('done')
      expect(env.provider.calls).toHaveLength(4)

      // Unpriced calls in block mode add no spend and never block by themselves.
      await env.handlers[IpcChannels.budgetSetGlobal]({
        monthlyLimit: 1,
        monthlyTokenLimit: null,
        enforcement: 'block'
      })
      await env.handlers[IpcChannels.aiSaveSettings]({
        provider: providerInput('p1', 'DeepSeek', 'sk-m11-secret-654321', 'mystery-model')
      })
      env.provider.enqueue(INTAKE_AI, { inputTokens: 5000, outputTokens: 5000 })
      const unpricedJob = await startIntake(env.handlers)
      expect((await waitForJob(env.handlers, unpricedJob.id, 'done')).status).toBe('done')
      expect(env.provider.calls).toHaveLength(5)
      expect(await env.handlers[IpcChannels.budgetGetOverview](undefined)).toMatchObject({
        ok: true,
        data: {
          projectSpent: 0,
          unpricedCalls: 1,
          effectiveLimit: 1,
          overBudget: false,
          enforcement: 'block'
        }
      })
    } finally {
      disposeEnvironment(env)
    }
  })

  it('manages providers, prices, and budgets through IPC with validation and error envelopes', async () => {
    const env = createEnvironment()
    try {
      // No active project yet: project budget endpoints are rejected.
      expect(await env.handlers[IpcChannels.budgetGetOverview](undefined)).toEqual(
        NO_ACTIVE_PROJECT
      )
      expect(
        await env.handlers[IpcChannels.budgetSaveProject]({
          monthlyLimit: 10,
          monthlyTokenLimit: null
        })
      ).toEqual(NO_ACTIVE_PROJECT)

      // Pricing CRUD through IPC.
      expect(await env.handlers[IpcChannels.costGetPricing](undefined)).toEqual({
        ok: true,
        data: []
      })
      expect(
        await env.handlers[IpcChannels.costSavePrice]({
          model: 'deepseek-chat',
          inputPerMillion: 2,
          outputPerMillion: 8,
          cachedInputPerMillion: 1
        })
      ).toEqual({
        ok: true,
        data: [
          {
            model: 'deepseek-chat',
            inputPerMillion: 2,
            outputPerMillion: 8,
            cachedInputPerMillion: 1
          }
        ]
      })
      expect(
        await env.handlers[IpcChannels.costSavePrice]({
          model: 'aaa-model',
          inputPerMillion: 1,
          outputPerMillion: 1
        })
      ).toMatchObject({
        ok: true,
        data: [
          { model: 'aaa-model', inputPerMillion: 1, outputPerMillion: 1, cachedInputPerMillion: null },
          { model: 'deepseek-chat', inputPerMillion: 2, outputPerMillion: 8, cachedInputPerMillion: 1 }
        ]
      })
      expect(
        await env.handlers[IpcChannels.costSavePrice]({
          model: 'bad',
          inputPerMillion: -1,
          outputPerMillion: 1
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await env.handlers[IpcChannels.costDeletePrice]({ model: 'deepseek-chat' })
      ).toMatchObject({ ok: true, data: [{ model: 'aaa-model' }] })
      expect(await env.handlers[IpcChannels.costDeletePrice]({ model: '' })).toEqual(INVALID_INPUT)

      // Global budget validation and persistence.
      expect(await env.handlers[IpcChannels.budgetGetGlobal](undefined)).toEqual({
        ok: true,
        data: { monthlyLimit: null, monthlyTokenLimit: null, enforcement: 'warn' }
      })
      expect(
        await env.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: -1,
          monthlyTokenLimit: null,
          enforcement: 'warn'
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await env.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: 10,
          monthlyTokenLimit: -5,
          enforcement: 'warn'
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await env.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: 10,
          monthlyTokenLimit: 1.5,
          enforcement: 'warn'
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await env.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: 10,
          monthlyTokenLimit: null,
          enforcement: 'nope'
        })
      ).toEqual(INVALID_INPUT)
      expect(
        await env.handlers[IpcChannels.budgetSetGlobal]({
          monthlyLimit: 50,
          monthlyTokenLimit: 250_000,
          enforcement: 'block'
        })
      ).toEqual({
        ok: true,
        data: { monthlyLimit: 50, monthlyTokenLimit: 250_000, enforcement: 'block' }
      })
      expect(await env.handlers[IpcChannels.budgetGetGlobal](undefined)).toEqual({
        ok: true,
        data: { monthlyLimit: 50, monthlyTokenLimit: 250_000, enforcement: 'block' }
      })

      // Provider lifecycle through IPC.
      const firstKey = 'sk-first-secret-1111'
      const secondKey = 'sk-second-secret-2222'
      const savedFirst = await env.handlers[IpcChannels.aiSaveSettings]({
        provider: providerInput('p1', '第一个服务', firstKey)
      })
      expect(savedFirst).toMatchObject({ ok: true, data: { defaultProviderId: 'p1' } })
      await env.handlers[IpcChannels.aiSaveSettings]({
        provider: providerInput('p2', '第二个服务', secondKey, 'deepseek-reasoner'),
        defaultProviderId: 'p1'
      })
      const viewResult = await env.handlers[IpcChannels.aiGetSettings](undefined)
      if (!viewResult.ok) throw new Error('expected settings view')
      const view = viewResult.data as AiSettingsView
      expect(view.defaultProviderId).toBe('p1')
      expect(view.providers.map((provider) => provider.id)).toEqual(['p1', 'p2'])
      expect(JSON.stringify(view)).not.toContain(firstKey)
      expect(JSON.stringify(view)).not.toContain(secondKey)

      expect(
        await env.handlers[IpcChannels.aiSetDefaultProvider]({ providerId: 'p2' })
      ).toMatchObject({ ok: true, data: { defaultProviderId: 'p2' } })
      expect(
        await env.handlers[IpcChannels.aiSetProviderEnabled]({ providerId: 'p1', enabled: false })
      ).toMatchObject({
        ok: true,
        data: {
          providers: [
            expect.objectContaining({ id: 'p1', enabled: false }),
            expect.objectContaining({ id: 'p2', enabled: true })
          ]
        }
      })
      expect(
        await env.handlers[IpcChannels.aiSetDefaultProvider]({ providerId: 'p1' })
      ).toEqual({
        ok: false,
        error: { code: 'INVALID_INPUT', message: '已停用的服务商不能设为默认' }
      })
      expect(
        await env.handlers[IpcChannels.aiSetProviderEnabled]({ providerId: 'p2', enabled: false })
      ).toEqual({
        ok: false,
        error: { code: 'INVALID_INPUT', message: '默认服务商不能停用，请先将其他服务商设为默认' }
      })
      await env.handlers[IpcChannels.aiSetProviderEnabled]({ providerId: 'p1', enabled: true })

      const deletedSecond = await env.handlers[IpcChannels.aiDeleteProvider]({
        providerId: 'p2'
      })
      expect(deletedSecond).toMatchObject({
        ok: true,
        data: {
          defaultProviderId: 'p1',
          providers: [expect.objectContaining({ id: 'p1' })]
        }
      })
      expect(await env.secrets.get('ai:p2')).toBeNull()

      const deletedFirst = await env.handlers[IpcChannels.aiDeleteProvider]({
        providerId: 'p1'
      })
      expect(deletedFirst).toEqual({
        ok: true,
        data: { providers: [], defaultProviderId: null }
      })
      expect(await env.secrets.get('ai:p1')).toBeNull()
      await expect(env.aiSettings.resolve()).rejects.toMatchObject({
        code: 'AI_NOT_CONFIGURED'
      })
      expect(await env.handlers[IpcChannels.aiDeleteProvider]({ providerId: 'p1' })).toEqual({
        ok: false,
        error: { code: 'NOT_FOUND', message: 'AI 服务商不存在' }
      })
    } finally {
      disposeEnvironment(env)
    }
  })
})
