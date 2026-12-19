import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '@novel-studio/core'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { PricingService } from './pricing'
import { retryAiProvider } from './retry'
import { z } from 'zod'
import { mapUsage } from './providers/http'
import { generateStructured } from './structured'
import { BudgetService } from './budget'
import { guardAiProvider } from './budgetGuard'
import { FakeAiProvider } from './providers/fake'
import type { AiProvider } from './types'

describe('guardAiProvider', () => {
  let dir: string
  let library: SqliteDatabase
  let projectDb: SqliteDatabase
  let budget: BudgetService
  let provider: FakeAiProvider

  const spend = (amount: number): void => {
    library
      .prepare(
        `INSERT INTO usage_ledger (
           id, project_id, feature, provider_id, model,
           input_tokens, output_tokens, cached_tokens, cost_estimate, created_at
         ) VALUES (?, ?, ?, NULL, NULL, 0, 0, 0, ?, ?)`
      )
      .run('usage-1', 'project-1', 'generation', amount, '2026-12-02T00:00:00.000Z')
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'novel-studio-guard-'))
    library = openSqlite(join(dir, 'library.db'))
    applyLibraryMigrations(library)
    const now = '2026-01-01T00:00:00.000Z'
    library
      .prepare(
        `INSERT INTO projects (id, name, folder_path, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run('project-1', '测试项目', join(dir, 'project-1'), now, now)
    projectDb = openSqlite(join(dir, 'project.db'))
    applyProjectMigrations(projectDb)
    projectDb
      .prepare('INSERT INTO project (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('project-1', '测试项目', now, now)
    budget = new BudgetService(library, () => '2026-12-18T10:00:00.000Z')
    provider = new FakeAiProvider()
  })

  afterEach(() => {
    projectDb.close()
    library.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const req = { schema: z.object({ ok: z.boolean() }), model: 'm', maxTokens: 6000, prompt: 'p', system: 's' }

  function setCap() {
    new PricingService(library).save({ model: 'm', inputPerMillion: 0, outputPerMillion: 1000 })
    budget.setGlobal({ monthlyLimit: null, monthlyTokenLimit: null, enforcement: 'warn', libraryMonthlyLimit: 10 })
    library.exec("INSERT INTO projects (id,name,folder_path,created_at,updated_at) VALUES ('b','乙','b','a','a')")
  }

  it('atomically reserves 6 of 10 and blocks a concurrent 6 from another project', async () => {
    setCap()
    const first = guardAiProvider(provider, budget, projectDb, 'project-1')
    const second = guardAiProvider(provider, budget, projectDb, 'b')
    provider.enqueue({ ok: true }, { inputTokens: 1, outputTokens: 6000 })
    const pending = first.generateObject(req)
    expect(budget.activity().held).toBe(6)
    await expect(second.generateObject(req)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' })
    await pending
    expect(budget.activity()).toMatchObject({ held: 0, spent: 6, limit: 10 })
    await expect(second.generateObject(req)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' })
    expect(provider.calls).toHaveLength(1)
  })

  it('honours a hold from a different open connection to the same library', async () => {
    setCap()
    const connection = openSqlite(join(dir, 'library.db'))
    try {
      const otherBudget = new BudgetService(connection, () => '2026-12-18T10:00:00.000Z')
      const other = guardAiProvider(provider, otherBudget, projectDb, 'b')
      provider.enqueue({ ok: true }, { inputTokens: 10, outputTokens: 2000 })
      const pending = guardAiProvider(provider, budget, projectDb, 'project-1').generateObject(req)
      await expect(other.generateObject(req)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' })
      await pending
      expect(otherBudget.activity()).toMatchObject({ spent: 2, held: 0 })
      provider.enqueue({ ok: true }, { inputTokens: 20, outputTokens: 6000 })
      await other.generateObject(req)
      expect(budget.activity()).toMatchObject({ spent: 8, held: 0 })
    } finally {
      connection.close()
    }
  })

  it('reserves a timeout, checks every retry and refuses unpriced calls under the library cap', async () => {
    setCap()
    const send = vi.fn(async () => { throw new AppError('AI_HTTP_TIMEOUT', 'timeout') })
    const guarded = guardAiProvider({ generateObject: send, testConnection: async () => {} }, budget, projectDb, 'b')
    const retry = retryAiProvider(guarded, () => 1, { sleep: async () => {} })
    await expect(retry.generateObject(req)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' })
    await expect(guarded.generateObject({ ...req, model: 'unknown' })).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' })
    expect(send).toHaveBeenCalledTimes(1)
    expect(budget.activity().held).toBe(6)
    expect(budget.activity().attempts[0]?.outcome).toBe('timeout')
  })

  it('separates rejected output, fallback, and repair without duplicate billing', async () => {
    setCap()
    const scripted: AiProvider = {
      async generateObject(input) {
        if (!input.repair) input.onFallback?.({ inputTokens: 2, outputTokens: 50 })
        return provider.generateObject(input)
      },
      testConnection: async () => {}
    }
    const guarded = guardAiProvider(scripted, budget, projectDb, 'b', 'extraction', 'p')
    provider.enqueue({ wrong: true }, { inputTokens: 3, outputTokens: 100 })
    provider.enqueue({ ok: true }, { inputTokens: 4, outputTokens: 200 })
    await generateStructured({ ...req, provider: guarded, label: '抽取' })
    const activity = budget.activity('b')
    expect(activity.spent).toBeCloseTo(0.35)
    expect(activity.held).toBe(0)
    expect(activity.attempts).toMatchObject([
      { kind: '修复', outcome: 'success', cost: 0.2, quote: 6, projectName: '乙', feature: 'extraction' },
      { kind: '首次请求 · 文本回退', outcome: 'invalid', cost: 0.1 },
      { kind: '首次请求', outcome: 'invalid', cost: 0.05 }
    ])
  })

  it('settles even if the subsequent fallback is refused before sending', async () => {
    setCap()
    const scripted: AiProvider = {
      async generateObject(input) {
        input.onFallback?.({ inputTokens: 2, outputTokens: 6000 })
        return provider.generateObject(input)
      },
      testConnection: async () => {}
    }
    const guarded = guardAiProvider(scripted, budget, projectDb, 'b')
    await expect(guarded.generateObject(req)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' })
    expect(provider.calls).toHaveLength(0)
    expect(budget.activity()).toMatchObject({ spent: 6, held: 0, attempts: [{ outcome: 'invalid' }] })
  })

  it('does not turn an incomplete report or a cancellation into zero usage', async () => {
    setCap()
    const scripted: AiProvider = {
      async generateObject(input) {
        if (input.signal) throw new AppError('AI_CANCELLED', '已取消')
        return { ...await provider.generateObject(input), usage: mapUsage(undefined) }
      },
      testConnection: async () => {}
    }
    const guarded = guardAiProvider(scripted, budget, projectDb, 'b')
    provider.enqueue({ ok: true })
    await guarded.generateObject({ ...req, maxTokens: 2000 })
    const controller = new AbortController()
    await expect(guarded.generateObject({ ...req, signal: controller.signal })).rejects.toMatchObject({ code: 'AI_CANCELLED' })
    controller.abort()
    await expect(guarded.generateObject({ ...req, signal: controller.signal })).rejects.toMatchObject({ code: 'AI_CANCELLED' })
    expect(budget.activity()).toMatchObject({ spent: 0, held: 8, attempts: [
      { outcome: 'cancelled', cost: null, inputTokens: null, held: 6 },
      { outcome: 'success', cost: null, inputTokens: null, held: 2 }
    ] })
    expect(library.prepare('SELECT * FROM usage_ledger').all()).toEqual([])
    const nextMonth = new BudgetService(library, () => '2027-01-01T00:00:00.000Z')
    expect(nextMonth.activity()).toMatchObject({ held: 0, attempts: [], limit: 10 })
  })

  it('blocks the wrapped provider before any call when over budget in block mode', async () => {
    budget.setGlobal({ monthlyLimit: 1, monthlyTokenLimit: null, enforcement: 'block' })
    spend(1.5)
    const guarded = guardAiProvider(provider, budget, projectDb, 'project-1')
    provider.enqueue({ ok: true }, { inputTokens: 1, outputTokens: 1 })

    await expect(
      guarded.generateObject({
        schema: {} as never,
        system: 's',
        prompt: 'p',
        model: 'm'
      })
    ).rejects.toMatchObject({
      code: 'BUDGET_EXCEEDED',
      message: '本月 AI 预算已用尽（已用 ¥1.50 / 预算 ¥1.00），本次调用已阻止'
    })
    expect(provider.calls).toHaveLength(0)
  })

  it('delegates to the provider when the project is within budget', async () => {
    budget.setGlobal({ monthlyLimit: 10, monthlyTokenLimit: null, enforcement: 'block' })
    spend(1.5)
    const guarded = guardAiProvider(provider, budget, projectDb, 'project-1')
    provider.enqueue({ answer: 42 }, { inputTokens: 10, outputTokens: 5, cachedTokens: 2 })

    const result = await guarded.generateObject({
      schema: {} as never,
      system: 's',
      prompt: 'p',
      model: 'm'
    })
    expect(result).toEqual({
      object: { answer: 42 },
      usage: { inputTokens: 10, outputTokens: 5, cachedTokens: 2 }
    })
    expect(provider.calls).toHaveLength(1)
  })

  it('lets calls through in warn mode even when over budget', async () => {
    budget.setGlobal({ monthlyLimit: 1, monthlyTokenLimit: null, enforcement: 'warn' })
    spend(5)
    const guarded = guardAiProvider(provider, budget, projectDb, 'project-1')
    provider.enqueue({ ok: true })

    await expect(
      guarded.generateObject({ schema: {} as never, system: 's', prompt: 'p', model: 'm' })
    ).resolves.toMatchObject({ object: { ok: true } })
    expect(provider.calls).toHaveLength(1)
  })

  it('honours a project override and ignores unpriced spend', async () => {
    budget.setGlobal({ monthlyLimit: 1, monthlyTokenLimit: null, enforcement: 'block' })
    spend(5)
    budget.setProjectOverride(projectDb, 10, null)
    const guarded = guardAiProvider(provider, budget, projectDb, 'project-1')
    provider.enqueue({ ok: true })

    await expect(
      guarded.generateObject({ schema: {} as never, system: 's', prompt: 'p', model: 'm' })
    ).resolves.toMatchObject({ object: { ok: true } })

    // Another project with only unpriced usage is not blocked by the global limit.
    library.prepare('DELETE FROM usage_ledger').run()
    library
      .prepare(
        `INSERT INTO usage_ledger (
           id, project_id, feature, provider_id, model,
           input_tokens, output_tokens, cached_tokens, cost_estimate, created_at
         ) VALUES (?, ?, ?, NULL, NULL, 100, 100, 0, NULL, ?)`
      )
      .run('usage-2', 'project-1', 'generation', '2026-12-03T00:00:00.000Z')
    budget.setProjectOverride(projectDb, null, null)
    provider.enqueue({ ok: true })
    await expect(
      guarded.generateObject({ schema: {} as never, system: 's', prompt: 'p', model: 'm' })
    ).resolves.toMatchObject({ object: { ok: true } })
  })

  it('blocks the wrapped provider with the token message when over the token limit in block mode', async () => {
    budget.setGlobal({ monthlyLimit: null, monthlyTokenLimit: 1000, enforcement: 'block' })
    library
      .prepare(
        `INSERT INTO usage_ledger (
           id, project_id, feature, provider_id, model,
           input_tokens, output_tokens, cached_tokens, cost_estimate, created_at
         ) VALUES (?, ?, ?, NULL, NULL, ?, 0, 0, 0, ?)`
      )
      .run('usage-tokens', 'project-1', 'generation', 1000, '2026-12-02T00:00:00.000Z')
    const guarded = guardAiProvider(provider, budget, projectDb, 'project-1')
    provider.enqueue({ ok: true })

    await expect(
      guarded.generateObject({ schema: {} as never, system: 's', prompt: 'p', model: 'm' })
    ).rejects.toMatchObject({
      code: 'BUDGET_EXCEEDED',
      message: '本月 AI Token 已用尽（已用 1000 / 上限 1000 tokens），本次调用已阻止'
    })
    expect(provider.calls).toHaveLength(0)

    // Warn mode never blocks on the token limit, and a project override lifts the block.
    budget.setGlobal({ monthlyLimit: null, monthlyTokenLimit: 500, enforcement: 'warn' })
    await expect(
      guarded.generateObject({ schema: {} as never, system: 's', prompt: 'p', model: 'm' })
    ).resolves.toMatchObject({ object: { ok: true } })
    expect(provider.calls).toHaveLength(1)

    budget.setGlobal({ monthlyLimit: null, monthlyTokenLimit: 500, enforcement: 'block' })
    budget.setProjectOverride(projectDb, null, 2000)
    provider.enqueue({ ok: true })
    await expect(
      guarded.generateObject({ schema: {} as never, system: 's', prompt: 'p', model: 'm' })
    ).resolves.toMatchObject({ object: { ok: true } })
    expect(provider.calls).toHaveLength(2)
  })

  it('passes testConnection through without checking the budget', async () => {
    budget.setGlobal({ monthlyLimit: 0, monthlyTokenLimit: null, enforcement: 'block' })
    const inner: AiProvider = {
      generateObject: vi.fn(),
      testConnection: vi.fn(async () => undefined)
    }
    const guarded = guardAiProvider(inner, budget, projectDb, 'project-1')
    await guarded.testConnection()
    expect(inner.testConnection).toHaveBeenCalledTimes(1)
  })

  it('rethrows provider errors unchanged when the call is allowed', async () => {
    budget.setGlobal({ monthlyLimit: null, monthlyTokenLimit: null, enforcement: 'block' })
    const guarded = guardAiProvider(provider, budget, projectDb, 'project-1')
    // Empty FakeAiProvider queue throws an INTERNAL AppError from the provider itself.
    await expect(
      guarded.generateObject({ schema: {} as never, system: 's', prompt: 'p', model: 'm' })
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof AppError &&
        error.code === 'INTERNAL' &&
        error.message.includes('FakeAiProvider 队列为空')
    )
  })
})
