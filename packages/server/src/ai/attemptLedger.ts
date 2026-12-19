import {
  AppError, newId, type BudgetActivity, type BudgetAttempt, type UsageFeature
} from '@novel-studio/core'
import type { SqliteDatabase } from '../db/sqlite'
import { calculateModelCost, PricingService } from './pricing'
import type { AiGenerationUsage } from './types'
import { UsageRepository } from './usage'

interface Attempt {
  projectId: string | null
  providerId: string | null
  model: string
  feature: UsageFeature
  kind: string
  inputEstimate: number
  maxTokens: number
}

type Outcome = 'success' | 'invalid' | 'timeout' | 'cancelled' | 'failed' | 'rejected'

/** A reservation and its settlement belong to the same UTC month, even across midnight. */
export class AttemptLedger {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly now: () => string,
    private readonly getLimit: () => number | null
  ) {}

  private totals(month: string) {
    const { spent, unpriced } = this.db.prepare<[string], { spent: number; unpriced: number }>(
      `SELECT COALESCE(SUM(cost_estimate), 0) AS spent,
        COUNT(CASE WHEN cost_estimate IS NULL AND input_tokens + output_tokens > 0 THEN 1 END) AS unpriced
       FROM usage_ledger WHERE created_at GLOB ?`
    ).get(month + '-*')!
    const { held } = this.db.prepare<[string], { held: number }>(
      'SELECT COALESCE(SUM(held), 0) AS held FROM ai_attempts WHERE created_at GLOB ?'
    ).get(month + '-*')!
    return { spent, unpriced, held, limit: this.getLimit() }
  }

  /** The cap and totals always cover all books. Only the detail list can be filtered. */
  activity(projectId?: string): BudgetActivity {
    const month = this.now().slice(0, 7)
    const attempts = this.db.prepare<[string, string | null, string | null], BudgetAttempt>(
      `SELECT a.id, a.created_at AS createdAt, a.feature, a.provider_id AS providerId,
        p.name AS projectName, a.quote, u.cached_tokens AS cachedTokens,
        a.model, a.kind, a.outcome, u.input_tokens AS inputTokens, u.output_tokens AS outputTokens,
        u.cost_estimate AS cost, a.held
       FROM ai_attempts a LEFT JOIN usage_ledger u ON a.usage_id = u.id
       LEFT JOIN projects p ON a.project_id = p.id
       WHERE a.created_at GLOB ? AND (? IS NULL OR a.project_id = ?)
       ORDER BY a.created_at DESC, a.rowid DESC LIMIT 50`
    ).all(month + '-*', projectId ?? null, projectId ?? null)
    return { month, ...this.totals(month), attempts }
  }

  start(attempt: Attempt) {
    const { projectId, feature, providerId, model, kind, inputEstimate, maxTokens } = attempt
    const id = newId()
    // Serialize the check and reservation, including calls from other DB connections.
    const { price, timestamp, capped } = this.db.transaction(() => {
      const timestamp = this.now()
      const price = new PricingService(this.db).find(model)
      const quote = price && calculateModelCost(price, inputEstimate, maxTokens,
        (price.cachedInputPerMillion ?? 0) > price.inputPerMillion ? inputEstimate : 0)
      const { spent, held, limit } = this.totals(timestamp.slice(0, 7))
      if (limit !== null) {
        if (quote === null) {
          throw new AppError('BUDGET_EXCEEDED', '已启用全书库上限，此模型未定价，无法估价。请先设置单价。')
        }
        if (limit === 0 || Math.round((spent + held) * 1e6) / 1e6 >= limit ||
          Math.round((spent + held + quote) * 1e6) / 1e6 > limit) {
          throw new AppError('BUDGET_EXCEEDED',
            `全书库本月上限 ¥${limit}，已估算 ¥${spent.toFixed(4)}，预留 ¥${held.toFixed(4)}，本次拟预留 ¥${quote.toFixed(4)}，已阻止发送。`)
        }
      }
      this.db.prepare(`INSERT INTO ai_attempts
        (id, project_id, feature, provider_id, model, kind, outcome, quote, held, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`)
        .run(id, projectId, feature, providerId, model, kind, quote, quote, timestamp)
      return { price, timestamp, capped: limit !== null }
    }).immediate()

    const settle = this.db.transaction((outcome: Outcome, usage?: AiGenerationUsage) => {
      // No response or incomplete usage is not evidence that the request was free.
      const row = usage && !usage.missing
        ? new UsageRepository(this.db, () => timestamp).record({
            projectId, providerId, feature, model, ...usage,
            costEstimate: price && calculateModelCost(price, usage.inputTokens, usage.outputTokens, usage.cachedTokens)
          })
        : null
      this.db.prepare(`UPDATE ai_attempts SET outcome = ?, usage_id = ?,
        held = CASE WHEN ? THEN NULL ELSE held END WHERE id = ?`)
        .run(outcome, row?.id ?? null, Number(row !== null || outcome === 'rejected'), id)
    })
    return { settle, capped }
  }
}
