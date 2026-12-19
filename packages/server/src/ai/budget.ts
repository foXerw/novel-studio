import {
  USAGE_FEATURES,
  AppError,
  nowIso,
  type BudgetActivity,
  type BudgetEnforcement,
  type BudgetFeatureCost,
  type BudgetOverviewView,
  type GlobalBudgetInput,
  type GlobalBudgetView,
  type UsageFeature
} from '@novel-studio/core'
import { AttemptLedger } from './attemptLedger'
import type { SqliteDatabase } from '../db/sqlite'

/** `library.db.app_settings` keys for the global monthly budget. */
const LIBRARY_LIMIT_KEY = 'budget.libraryMonthlyLimit'
export const BUDGET_MONTHLY_LIMIT_KEY = 'budget.monthlyLimit'
export const BUDGET_MONTHLY_TOKEN_LIMIT_KEY = 'budget.monthlyTokenLimit'
export const BUDGET_ENFORCEMENT_KEY = 'budget.enforcement'
/** Upper bound for any budget amount in CNY or token limit. */
export const MAX_BUDGET_AMOUNT = 1_000_000_000
export const BUDGET_INVALID_MESSAGE = '预算金额必须是 0 到 1000000000 之间的数字'
export const TOKEN_LIMIT_INVALID_MESSAGE = 'Token 上限必须是 0 到 1000000000 之间的整数'
export const BUDGET_ENFORCEMENT_INVALID_MESSAGE = '超预算处理方式无效'

function roundCost(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000
}

/** Formats a CNY amount as `¥12.50` (negative amounts as `-¥12.50`). */
export function formatYuan(amount: number): string {
  if (!Number.isFinite(amount)) {
    return '¥0.00'
  }
  const sign = amount < 0 ? '-' : ''
  return `${sign}¥${Math.abs(amount).toFixed(2)}`
}

export function buildBudgetExceededMessage(spent: number, limit: number): string {
  return `本月 AI 预算已用尽（已用 ${formatYuan(spent)} / 预算 ${formatYuan(limit)}），本次调用已阻止`
}

export function buildTokenLimitExceededMessage(used: number, limit: number): string {
  return `本月 AI Token 已用尽（已用 ${used} / 上限 ${limit} tokens），本次调用已阻止`
}

function isValidBudgetAmount(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= MAX_BUDGET_AMOUNT
  )
}

function isValidTokenLimit(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_BUDGET_AMOUNT
  )
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isEnforcement(value: unknown): value is BudgetEnforcement {
  return value === 'warn' || value === 'block'
}

interface FeatureAggregateRow {
  feature: UsageFeature
  input_tokens: number
  output_tokens: number
  cached_tokens: number
  cost_estimate: number
  unpriced_calls: number
  raw_cost_estimate: number
}

/**
 * Monthly AI budget rules. Global settings live in `library.db.app_settings`;
 * a project override lives in `project.db.project.ai_settings_json` under
 * `budget.monthlyLimit` (absent means inherit the global limit). Spend is
 * month-to-date in UTC (`YYYY-MM`) and only priced ledger rows contribute.
 */
export class BudgetService {
  readonly attempts: AttemptLedger
  private readonly library: SqliteDatabase
  private readonly now: () => string

  constructor(library: SqliteDatabase, now: () => string = nowIso) {
    this.attempts = new AttemptLedger(library, now, () => this.getGlobal().libraryMonthlyLimit ?? null)
    this.library = library
    this.now = now
  }

  activity(projectId?: string): BudgetActivity {
    return this.attempts.activity(projectId)
  }

  getGlobal(): GlobalBudgetView {
    const cap = this.readSetting(LIBRARY_LIMIT_KEY)
    const limit = this.readSetting(BUDGET_MONTHLY_LIMIT_KEY)
    const tokenLimit = this.readSetting(BUDGET_MONTHLY_TOKEN_LIMIT_KEY)
    const enforcement = this.readSetting(BUDGET_ENFORCEMENT_KEY)
    return {
      ...(isValidBudgetAmount(cap) ? { libraryMonthlyLimit: cap } : {}),
      monthlyLimit: isValidBudgetAmount(limit) ? limit : null,
      monthlyTokenLimit: isValidTokenLimit(tokenLimit) ? tokenLimit : null,
      enforcement: isEnforcement(enforcement) ? enforcement : 'warn'
    }
  }

  setGlobal(input: GlobalBudgetInput): GlobalBudgetView {
    if (input.libraryMonthlyLimit != null && !isValidBudgetAmount(input.libraryMonthlyLimit)) {
      throw new AppError('INVALID_INPUT', BUDGET_INVALID_MESSAGE)
    }
    if (input.monthlyLimit !== null && !isValidBudgetAmount(input.monthlyLimit)) {
      throw new AppError('INVALID_INPUT', BUDGET_INVALID_MESSAGE)
    }
    if (input.monthlyTokenLimit !== null && !isValidTokenLimit(input.monthlyTokenLimit)) {
      throw new AppError('INVALID_INPUT', TOKEN_LIMIT_INVALID_MESSAGE)
    }
    if (!isEnforcement(input.enforcement)) {
      throw new AppError('INVALID_INPUT', BUDGET_ENFORCEMENT_INVALID_MESSAGE)
    }
    const updatedAt = this.now()
    const write = this.library.transaction(() => {
      if (input.libraryMonthlyLimit !== undefined) {
        this.writeSetting(LIBRARY_LIMIT_KEY, input.libraryMonthlyLimit, updatedAt)
      }
      this.writeSetting(BUDGET_MONTHLY_LIMIT_KEY, input.monthlyLimit, updatedAt)
      this.writeSetting(BUDGET_MONTHLY_TOKEN_LIMIT_KEY, input.monthlyTokenLimit, updatedAt)
      this.writeSetting(BUDGET_ENFORCEMENT_KEY, input.enforcement, updatedAt)
    })
    write()
    return this.getGlobal()
  }

  /** Project override in CNY, or null when the project follows the global limit. */
  getProjectOverride(projectDb: SqliteDatabase): number | null {
    const settings = this.readProjectSettings(projectDb)
    const budget = isPlainObject(settings.budget) ? settings.budget : null
    const limit = budget?.monthlyLimit
    return isValidBudgetAmount(limit) ? limit : null
  }

  /** Project token override, or null when the project follows the global token limit. */
  getProjectTokenOverride(projectDb: SqliteDatabase): number | null {
    const settings = this.readProjectSettings(projectDb)
    const budget = isPlainObject(settings.budget) ? settings.budget : null
    const limit = budget?.monthlyTokenLimit
    return isValidTokenLimit(limit) ? limit : null
  }

  /** Sets (or clears, with null) the project overrides, preserving other project settings. */
  setProjectOverride(
    projectDb: SqliteDatabase,
    monthlyLimit: number | null,
    monthlyTokenLimit: number | null
  ): void {
    if (monthlyLimit !== null && !isValidBudgetAmount(monthlyLimit)) {
      throw new AppError('INVALID_INPUT', BUDGET_INVALID_MESSAGE)
    }
    if (monthlyTokenLimit !== null && !isValidTokenLimit(monthlyTokenLimit)) {
      throw new AppError('INVALID_INPUT', TOKEN_LIMIT_INVALID_MESSAGE)
    }
    const settings = this.readProjectSettings(projectDb)
    const currentBudget = isPlainObject(settings.budget) ? { ...settings.budget } : {}
    if (monthlyLimit === null) {
      delete currentBudget.monthlyLimit
    } else {
      currentBudget.monthlyLimit = monthlyLimit
    }
    if (monthlyTokenLimit === null) {
      delete currentBudget.monthlyTokenLimit
    } else {
      currentBudget.monthlyTokenLimit = monthlyTokenLimit
    }
    if (Object.keys(currentBudget).length > 0) {
      settings.budget = currentBudget
    } else {
      delete settings.budget
    }
    projectDb
      .prepare('UPDATE project SET ai_settings_json = ?, updated_at = ?')
      .run(JSON.stringify(settings), this.now())
  }

  getOverview(projectDb: SqliteDatabase, projectId: string): BudgetOverviewView {
    const month = this.now().slice(0, 7)
    const global = this.getGlobal()
    const override = this.getProjectOverride(projectDb)
    const tokenOverride = this.getProjectTokenOverride(projectDb)

    const rows = this.library
      .prepare<[string, string], FeatureAggregateRow>(
        `SELECT feature,
                COALESCE(SUM(input_tokens), 0) AS input_tokens,
                COALESCE(SUM(output_tokens), 0) AS output_tokens,
                COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
                COALESCE(SUM(cost_estimate), 0) AS cost_estimate,
                SUM(CASE
                      WHEN cost_estimate IS NULL
                       AND (input_tokens > 0 OR output_tokens > 0)
                      THEN 1 ELSE 0
                    END) AS unpriced_calls,
                COALESCE(SUM(cost_estimate), 0) AS raw_cost_estimate
         FROM usage_ledger
         WHERE project_id = ? AND substr(created_at, 1, 7) = ?
         GROUP BY feature`
      )
      .all(projectId, month)

    const globalRow = this.library
      .prepare<[string], { spent: number }>(
        `SELECT COALESCE(SUM(cost_estimate), 0) AS spent
         FROM usage_ledger
         WHERE substr(created_at, 1, 7) = ?`
      )
      .get(month)

    let projectSpent = 0
    let tokensUsed = 0
    let unpricedCalls = 0
    const byFeatureMap = new Map<UsageFeature, BudgetFeatureCost>()
    for (const row of rows) {
      projectSpent += row.raw_cost_estimate
      // Cached tokens are a subset of input tokens, so only input + output are summed.
      tokensUsed += row.input_tokens + row.output_tokens
      unpricedCalls += row.unpriced_calls
      byFeatureMap.set(row.feature, {
        feature: row.feature,
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
        cachedTokens: row.cached_tokens,
        ...(row.unpriced_calls ? { unpricedCalls: row.unpriced_calls } : {}),
        costEstimate: roundCost(row.cost_estimate)
      })
    }

    const effectiveLimit = override ?? global.monthlyLimit
    const effectiveTokenLimit = tokenOverride ?? global.monthlyTokenLimit
    return {
      currency: 'CNY',
      month,
      projectSpent: roundCost(projectSpent),
      globalSpent: roundCost(globalRow?.spent ?? 0),
      projectLimitOverride: override,
      globalMonthlyLimit: global.monthlyLimit,
      effectiveLimit,
      tokensUsed,
      projectTokenLimitOverride: tokenOverride,
      globalMonthlyTokenLimit: global.monthlyTokenLimit,
      effectiveTokenLimit,
      enforcement: global.enforcement,
      overBudget: effectiveLimit !== null && roundCost(projectSpent) >= effectiveLimit,
      overTokenLimit: effectiveTokenLimit !== null && tokensUsed >= effectiveTokenLimit,
      unpricedCalls,
      byFeature: USAGE_FEATURES.flatMap((feature) => {
        const row = byFeatureMap.get(feature)
        return row === undefined ? [] : [row]
      })
    }
  }

  /**
   * Throws `BUDGET_EXCEEDED` when the project is at or over its effective
   * monthly limit and the global enforcement mode is `block`.
   */
  assertCanCall(projectDb: SqliteDatabase, projectId: string): void {
    const overview = this.getOverview(projectDb, projectId)
    if (overview.enforcement !== 'block') {
      return
    }
    if (overview.overBudget && overview.effectiveLimit !== null) {
      throw new AppError(
        'BUDGET_EXCEEDED',
        buildBudgetExceededMessage(overview.projectSpent, overview.effectiveLimit)
      )
    }
    if (overview.overTokenLimit && overview.effectiveTokenLimit !== null) {
      throw new AppError(
        'BUDGET_EXCEEDED',
        buildTokenLimitExceededMessage(overview.tokensUsed, overview.effectiveTokenLimit)
      )
    }
  }

  private readSetting(key: string): unknown {
    const row = this.library
      .prepare<[string], { value_json: string }>(
        'SELECT value_json FROM app_settings WHERE key = ?'
      )
      .get(key)
    if (row === undefined) {
      return undefined
    }
    try {
      return JSON.parse(row.value_json) as unknown
    } catch {
      return undefined
    }
  }

  private writeSetting(key: string, value: unknown, updatedAt: string): void {
    this.library
      .prepare<[string, string, string]>(
        `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value), updatedAt)
  }

  private readProjectSettings(projectDb: SqliteDatabase): Record<string, unknown> {
    const row = projectDb
      .prepare<[], { ai_settings_json: string | null }>(
        'SELECT ai_settings_json FROM project LIMIT 1'
      )
      .get()
    if (!row?.ai_settings_json) {
      return {}
    }
    try {
      const parsed: unknown = JSON.parse(row.ai_settings_json)
      return isPlainObject(parsed) ? { ...parsed } : {}
    } catch {
      return {}
    }
  }
}
