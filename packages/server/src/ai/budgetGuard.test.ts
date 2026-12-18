import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '@novel-studio/core'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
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
