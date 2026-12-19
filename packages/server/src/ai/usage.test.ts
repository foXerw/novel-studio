import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { PricingService } from './pricing'
import { UsageRepository } from './usage'

describe('UsageRepository', () => {
  let dir: string
  let library: SqliteDatabase
  let usage: UsageRepository

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'novel-studio-usage-'))
    library = openSqlite(join(dir, 'library.db'))
    applyLibraryMigrations(library)
    const now = new Date().toISOString()
    library
      .prepare<[string, string, string, string, string]>(
        `INSERT INTO projects (id, name, folder_path, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run('project-1', '测试项目', join(dir, 'project-1'), now, now)
    usage = new UsageRepository(library)
  })

  afterEach(() => {
    library.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('records usage with defaults and lists rows newest first', () => {
    const first = usage.record({
      projectId: null,
      feature: 'blueprint',
      providerId: 'p1',
      model: 'model-a',
      inputTokens: 10,
      outputTokens: 20
    })
    const second = usage.record({
      projectId: 'project-1',
      feature: 'blueprint',
      providerId: 'p1',
      model: 'model-a',
      inputTokens: 1,
      outputTokens: 2,
      cachedTokens: 1,
      costEstimate: 0.0005
    })

    expect(first.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    )
    expect(first).toMatchObject({
      projectId: null,
      feature: 'blueprint',
      providerId: 'p1',
      model: 'model-a',
      inputTokens: 10,
      outputTokens: 20,
      cachedTokens: 0,
      costEstimate: null
    })
    expect(Number.isFinite(Date.parse(first.createdAt))).toBe(true)

    expect(usage.list()).toEqual([second, first])
    expect(usage.list('project-1')).toEqual([second])
    expect(usage.list('project-2')).toEqual([])
  })

  it('sums project totals and lists only populated features in enum order', () => {
    // Recorded out of enum order to prove the summary reorders deterministically.
    usage.record({
      projectId: 'project-1',
      feature: 'review_l1',
      inputTokens: 10,
      outputTokens: 20,
      cachedTokens: 1
    })
    usage.record({
      projectId: 'project-1',
      feature: 'generation',
      inputTokens: 3,
      outputTokens: 4
    })
    usage.record({
      projectId: 'project-1',
      feature: 'review_l1',
      inputTokens: 5,
      outputTokens: 6,
      cachedTokens: 2
    })
    usage.record({
      projectId: null,
      feature: 'extraction',
      inputTokens: 100,
      outputTokens: 200,
      cachedTokens: 50
    })

    expect(usage.summary('project-1')).toEqual({
      inputTokens: 18,
      outputTokens: 30,
      cachedTokens: 3,
      costEstimate: 0,
      byFeature: [
        { feature: 'generation', inputTokens: 3, outputTokens: 4, costEstimate: 0, unpricedCalls: 1 },
        { feature: 'review_l1', inputTokens: 15, outputTokens: 26, costEstimate: 0, unpricedCalls: 2 }
      ]
    })

    // Another project's rows and unattributed rows are excluded entirely.
    expect(usage.summary('missing-project')).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      costEstimate: 0,
      byFeature: []
    })
  })

  it('auto-computes cost from saved model prices and keeps explicit values', () => {
    new PricingService(library).save({
      model: 'deepseek-chat',
      inputPerMillion: 2,
      outputPerMillion: 8,
      cachedInputPerMillion: 1
    })

    const auto = usage.record({
      projectId: 'project-1',
      feature: 'blueprint',
      model: 'deepseek-chat',
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      cachedTokens: 200_000
    })
    expect(auto.costEstimate).toBe(5.8)

    // A model without a price tier records tokens but leaves the cost unknown.
    const unpriced = usage.record({
      projectId: 'project-1',
      feature: 'blueprint',
      model: 'unknown-model',
      inputTokens: 1_000,
      outputTokens: 2_000
    })
    expect(unpriced.costEstimate).toBeNull()

    // Explicit estimates (including null) are never overwritten by pricing.
    const explicit = usage.record({
      projectId: 'project-1',
      feature: 'generation',
      model: 'deepseek-chat',
      inputTokens: 1_000_000,
      outputTokens: 0,
      costEstimate: 0.5
    })
    expect(explicit.costEstimate).toBe(0.5)
    const explicitNull = usage.record({
      projectId: 'project-1',
      feature: 'extraction',
      model: 'deepseek-chat',
      inputTokens: 1_000_000,
      outputTokens: 0,
      costEstimate: null
    })
    expect(explicitNull.costEstimate).toBeNull()
  })

  it('sums cost estimates per feature and in total, ignoring unpriced rows', () => {
    new PricingService(library).save({
      model: 'deepseek-chat',
      inputPerMillion: 2,
      outputPerMillion: 8,
      cachedInputPerMillion: 1
    })
    usage.record({
      projectId: 'project-1',
      feature: 'review_l1',
      model: 'deepseek-chat',
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      cachedTokens: 200_000
    })
    usage.record({
      projectId: 'project-1',
      feature: 'generation',
      model: 'deepseek-chat',
      inputTokens: 1_000_000,
      outputTokens: 0
    })
    usage.record({
      projectId: 'project-1',
      feature: 'review_l1',
      model: 'knowni-model',
      inputTokens: 100,
      outputTokens: 100
    })
    usage.record({
      projectId: null,
      feature: 'extraction',
      model: 'deepseek-chat',
      inputTokens: 1_000_000,
      outputTokens: 1_000_000
    })

    expect(usage.summary('project-1')).toEqual({
      inputTokens: 2_000_100,
      outputTokens: 500_100,
      cachedTokens: 200_000,
      costEstimate: 7.8,
      byFeature: [
        { feature: 'generation', inputTokens: 1_000_000, outputTokens: 0, costEstimate: 2 },
        { feature: 'review_l1', inputTokens: 1_000_100, outputTokens: 500_100, costEstimate: 5.8, unpricedCalls: 1 }
      ]
    })
  })

  it('uses the injected clock and keeps unpriced explicit costs unknown', () => {
    let clock = '2026-11-30T23:59:59.000Z'
    const clocked = new UsageRepository(library, () => clock)
    const first = clocked.record({ projectId: 'project-1', feature: 'blueprint', inputTokens: 1, outputTokens: 1 })
    clock = '2026-12-01T00:00:00.000Z'
    const second = clocked.record({ projectId: 'project-1', feature: 'blueprint', inputTokens: 1, outputTokens: 1 })

    expect(first.createdAt).toBe('2026-11-30T23:59:59.000Z')
    expect(second.createdAt).toBe('2026-12-01T00:00:00.000Z')
    expect(first.costEstimate).toBeNull()
    expect(second.costEstimate).toBeNull()
  })
})
