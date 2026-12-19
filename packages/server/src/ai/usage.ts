import {
  USAGE_FEATURES,
  newId,
  nowIso,
  type UsageFeature,
  type UsageFeatureSummary,
  type UsageSummary
} from '@novel-studio/core'
import type { SqliteDatabase } from '../db/sqlite'
import { PricingService } from './pricing'

/** One AI call's token/cost record, written to `library.db.usage_ledger`. */
export interface UsageEntry {
  projectId?: string | null
  feature: UsageFeature
  providerId?: string | null
  model?: string | null
  inputTokens: number
  outputTokens: number
  cachedTokens?: number
  costEstimate?: number | null
}

export interface UsageRow {
  id: string
  projectId: string | null
  feature: UsageFeature
  providerId: string | null
  model: string | null
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  costEstimate: number | null
  createdAt: string
}

interface UsageDbRow {
  id: string
  project_id: string | null
  feature: UsageFeature
  provider_id: string | null
  model: string | null
  input_tokens: number
  output_tokens: number
  cached_tokens: number
  cost_estimate: number | null
  created_at: string
}

function toUsageRow(row: UsageDbRow): UsageRow {
  return {
    id: row.id,
    projectId: row.project_id,
    feature: row.feature,
    providerId: row.provider_id,
    model: row.model,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cachedTokens: row.cached_tokens,
    costEstimate: row.cost_estimate,
    createdAt: row.created_at
  }
}

/** Records and lists AI usage from the library database. */
export class UsageRepository {
  private readonly library: SqliteDatabase
  private readonly now: () => string

  constructor(library: SqliteDatabase, now: () => string = nowIso) {
    this.library = library
    this.now = now
  }

  record(entry: UsageEntry): UsageRow {
    const row: UsageRow = {
      id: newId(),
      projectId: entry.projectId ?? null,
      feature: entry.feature,
      providerId: entry.providerId ?? null,
      model: entry.model ?? null,
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
      cachedTokens: entry.cachedTokens ?? 0,
      costEstimate:
        entry.costEstimate === undefined
          ? new PricingService(this.library).calculateCost(
              entry.model,
              entry.inputTokens,
              entry.outputTokens,
              entry.cachedTokens ?? 0
            )
          : entry.costEstimate,
      createdAt: this.now()
    }

    this.library
      .prepare<
        [
          string,
          string | null,
          UsageFeature,
          string | null,
          string | null,
          number,
          number,
          number,
          number | null,
          string
        ]
      >(
        `INSERT INTO usage_ledger (
           id, project_id, feature, provider_id, model,
           input_tokens, output_tokens, cached_tokens, cost_estimate, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        row.id,
        row.projectId,
        row.feature,
        row.providerId,
        row.model,
        row.inputTokens,
        row.outputTokens,
        row.cachedTokens,
        row.costEstimate,
        row.createdAt
      )

    return row
  }

  /** All usage rows, or only those for `projectId`, newest first. */
  list(projectId?: string): UsageRow[] {
    const rows =
      projectId === undefined
        ? this.library
            .prepare<[], UsageDbRow>(
              'SELECT * FROM usage_ledger ORDER BY created_at DESC, rowid DESC'
            )
            .all()
        : this.library
            .prepare<[string], UsageDbRow>(
              'SELECT * FROM usage_ledger WHERE project_id = ? ORDER BY created_at DESC, rowid DESC'
            )
            .all(projectId)
    return rows.map(toUsageRow)
  }

  /**
   * Token and cost totals for one project. `byFeature` lists only features
   * that have ledger rows, in `USAGE_FEATURES` enum order, so the review panel
   * renders a stable, compact summary. Cached tokens are reported separately
   * and stay out of the per-run totals (review_runs has no cached column).
   * Unpriced rows contribute tokens but no cost.
   */
  summary(projectId: string): UsageSummary {
    const rows = this.library
      .prepare<
        [string],
        {
          feature: UsageFeature
          input_tokens: number
          output_tokens: number
          cached_tokens: number
          unpriced_calls: number
          cost_estimate: number
        }
      >(
        `SELECT feature,
                COALESCE(SUM(input_tokens), 0) AS input_tokens,
                COALESCE(SUM(output_tokens), 0) AS output_tokens,
                COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
                COUNT(CASE WHEN cost_estimate IS NULL AND input_tokens + output_tokens > 0 THEN 1 END) AS unpriced_calls,
                COALESCE(SUM(cost_estimate), 0) AS cost_estimate
         FROM usage_ledger
         WHERE project_id = ?
         GROUP BY feature`
      )
      .all(projectId)

    let inputTokens = 0
    let outputTokens = 0
    let cachedTokens = 0
    let costEstimate = 0
    const features = new Map<UsageFeature, UsageFeatureSummary>()
    for (const row of rows) {
      inputTokens += row.input_tokens
      outputTokens += row.output_tokens
      cachedTokens += row.cached_tokens
      costEstimate += row.cost_estimate
      features.set(row.feature, {
        feature: row.feature,
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
        ...(row.unpriced_calls ? { unpricedCalls: row.unpriced_calls } : {}),
        costEstimate: roundCost(row.cost_estimate)
      })
    }

    return {
      inputTokens,
      outputTokens,
      cachedTokens,
      costEstimate: roundCost(costEstimate),
      byFeature: USAGE_FEATURES.flatMap((feature) => {
        const summary = features.get(feature)
        return summary === undefined ? [] : [summary]
      })
    }
  }
}

function roundCost(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000
}
