import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppError, IpcChannels, type JobRecord } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { BudgetService } from '../ai/budget'
import { PricingService } from '../ai/pricing'
import { FakeAiProvider } from '../ai/providers/fake'
import { AiSettingsService } from '../ai/settings'
import { UsageRepository } from '../ai/usage'
import type {
  AiGenerationRequest,
  AiGenerationResult,
  AiProvider
} from '../ai/types'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { createIpcHandlers, type IpcHandlers } from '../ipc/handlers'
import { ProjectRegistry } from '../projects/registry'
import { ExportRecordRepository } from '../repositories/exportRecordRepository'
import { MemorySecretStore } from '../secrets/memorySecretStore'

const NOW = '2026-12-18T10:00:00.000Z'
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

/**
 * Provider that fails the next queued errors before delegating to a
 * FakeAiProvider holding the successful responses.
 */
class FlakyProvider implements AiProvider {
  readonly inner = new FakeAiProvider()
  readonly errors: Error[] = []
  attempts = 0

  async generateObject<T>(req: AiGenerationRequest<T>): Promise<AiGenerationResult<T>> {
    this.attempts += 1
    const next = this.errors.shift()
    if (next !== undefined) {
      throw next
    }
    return this.inner.generateObject(req)
  }

  async testConnection(): Promise<void> {
    await this.inner.testConnection()
  }
}

interface M19Environment {
  root: string
  library: SqliteDatabase
  registry: ProjectRegistry
  secrets: MemorySecretStore
  provider: FlakyProvider
  aiSettings: AiSettingsService
  usage: UsageRepository
  handlers: IpcHandlers
  dispose(): void
}

function createEnvironment(): M19Environment {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m19-'))
  const workspaceDir = join(root, 'workspace')
  const library = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(library)
  const now = (): string => NOW
  const registry = new ProjectRegistry({ library, workspaceDir, now })
  const secrets = new MemorySecretStore()
  const provider = new FlakyProvider()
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
    library,
    registry,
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

function disposeEnvironment(env: M19Environment): void {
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
  timeoutMs = 6000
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
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`等待任务状态超时：${status}`)
}

async function startIntake(env: M19Environment, seed: string): Promise<JobRecord> {
  const started = await env.handlers[IpcChannels.blueprintIntake]({ seed })
  if (!started.ok) throw new Error(`expected intake to start: ${JSON.stringify(started.error)}`)
  return started.data as JobRecord
}

async function configure(env: M19Environment): Promise<string> {
  expect(
    await env.handlers[IpcChannels.aiSaveSettings]({
      provider: {
        id: 'p1',
        name: '重试服务',
        protocol: 'openai_compatible',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-m19-secret-123456',
        defaultModel: 'retry-model'
      }
    })
  ).toMatchObject({ ok: true, data: { defaultProviderId: 'p1' } })
  const project = env.registry.create({
    title: '重试书',
    permissionMode: 'director',
    reviewPreset: 'standard'
  })
  expect(await env.handlers[IpcChannels.projectsOpen]({ projectId: project.id })).toMatchObject({
    ok: true
  })
  return project.id
}

describe('M19 AI retry policy flow', () => {
  it('only sends fixed probe text on explicit request and records it outside the book', async () => {
    const env = createEnvironment()
    try {
      const projectId = await configure(env)
      const test = env.handlers[IpcChannels.aiTestConnection]
      expect(await test({ providerId: 'p1' })).toMatchObject({ ok: true, data: { ok: true } })
      expect(env.provider.attempts).toBe(0)
      env.provider.inner.enqueue({ ok: true }, { inputTokens: 4, outputTokens: 1 })
      env.provider.inner.enqueue({ ok: false }, { inputTokens: 6, outputTokens: 3 })
      expect(await test({ providerId: 'p1', mode: 'generation' })).toMatchObject({ data: { ok: true } })
      expect(await test({ providerId: 'p1', mode: 'structured' })).toMatchObject({ data: { ok: false } })
      expect(env.provider.inner.calls.map(call => call.prompt)).toEqual(['请只回复 OK', '请只返回 {"ok":true}'])
      expect(env.usage.list(projectId)).toEqual([])
      const result = await env.handlers[IpcChannels.budgetActivity]({ scope: 'library' })
      expect(result).toMatchObject({ ok: true, data: { unpriced: 2, attempts: [
        { kind: '结构测试', outcome: 'invalid', inputTokens: 6, cost: null },
        { kind: '生成测试', outcome: 'success', inputTokens: 4, cost: null }
      ] } })
      expect(JSON.stringify(result)).not.toMatch(/请只|sk-m19/)
    } finally {
      disposeEnvironment(env)
    }
  })

  it('does not retry by default, retries transient failures per stored policy, persists it, and never retries auth failures', async () => {
    const env = createEnvironment()
    try {
      const projectId = await configure(env)
      expect(await env.handlers[IpcChannels.aiGetRetryPolicy](undefined)).toEqual({
        ok: true,
        data: { maxRetries: 0 }
      })

      // Default policy 0: a timeout fails the job on the first attempt.
      env.provider.errors.push(new AppError('AI_HTTP_TIMEOUT', 'AI 请求超时，请稍后重试'))
      const first = await startIntake(env, '默认不重试')
      const firstDone = await waitForJob(env.handlers, first.id, 'error')
      expect(firstDone.status).toBe('error')
      expect(env.provider.attempts).toBe(1)
      expect(env.usage.list(projectId)).toEqual([])

      // Policy 2: timeout + HTTP 503 are retried, then the third attempt succeeds.
      expect(await env.handlers[IpcChannels.aiSetRetryPolicy]({ maxRetries: 2 })).toEqual({
        ok: true,
        data: { maxRetries: 2 }
      })
      env.provider.errors.push(
        new AppError('AI_HTTP_TIMEOUT', 'AI 请求超时，请稍后重试'),
        new AppError('INTERNAL', 'AI 服务返回错误（HTTP 503）：upstream unavailable')
      )
      env.provider.inner.enqueue(INTAKE_AI, { inputTokens: 100, outputTokens: 20 })
      const second = await startIntake(env, '瞬态失败重试')
      const secondDone = await waitForJob(env.handlers, second.id, 'done')
      expect(secondDone.status).toBe('done')
      expect(env.provider.attempts).toBe(4)
      expect(env.provider.inner.calls).toHaveLength(1)
      expect(env.usage.list(projectId)).toEqual([
        expect.objectContaining({
          feature: 'blueprint',
          providerId: 'p1',
          model: 'retry-model',
          inputTokens: 100,
          outputTokens: 20
        })
      ])

      // The stored policy survives a fresh settings service over the same library.
      const fresh = new AiSettingsService({ library: env.library, secretStore: env.secrets })
      expect(fresh.getRetryPolicy()).toEqual({ maxRetries: 2 })

      // Policy 5 still never retries an auth failure, even though a success is queued.
      expect(await env.handlers[IpcChannels.aiSetRetryPolicy]({ maxRetries: 5 })).toEqual({
        ok: true,
        data: { maxRetries: 5 }
      })
      env.provider.errors.push(
        new AppError('AI_HTTP_401', '认证失败（HTTP 401），请检查 API Key')
      )
      env.provider.inner.enqueue(INTAKE_AI)
      const third = await startIntake(env, '认证失败不重试')
      const thirdDone = await waitForJob(env.handlers, third.id, 'error')
      expect(thirdDone.status).toBe('error')
      expect(env.provider.attempts).toBe(5)
      const activity = await env.handlers[IpcChannels.budgetActivity]({ scope: 'project' })
      expect(activity).toMatchObject({ ok: true, data: { attempts: [
        { outcome: 'rejected' },
        { outcome: 'success', kind: '首次请求 · 重试 2', feature: 'blueprint' },
        { outcome: 'failed', kind: '首次请求 · 重试 1' },
        { outcome: 'timeout' }, { outcome: 'timeout' }
      ] } })
      expect(env.usage.list(projectId)).toHaveLength(1)
    } finally {
      disposeEnvironment(env)
    }
  })
})
