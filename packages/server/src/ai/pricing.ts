import { AppError, nowIso, type ModelPriceView, type SaveModelPriceInput } from '@novel-studio/core'
import type { SqliteDatabase } from '../db/sqlite'

/** `library.db.app_settings` key holding the model price tiers. */
export const PRICING_SETTING_KEY = 'pricing.models'
/** Upper bound for a single per-million-token price in CNY. */
export const MAX_MODEL_PRICE = 1_000_000
export const MODEL_NAME_INVALID_MESSAGE = '请输入模型名称（1–100 字）'
export const MODEL_PRICE_INVALID_MESSAGE = '模型价格无效，请输入 0 到 1000000 之间的非负数'

const TOKENS_PER_MILLION = 1_000_000

/** Stored price tier; identical in shape to the renderer-facing `ModelPriceView`. */
export type ModelPriceRecord = ModelPriceView

/**
 * Estimated CNY cost of one AI call. Cached tokens are a subset of input
 * tokens: they fall back to the input price when no cached price is set and
 * are clamped so they can never exceed the input count.
 */
export function calculateModelCost(
  price: ModelPriceRecord,
  inputTokens: number,
  outputTokens: number,
  cachedTokens = 0
): number {
  const input = Number.isFinite(inputTokens) ? Math.max(0, inputTokens) : 0
  const output = Number.isFinite(outputTokens) ? Math.max(0, outputTokens) : 0
  const cachedRaw = Number.isFinite(cachedTokens) ? Math.max(0, cachedTokens) : 0
  const cached = Math.min(cachedRaw, input)
  const billableInput = input - cached
  const cachedRate = price.cachedInputPerMillion ?? price.inputPerMillion
  const cost =
    (billableInput * price.inputPerMillion +
      cached * cachedRate +
      output * price.outputPerMillion) /
    TOKENS_PER_MILLION
  return Math.round(cost * TOKENS_PER_MILLION) / TOKENS_PER_MILLION
}

function isValidPriceNumber(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= MAX_MODEL_PRICE
  )
}

function normalizeModelName(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null
  }
  const trimmed = raw.trim()
  if (trimmed.length === 0 || trimmed.length > 100) {
    return null
  }
  return trimmed
}

function parseStoredPrice(value: unknown): ModelPriceRecord | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const record = value as Record<string, unknown>
  const model = normalizeModelName(record.model)
  if (model === null) {
    return null
  }
  const { inputPerMillion, outputPerMillion, cachedInputPerMillion } = record
  if (!isValidPriceNumber(inputPerMillion) || !isValidPriceNumber(outputPerMillion)) {
    return null
  }
  if (
    cachedInputPerMillion !== null &&
    cachedInputPerMillion !== undefined &&
    !isValidPriceNumber(cachedInputPerMillion)
  ) {
    return null
  }
  return {
    model,
    inputPerMillion,
    outputPerMillion,
    cachedInputPerMillion:
      cachedInputPerMillion === null || cachedInputPerMillion === undefined
        ? null
        : cachedInputPerMillion
  }
}

function sortPrices(prices: ModelPriceRecord[]): ModelPriceRecord[] {
  return [...prices].sort((a, b) => (a.model < b.model ? -1 : a.model > b.model ? 1 : 0))
}

/**
 * Model price tiers stored as JSON in `library.db.app_settings`. Prices are
 * CNY per 1,000,000 tokens; models without a tier record tokens with a NULL
 * cost estimate.
 */
export class PricingService {
  private readonly library: SqliteDatabase
  private readonly now: () => string

  constructor(library: SqliteDatabase, now: () => string = nowIso) {
    this.library = library
    this.now = now
  }

  list(): ModelPriceRecord[] {
    const row = this.library
      .prepare<[string], { value_json: string }>(
        'SELECT value_json FROM app_settings WHERE key = ?'
      )
      .get(PRICING_SETTING_KEY)
    if (row === undefined) {
      return []
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(row.value_json)
    } catch {
      return []
    }
    if (!Array.isArray(parsed)) {
      return []
    }
    const prices: ModelPriceRecord[] = []
    for (const entry of parsed) {
      const price = parseStoredPrice(entry)
      if (price !== null) {
        prices.push(price)
      }
    }
    return sortPrices(prices)
  }

  save(input: SaveModelPriceInput): ModelPriceRecord[] {
    const model = normalizeModelName(input.model)
    if (model === null) {
      throw new AppError('INVALID_INPUT', MODEL_NAME_INVALID_MESSAGE)
    }
    const cached = input.cachedInputPerMillion ?? null
    if (
      !isValidPriceNumber(input.inputPerMillion) ||
      !isValidPriceNumber(input.outputPerMillion) ||
      (cached !== null && !isValidPriceNumber(cached))
    ) {
      throw new AppError('INVALID_INPUT', MODEL_PRICE_INVALID_MESSAGE)
    }
    const next: ModelPriceRecord = {
      model,
      inputPerMillion: input.inputPerMillion,
      outputPerMillion: input.outputPerMillion,
      cachedInputPerMillion: cached
    }
    const existing = this.list().filter((price) => price.model !== model)
    const saved = sortPrices([...existing, next])
    this.write(saved)
    return saved
  }

  delete(modelInput: string): ModelPriceRecord[] {
    const model = normalizeModelName(modelInput)
    if (model === null) {
      throw new AppError('INVALID_INPUT', MODEL_NAME_INVALID_MESSAGE)
    }
    const existing = this.list()
    const remaining = existing.filter((price) => price.model !== model)
    if (remaining.length !== existing.length) {
      this.write(remaining)
    }
    return remaining
  }

  find(model: string | null | undefined): ModelPriceRecord | null {
    if (typeof model !== 'string' || model.length === 0) {
      return null
    }
    return this.list().find((price) => price.model === model) ?? null
  }

  /** Estimated CNY cost for a model, or null when the model has no price tier. */
  calculateCost(
    model: string | null | undefined,
    inputTokens: number,
    outputTokens: number,
    cachedTokens = 0
  ): number | null {
    const price = this.find(model)
    return price === null ? null : calculateModelCost(price, inputTokens, outputTokens, cachedTokens)
  }

  private write(prices: ModelPriceRecord[]): void {
    this.library
      .prepare<[string, string, string]>(
        `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(PRICING_SETTING_KEY, JSON.stringify(prices), this.now())
  }
}
