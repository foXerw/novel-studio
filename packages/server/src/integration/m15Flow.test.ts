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

const NOW = '2026-12-18T10:00:00.000Z'
const INVALID_INPUT = {
  ok: false,
  error: { code: 'INVALID_INPUT', message: '输入参数无效' }
}
const NO_ACTIVE_PROJECT = {
  ok: false,
  error: { code: 'NO_ACTIVE_PROJECT', message: '请先打开一个项目' }
}
const MANUSCRIPT = '# 雨夜\n\n雨落在无光之城的城墙上。\n\n# 归途\n\n少年推开城门，走进无光之城。\n'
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

interface M15Environment {
  root: string
  workspaceDir: string
  library: SqliteDatabase
  registry: ProjectRegistry
  importer: ManuscriptImportService
  secrets: MemorySecretStore
  provider: FakeAiProvider
  aiSettings: AiSettingsService
  usage: UsageRepository
  handlers: IpcHandlers
  dispose(): void
}

function createEnvironment(): M15Environment {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m15-'))
  const workspaceDir = join(root, 'workspace')
  const library = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(library)
  const now = (): string => NOW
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
  const handlers = createIpcHandlers({
    appInfo: { version: '0.1.0', platform: 'win32', workspaceDir },
    registry,
    aiSettings,
    usage,
    pricing: new PricingService(library, now),
    budget: new BudgetService(library, now),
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

function disposeEnvironment(env: M15Environment): void {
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

async function runIntake(env: M15Environment, seed: string): Promise<void> {
  env.provider.enqueue(INTAKE_AI, { inputTokens: 1_000_000, outputTokens: 0 })
  const started = await env.handlers[IpcChannels.blueprintIntake]({ seed })
  if (!started.ok) throw new Error(`expected intake to start: ${JSON.stringify(started.error)}`)
  await waitForJob(env.handlers, (started.data as JobRecord).id, 'done')
}

describe('M15 project-level feature model overrides flow', () => {
  it('routes project override over global override over provider default, persists across reopen, and keeps budget blocking', async () => {
    const env = createEnvironment()
    try {
      expect(
        await env.handlers[IpcChannels.aiSaveSettings]({
          provider: {
            id: 'p1',
            name: '项目路由服务',
            protocol: 'openai_compatible',
            baseUrl: 'https://api.deepseek.com/v1',
            apiKey: 'sk-m15-secret-123456',
            defaultModel: 'default-model'
          }
        })
      ).toMatchObject({ ok: true, data: { defaultProviderId: 'p1' } })
      for (const price of [
        { model: 'default-model', inputPerMillion: 1, outputPerMillion: 2, cachedInputPerMillion: 0.5 },
        { model: 'global-model', inputPerMillion: 2, outputPerMillion: 4, cachedInputPerMillion: 1 },
        { model: 'project-model', inputPerMillion: 3, outputPerMillion: 6 }
      ]) {
        expect(await env.handlers[IpcChannels.costSavePrice](price)).toMatchObject({ ok: true })
      }

      const manuscriptPath = join(env.root, 'm15.md')
      writeFileSync(manuscriptPath, MANUSCRIPT, 'utf8')
      const project = env.importer.importManuscript({ path: manuscriptPath, genre: '奇幻' })
      expect(
        await env.handlers[IpcChannels.projectsOpen]({ projectId: project.id })
      ).toMatchObject({ ok: true })
      await env.handlers[IpcChannels.budgetSaveProject]({ monthlyLimit: 100, monthlyTokenLimit: null })

      expect(
        await env.handlers[IpcChannels.aiSetFeatureModel]({
          feature: 'blueprint',
          model: 'global-model'
        })
      ).toMatchObject({ ok: true })

      const initial = await env.handlers[IpcChannels.aiGetProjectFeatureModels](undefined)
      expect(initial).toEqual({
        ok: true,
        data: [
          { feature: 'blueprint', globalModel: 'global-model', projectModel: null },
          { feature: 'generation', globalModel: null, projectModel: null },
          { feature: 'extraction', globalModel: null, projectModel: null },
          { feature: 'review_l1', globalModel: null, projectModel: null },
          { feature: 'review_l2', globalModel: null, projectModel: null },
          { feature: 'review_l3', globalModel: null, projectModel: null },
          { feature: 'impact', globalModel: null, projectModel: null },
          { feature: 'story_doctor', globalModel: null, projectModel: null }
        ]
      })

      const saved = await env.handlers[IpcChannels.aiSetProjectFeatureModel]({
        feature: 'blueprint',
        model: '  project-model  '
      })
      expect(saved).toEqual({
        ok: true,
        data: [
          { feature: 'blueprint', globalModel: 'global-model', projectModel: 'project-model' },
          { feature: 'generation', globalModel: null, projectModel: null },
          { feature: 'extraction', globalModel: null, projectModel: null },
          { feature: 'review_l1', globalModel: null, projectModel: null },
          { feature: 'review_l2', globalModel: null, projectModel: null },
          { feature: 'review_l3', globalModel: null, projectModel: null },
          { feature: 'impact', globalModel: null, projectModel: null },
          { feature: 'story_doctor', globalModel: null, projectModel: null }
        ]
      })

      const active = env.registry.getActive()
      if (active === null) throw new Error('expected active project')
      const settingsRow = active.db
        .prepare<[], { ai_settings_json: string | null }>(
          'SELECT ai_settings_json FROM project LIMIT 1'
        )
        .get()
      expect(JSON.parse(settingsRow?.ai_settings_json ?? 'null')).toEqual({
        budget: { monthlyLimit: 100 },
        modelOverrides: { blueprint: 'project-model' }
      })

      // 1) Project override wins and its price tier prices the usage.
      await runIntake(env, '项目覆盖')
      expect(env.provider.calls[0]?.model).toBe('project-model')
      expect(env.usage.list(project.id)).toContainEqual(
        expect.objectContaining({
          feature: 'blueprint',
          model: 'project-model',
          providerId: 'p1',
          inputTokens: 1_000_000,
          costEstimate: 3
        })
      )

      // Persisted project override survives a close/reopen runtime rebuild.
      expect(await env.handlers[IpcChannels.projectsClose](undefined)).toMatchObject({ ok: true })
      expect(
        await env.handlers[IpcChannels.aiGetProjectFeatureModels](undefined)
      ).toEqual(NO_ACTIVE_PROJECT)
      expect(
        await env.handlers[IpcChannels.aiSetProjectFeatureModel]({
          feature: 'blueprint',
          model: 'x'
        })
      ).toEqual(NO_ACTIVE_PROJECT)
      expect(
        await env.handlers[IpcChannels.projectsOpen]({ projectId: project.id })
      ).toMatchObject({ ok: true })
      const reopenedRows = await env.handlers[IpcChannels.aiGetProjectFeatureModels](undefined)
      if (!reopenedRows.ok) throw new Error('expected project feature models')
      expect(
        (reopenedRows.data as Array<{ feature: string }>).find(
          (row) => row.feature === 'blueprint'
        )
      ).toEqual({
        feature: 'blueprint',
        globalModel: 'global-model',
        projectModel: 'project-model'
      })

      // 2) Clearing the project override falls back to the global override.
      const clearedProject = await env.handlers[IpcChannels.aiSetProjectFeatureModel]({
        feature: 'blueprint',
        model: null
      })
      if (!clearedProject.ok) throw new Error('expected project override clear')
      expect(
        (clearedProject.data as Array<{ feature: string }>).find(
          (row) => row.feature === 'blueprint'
        )
      ).toEqual({ feature: 'blueprint', globalModel: 'global-model', projectModel: null })
      const afterClear = env.registry.getActive()
      if (afterClear === null) throw new Error('expected active project')
      const clearedSettings = afterClear.db
        .prepare<[], { ai_settings_json: string | null }>(
          'SELECT ai_settings_json FROM project LIMIT 1'
        )
        .get()
      expect(JSON.parse(clearedSettings?.ai_settings_json ?? 'null')).toEqual({
        budget: { monthlyLimit: 100 }
      })

      await runIntake(env, '全局覆盖')
      expect(env.provider.calls[1]?.model).toBe('global-model')
      expect(env.usage.list(project.id)).toContainEqual(
        expect.objectContaining({
          feature: 'blueprint',
          model: 'global-model',
          costEstimate: 2
        })
      )

      // 3) Clearing the global override falls back to the provider default model.
      await env.handlers[IpcChannels.aiSetFeatureModel]({ feature: 'blueprint', model: null })
      await runIntake(env, '默认模型')
      expect(env.provider.calls[2]?.model).toBe('default-model')
      expect(env.usage.list(project.id)).toContainEqual(
        expect.objectContaining({
          feature: 'blueprint',
          model: 'default-model',
          costEstimate: 1
        })
      )
      expect(await env.handlers[IpcChannels.budgetGetOverview](undefined)).toMatchObject({
        ok: true,
        data: {
          projectSpent: 6,
          globalSpent: 6,
          projectLimitOverride: 100,
          unpricedCalls: 0,
          byFeature: [
            {
              feature: 'blueprint',
              inputTokens: 3_000_000,
              outputTokens: 0,
              cachedTokens: 0,
              costEstimate: 6
            }
          ]
        }
      })

      const globalView = await env.handlers[IpcChannels.aiGetFeatureModels](undefined)
      if (!globalView.ok) throw new Error('expected global feature models')
      expect((globalView.data as Array<{ feature: string; model: string | null }>)[0]).toEqual({
        feature: 'blueprint',
        model: null
      })

      // 4) Validation and budget blocking still apply to project-routed calls.
      for (const input of [
        { feature: 'plan', model: 'm' },
        { feature: 'blueprint', model: '   ' },
        { feature: 'blueprint', model: 'x'.repeat(101) },
        { feature: 'blueprint' },
        { feature: 'blueprint', model: 'm', extra: true }
      ]) {
        expect(await env.handlers[IpcChannels.aiSetProjectFeatureModel](input)).toEqual(
          INVALID_INPUT
        )
      }
      expect(
        await env.handlers[IpcChannels.aiGetProjectFeatureModels]({ extra: true })
      ).toEqual(INVALID_INPUT)

      await env.handlers[IpcChannels.aiSetProjectFeatureModel]({
        feature: 'blueprint',
        model: 'project-model'
      })
      await env.handlers[IpcChannels.budgetSaveProject]({ monthlyLimit: null, monthlyTokenLimit: null })
      await env.handlers[IpcChannels.budgetSetGlobal]({
        monthlyLimit: 0,
        monthlyTokenLimit: null,
        enforcement: 'block'
      })
      env.provider.enqueue(INTAKE_AI, { inputTokens: 10, outputTokens: 5 })
      const blockedStart = await env.handlers[IpcChannels.blueprintIntake]({ seed: '阻断' })
      if (!blockedStart.ok) throw new Error('expected intake job to start')
      const blocked = await waitForJob(
        env.handlers,
        (blockedStart.data as JobRecord).id,
        'error'
      )
      expect(blocked.error).toBe('本月 AI 预算已用尽（已用 ¥6.00 / 预算 ¥0.00），本次调用已阻止')
      expect(env.provider.calls).toHaveLength(3)
    } finally {
      disposeEnvironment(env)
    }
  })
})
