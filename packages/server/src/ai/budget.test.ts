import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  AppError,
  type GlobalBudgetInput,
  type UsageFeature
} from '@novel-studio/core'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import {
  BUDGET_ENFORCEMENT_INVALID_MESSAGE,
  BUDGET_INVALID_MESSAGE,
  BudgetService,
  buildBudgetExceededMessage,
  formatYuan
} from './budget'

const DECEMBER = '2026-12-18T10:00:00.000Z'

interface SeedUsage {
  projectId?: string | null
  feature: UsageFeature
  inputTokens?: number
  outputTokens?: number
  cachedTokens?: number
  costEstimate: number | null
  createdAt: string
}

describe('budget formatting helpers', () => {
  it('formats yuan amounts with two decimals and no separators', () => {
    expect(formatYuan(0)).toBe('¥0.00')
    expect(formatYuan(12.5)).toBe('¥12.50')
    expect(formatYuan(1234.567)).toBe('¥1234.57')
    expect(formatYuan(-3)).toBe('-¥3.00')
    expect(formatYuan(Number.NaN)).toBe('¥0.00')
    expect(formatYuan(Number.POSITIVE_INFINITY)).toBe('¥0.00')
  })

  it('builds the blocked-call message with both formatted amounts', () => {
    expect(buildBudgetExceededMessage(12.5, 10)).toBe(
      '本月 AI 预算已用尽（已用 ¥12.50 / 预算 ¥10.00），本次调用已阻止'
    )
  })
})

describe('BudgetService', () => {
  let dir: string
  let library: SqliteDatabase
  let projectDb: SqliteDatabase
  let clock: string
  let budget: BudgetService

  const insertUsage = (rows: SeedUsage[]): void => {
    const statement = library.prepare(
      `INSERT INTO usage_ledger (
         id, project_id, feature, provider_id, model,
         input_tokens, output_tokens, cached_tokens, cost_estimate, created_at
       ) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?)`
    )
    rows.forEach((row, index) => {
      statement.run(
        `usage-${row.feature}-${row.createdAt}-${index}-${Math.random()}`,
        row.projectId ?? 'project-1',
        row.feature,
        row.inputTokens ?? 0,
        row.outputTokens ?? 0,
        row.cachedTokens ?? 0,
        row.costEstimate,
        row.createdAt
      )
    })
  }

  const setSetting = (key: string, valueJson: string): void => {
    library
      .prepare(
        `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(key, valueJson, clock)
  }

  const readProjectSettings = (): string | null => {
    const row = projectDb
      .prepare<[], { ai_settings_json: string | null }>(
        'SELECT ai_settings_json FROM project LIMIT 1'
      )
      .get()
    return row?.ai_settings_json ?? null
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'novel-studio-budget-'))
    library = openSqlite(join(dir, 'library.db'))
    applyLibraryMigrations(library)
    const now = '2026-01-01T00:00:00.000Z'
    library
      .prepare(
        `INSERT INTO projects (id, name, folder_path, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run('project-1', '测试项目', join(dir, 'project-1'), now, now)
    library
      .prepare(
        `INSERT INTO projects (id, name, folder_path, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run('project-2', '另一个项目', join(dir, 'project-2'), now, now)

    projectDb = openSqlite(join(dir, 'project.db'))
    applyProjectMigrations(projectDb)
    projectDb
      .prepare('INSERT INTO project (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('project-1', '测试项目', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')

    clock = DECEMBER
    budget = new BudgetService(library, () => clock)
  })

  afterEach(() => {
    projectDb.close()
    library.close()
    rmSync(dir, { recursive: true, force: true })
  })

  describe('global budget', () => {
    it('defaults to unlimited with warn enforcement', () => {
      expect(budget.getGlobal()).toEqual({ monthlyLimit: null, enforcement: 'warn' })
    })

    it('persists global limits and enforcement in app_settings', () => {
      expect(budget.setGlobal({ monthlyLimit: 0, enforcement: 'block' })).toEqual({
        monthlyLimit: 0,
        enforcement: 'block'
      })
      expect(new BudgetService(library, () => clock).getGlobal()).toEqual({
        monthlyLimit: 0,
        enforcement: 'block'
      })

      expect(budget.setGlobal({ monthlyLimit: 1_000_000_000, enforcement: 'warn' })).toEqual({
        monthlyLimit: 1_000_000_000,
        enforcement: 'warn'
      })
      expect(budget.setGlobal({ monthlyLimit: null, enforcement: 'warn' })).toEqual({
        monthlyLimit: null,
        enforcement: 'warn'
      })
      const rows = library
        .prepare<[string], { key: string; value_json: string; updated_at: string }>(
          'SELECT key, value_json, updated_at FROM app_settings WHERE key LIKE ?'
        )
        .all('budget.%')
      expect(rows.every((row) => row.updated_at === DECEMBER)).toBe(true)
      expect(rows.find((row) => row.key === 'budget.monthlyLimit')?.value_json).toBe('null')
      expect(rows.find((row) => row.key === 'budget.enforcement')?.value_json).toBe('"warn"')
    })

    it('falls back to defaults when stored values are malformed or out of range', () => {
      setSetting('budget.monthlyLimit', 'not json')
      setSetting('budget.enforcement', '"strict"')
      expect(budget.getGlobal()).toEqual({ monthlyLimit: null, enforcement: 'warn' })

      setSetting('budget.monthlyLimit', JSON.stringify(-5))
      setSetting('budget.enforcement', JSON.stringify('block'))
      expect(budget.getGlobal()).toEqual({ monthlyLimit: null, enforcement: 'block' })

      setSetting('budget.monthlyLimit', JSON.stringify('50'))
      setSetting('budget.enforcement', '123')
      expect(budget.getGlobal()).toEqual({ monthlyLimit: null, enforcement: 'warn' })
    })

    it('rejects invalid limits and enforcement modes without writing', () => {
      const invalidAmounts = [-1, 1_000_000_000.01, Number.NaN, Number.POSITIVE_INFINITY]
      for (const monthlyLimit of invalidAmounts) {
        expect(() => budget.setGlobal({ monthlyLimit, enforcement: 'warn' })).toThrowError(
          BUDGET_INVALID_MESSAGE
        )
      }
      expect(() =>
        budget.setGlobal({
          monthlyLimit: 10,
          enforcement: 'ignore'
        } as unknown as GlobalBudgetInput)
      ).toThrowError(BUDGET_ENFORCEMENT_INVALID_MESSAGE)
      try {
        budget.setGlobal({ monthlyLimit: -1, enforcement: 'warn' })
        expect.unreachable('setGlobal should have thrown')
      } catch (error) {
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('INVALID_INPUT')
      }
      expect(budget.getGlobal()).toEqual({ monthlyLimit: null, enforcement: 'warn' })
    })
  })

  describe('project override', () => {
    it('stores, replaces, and clears the override while preserving other settings', () => {
      projectDb
        .prepare('UPDATE project SET ai_settings_json = ? WHERE id = ?')
        .run(JSON.stringify({ modelOverrides: { plan: 'cheap-model' }, budget: { note: 'x' } }), 'project-1')

      expect(budget.getProjectOverride(projectDb)).toBeNull()

      budget.setProjectOverride(projectDb, 25)
      expect(budget.getProjectOverride(projectDb)).toBe(25)
      expect(JSON.parse(readProjectSettings() ?? 'null')).toEqual({
        modelOverrides: { plan: 'cheap-model' },
        budget: { note: 'x', monthlyLimit: 25 }
      })
      expect(
        projectDb
          .prepare<[string], { updated_at: string }>(
            'SELECT updated_at FROM project WHERE id = ?'
          )
          .get('project-1')?.updated_at
      ).toBe(DECEMBER)

      // Zero is a real override (block everything once anything is spent).
      budget.setProjectOverride(projectDb, 0)
      expect(budget.getProjectOverride(projectDb)).toBe(0)

      budget.setProjectOverride(projectDb, null)
      expect(budget.getProjectOverride(projectDb)).toBeNull()
      expect(JSON.parse(readProjectSettings() ?? 'null')).toEqual({
        modelOverrides: { plan: 'cheap-model' },
        budget: { note: 'x' }
      })
    })

    it('removes the budget object once its last key is cleared', () => {
      budget.setProjectOverride(projectDb, 40)
      budget.setProjectOverride(projectDb, null)
      expect(JSON.parse(readProjectSettings() ?? 'null')).toEqual({})
    })

    it('treats malformed JSON and invalid stored overrides as absent', () => {
      projectDb
        .prepare('UPDATE project SET ai_settings_json = ? WHERE id = ?')
        .run('{broken', 'project-1')
      expect(budget.getProjectOverride(projectDb)).toBeNull()
      budget.setProjectOverride(projectDb, 12)
      expect(JSON.parse(readProjectSettings() ?? 'null')).toEqual({ budget: { monthlyLimit: 12 } })

      for (const stored of [
        JSON.stringify({ budget: { monthlyLimit: -1 } }),
        JSON.stringify({ budget: { monthlyLimit: '12' } }),
        JSON.stringify({ budget: { monthlyLimit: 1_000_000_001 } }),
        JSON.stringify({ budget: 'nope' }),
        JSON.stringify(['budget'])
      ]) {
        projectDb
          .prepare('UPDATE project SET ai_settings_json = ? WHERE id = ?')
          .run(stored, 'project-1')
        expect(budget.getProjectOverride(projectDb)).toBeNull()
      }
    })

    it('validates overrides before writing and ignores missing project rows', () => {
      projectDb.prepare('DELETE FROM project').run()
      expect(budget.getProjectOverride(projectDb)).toBeNull()
      budget.setProjectOverride(projectDb, 10)
      budget.setProjectOverride(projectDb, null)

      expect(() => budget.setProjectOverride(projectDb, -1)).toThrowError(BUDGET_INVALID_MESSAGE)
      expect(() => budget.setProjectOverride(projectDb, Number.NaN)).toThrowError(
        BUDGET_INVALID_MESSAGE
      )
    })
  })

  describe('overview', () => {
    beforeEach(() => {
      insertUsage([
        // This month, project-1.
        {
          feature: 'review_l1',
          inputTokens: 1000,
          outputTokens: 2000,
          cachedTokens: 300,
          costEstimate: 0.03,
          createdAt: '2026-12-02T00:00:00.000Z'
        },
        {
          feature: 'generation',
          inputTokens: 1000,
          outputTokens: 2000,
          cachedTokens: 300,
          costEstimate: 0.02,
          createdAt: '2026-12-03T00:00:00.000Z'
        },
        {
          feature: 'blueprint',
          inputTokens: 50,
          outputTokens: 60,
          costEstimate: null,
          createdAt: '2026-12-04T00:00:00.000Z'
        },
        // Previous month, project-1: excluded from the December overview.
        {
          feature: 'generation',
          inputTokens: 9999,
          outputTokens: 9999,
          costEstimate: 1.5,
          createdAt: '2026-11-30T23:59:59.000Z'
        },
        // This month, another project: counts toward global spend only.
        {
          projectId: 'project-2',
          feature: 'generation',
          inputTokens: 100,
          outputTokens: 100,
          costEstimate: 0.5,
          createdAt: '2026-12-05T00:00:00.000Z'
        }
      ])
    })

    it('aggregates monthly project and global spend with enum-ordered features', () => {
      expect(budget.getOverview(projectDb, 'project-1')).toEqual({
        currency: 'CNY',
        month: '2026-12',
        projectSpent: 0.05,
        globalSpent: 0.55,
        projectLimitOverride: null,
        globalMonthlyLimit: null,
        effectiveLimit: null,
        enforcement: 'warn',
        overBudget: false,
        unpricedCalls: 1,
        byFeature: [
          {
            feature: 'blueprint',
            inputTokens: 50,
            outputTokens: 60,
            cachedTokens: 0,
            costEstimate: 0
          },
          {
            feature: 'generation',
            inputTokens: 1000,
            outputTokens: 2000,
            cachedTokens: 300,
            costEstimate: 0.02
          },
          {
            feature: 'review_l1',
            inputTokens: 1000,
            outputTokens: 2000,
            cachedTokens: 300,
            costEstimate: 0.03
          }
        ]
      })
    })

    it('inherits the global limit, and an override replaces it', () => {
      budget.setGlobal({ monthlyLimit: 10, enforcement: 'block' })
      expect(budget.getOverview(projectDb, 'project-1')).toMatchObject({
        projectLimitOverride: null,
        globalMonthlyLimit: 10,
        effectiveLimit: 10,
        enforcement: 'block',
        overBudget: false
      })

      budget.setProjectOverride(projectDb, 0.05)
      expect(budget.getOverview(projectDb, 'project-1')).toMatchObject({
        projectLimitOverride: 0.05,
        globalMonthlyLimit: 10,
        effectiveLimit: 0.05,
        enforcement: 'block',
        overBudget: true
      })

      budget.setProjectOverride(projectDb, 1)
      expect(budget.getOverview(projectDb, 'project-1')).toMatchObject({
        effectiveLimit: 1,
        overBudget: false
      })

      budget.setProjectOverride(projectDb, null)
      budget.setGlobal({ monthlyLimit: null, enforcement: 'warn' })
      expect(budget.getOverview(projectDb, 'project-1')).toMatchObject({
        effectiveLimit: null,
        overBudget: false,
        enforcement: 'warn'
      })
    })

    it('treats a zero global limit as immediately over budget even with no usage', () => {
      budget.setGlobal({ monthlyLimit: 0, enforcement: 'block' })
      const overview = budget.getOverview(projectDb, 'project-1')
      expect(overview.projectSpent).toBe(0.05)
      expect(overview.effectiveLimit).toBe(0)
      expect(overview.overBudget).toBe(true)
    })

    it('reports an empty month without usage rows', () => {
      clock = '2027-01-01T00:00:00.000Z'
      expect(budget.getOverview(projectDb, 'project-1')).toEqual({
        currency: 'CNY',
        month: '2027-01',
        projectSpent: 0,
        globalSpent: 0,
        projectLimitOverride: null,
        globalMonthlyLimit: null,
        effectiveLimit: null,
        enforcement: 'warn',
        overBudget: false,
        unpricedCalls: 0,
        byFeature: []
      })
    })

    it('rounds aggregated costs to six decimals', () => {
      insertUsage([
        {
          feature: 'plan',
          costEstimate: 0.0000004,
          createdAt: '2026-12-06T00:00:00.000Z'
        },
        {
          feature: 'plan',
          costEstimate: 0.0000006,
          createdAt: '2026-12-06T00:00:00.000Z'
        }
      ])
      const overview = budget.getOverview(projectDb, 'project-1')
      expect(overview.byFeature.find((row) => row.feature === 'plan')?.costEstimate).toBe(0.000001)
      expect(overview.projectSpent).toBe(0.050001)
    })
  })

  describe('assertCanCall', () => {
    beforeEach(() => {
      insertUsage([
        {
          feature: 'generation',
          costEstimate: 0.05,
          createdAt: '2026-12-02T00:00:00.000Z'
        }
      ])
    })

    it('throws BUDGET_EXCEEDED in block mode once spend reaches the limit', () => {
      clock = DECEMBER
      budget.setGlobal({ monthlyLimit: 0.05, enforcement: 'block' })
      try {
        budget.assertCanCall(projectDb, 'project-1')
        expect.unreachable('assertCanCall should have thrown')
      } catch (error) {
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('BUDGET_EXCEEDED')
        expect((error as AppError).message).toBe(
          '本月 AI 预算已用尽（已用 ¥0.05 / 预算 ¥0.05），本次调用已阻止'
        )
      }
    })

    it('never throws in warn mode, without a limit, or when spend is below the limit', () => {
      budget.setGlobal({ monthlyLimit: 0.05, enforcement: 'warn' })
      expect(() => budget.assertCanCall(projectDb, 'project-1')).not.toThrow()

      budget.setGlobal({ monthlyLimit: 0.04, enforcement: 'block' })
      expect(() => budget.assertCanCall(projectDb, 'project-1')).toThrowError(AppError)

      budget.setGlobal({ monthlyLimit: 0.06, enforcement: 'block' })
      expect(() => budget.assertCanCall(projectDb, 'project-1')).not.toThrow()

      budget.setGlobal({ monthlyLimit: null, enforcement: 'block' })
      expect(() => budget.assertCanCall(projectDb, 'project-1')).not.toThrow()
    })

    it('applies a project override when deciding whether to block', () => {
      budget.setGlobal({ monthlyLimit: 0.05, enforcement: 'block' })
      budget.setProjectOverride(projectDb, 1)
      expect(() => budget.assertCanCall(projectDb, 'project-1')).not.toThrow()

      budget.setProjectOverride(projectDb, 0.01)
      expect(() => budget.assertCanCall(projectDb, 'project-1')).toThrowError(
        /已用 ¥0\.05 \/ 预算 ¥0\.01/
      )
    })

    it('does not count unpriced calls toward spend in block mode', () => {
      clock = '2027-01-01T00:00:00.000Z'
      insertUsage([
        {
          feature: 'generation',
          inputTokens: 5000,
          outputTokens: 5000,
          costEstimate: null,
          createdAt: '2027-01-02T00:00:00.000Z'
        }
      ])
      budget.setGlobal({ monthlyLimit: 0.01, enforcement: 'block' })
      expect(budget.getOverview(projectDb, 'project-1')).toMatchObject({
        projectSpent: 0,
        unpricedCalls: 1,
        overBudget: false
      })
      expect(() => budget.assertCanCall(projectDb, 'project-1')).not.toThrow()
    })
  })
})
