import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppError } from '@novel-studio/core'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import {
  MAX_MODEL_PRICE,
  MODEL_NAME_INVALID_MESSAGE,
  MODEL_PRICE_INVALID_MESSAGE,
  PricingService,
  calculateModelCost
} from './pricing'

const deepseek = {
  model: 'deepseek-chat',
  inputPerMillion: 2,
  outputPerMillion: 8,
  cachedInputPerMillion: 1
}

describe('calculateModelCost', () => {
  it('prices input, output, and cached tokens per million', () => {
    // 0.8M billable input * 2 + 0.2M cached * 1 + 0.5M output * 8 = 5.8
    expect(calculateModelCost(deepseek, 1_000_000, 500_000, 200_000)).toBe(5.8)
  })

  it('charges cached tokens at the input price when no cached price is set', () => {
    const noCachedPrice = { ...deepseek, cachedInputPerMillion: null }
    expect(calculateModelCost(noCachedPrice, 1_000_000, 0, 200_000)).toBe(2)
  })

  it('clamps cached tokens to the input token count', () => {
    // 100 cached tokens priced at 1/M, nothing billable at 2/M.
    expect(calculateModelCost(deepseek, 100, 0, 500)).toBeCloseTo(0.0001, 10)
  })

  it('treats negative and non-finite token counts as zero', () => {
    expect(calculateModelCost(deepseek, -5, -10, -1)).toBe(0)
    expect(calculateModelCost(deepseek, Number.NaN, Number.POSITIVE_INFINITY, 10)).toBe(0)
  })

  it('supports free models and rounds to six decimals', () => {
    expect(
      calculateModelCost(
        { model: 'local', inputPerMillion: 0, outputPerMillion: 0, cachedInputPerMillion: null },
        1_000_000,
        1_000_000,
        500_000
      )
    ).toBe(0)
    expect(
      calculateModelCost(
        { model: 'm', inputPerMillion: 2.5, outputPerMillion: 8, cachedInputPerMillion: null },
        1,
        1
      )
    ).toBe(0.000011)
    expect(
      calculateModelCost(
        { model: 'm', inputPerMillion: 2.5, outputPerMillion: 0, cachedInputPerMillion: null },
        1,
        0
      )
    ).toBe(0.000003)
  })
})

describe('PricingService', () => {
  let dir: string
  let library: SqliteDatabase

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'novel-studio-pricing-'))
    library = openSqlite(join(dir, 'library.db'))
    applyLibraryMigrations(library)
  })

  afterEach(() => {
    library.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('returns an empty list when nothing or only malformed data is stored', () => {
    const pricing = new PricingService(library)
    expect(pricing.list()).toEqual([])

    pricing.save(deepseek)

    // Malformed JSON and non-array payloads read as an empty list.
    library
      .prepare('UPDATE app_settings SET value_json = ? WHERE key = ?')
      .run('{not json', 'pricing.models')
    expect(pricing.list()).toEqual([])
    library
      .prepare('UPDATE app_settings SET value_json = ? WHERE key = ?')
      .run(JSON.stringify({ model: 'x' }), 'pricing.models')
    expect(pricing.list()).toEqual([])

    // Entries that fail validation are ignored while valid siblings survive.
    library
      .prepare('UPDATE app_settings SET value_json = ? WHERE key = ?')
      .run(
        JSON.stringify([
          deepseek,
          { ...deepseek, model: '' },
          { ...deepseek, model: 'bad-price', inputPerMillion: -1 },
          { ...deepseek, model: 'zero', inputPerMillion: 0, outputPerMillion: 0, cachedInputPerMillion: null }
        ]),
        'pricing.models'
      )
    expect(pricing.list()).toEqual([
      deepseek,
      { ...deepseek, model: 'zero', inputPerMillion: 0, outputPerMillion: 0, cachedInputPerMillion: null }
    ])
  })

  it('saves trimmed prices, fills null cached price, upserts, and sorts by model', () => {
    let clock = '2026-12-01T00:00:00.000Z'
    const pricing = new PricingService(library, () => clock)

    expect(
      pricing.save({
        model: '  qwen-max  ',
        inputPerMillion: 2.4,
        outputPerMillion: 9.6
      })
    ).toEqual([
      { model: 'qwen-max', inputPerMillion: 2.4, outputPerMillion: 9.6, cachedInputPerMillion: null }
    ])

    clock = '2026-12-02T00:00:00.000Z'
    expect(pricing.save(deepseek)).toEqual([deepseek, { ...deepseek, model: 'qwen-max', inputPerMillion: 2.4, outputPerMillion: 9.6, cachedInputPerMillion: null }].sort((a, b) => (a.model < b.model ? -1 : 1)))

    clock = '2026-12-03T00:00:00.000Z'
    expect(
      pricing.save({
        model: 'deepseek-chat',
        inputPerMillion: 1,
        outputPerMillion: 4,
        cachedInputPerMillion: null
      })
    ).toEqual([
      { model: 'deepseek-chat', inputPerMillion: 1, outputPerMillion: 4, cachedInputPerMillion: null },
      expect.objectContaining({ model: 'qwen-max' })
    ])

    const raw = library
      .prepare<[string], { value_json: string; updated_at: string }>(
        'SELECT value_json, updated_at FROM app_settings WHERE key = ?'
      )
      .get('pricing.models')
    expect(raw?.updated_at).toBe('2026-12-03T00:00:00.000Z')
    expect(JSON.parse(raw?.value_json ?? '[]')).toHaveLength(2)

    // A fresh instance sees the persisted prices.
    expect(new PricingService(library).list().map((p) => p.model)).toEqual([
      'deepseek-chat',
      'qwen-max'
    ])
  })

  it('rejects invalid model names and prices without changing stored rows', () => {
    const pricing = new PricingService(library)
    pricing.save(deepseek)

    const invalidNames = ['', '   ', 'x'.repeat(101)]
    for (const model of invalidNames) {
      expect(() =>
        pricing.save({ model, inputPerMillion: 1, outputPerMillion: 1 })
      ).toThrowError(MODEL_NAME_INVALID_MESSAGE)
    }

    const invalidPrices: Array<[number, number, number | null | undefined]> = [
      [-0.01, 1, null],
      [1, MAX_MODEL_PRICE + 0.01, null],
      [1, 1, -1],
      [1, 1, MAX_MODEL_PRICE + 0.01],
      [Number.NaN, 1, null],
      [1, Number.POSITIVE_INFINITY, null]
    ]
    for (const [inputPerMillion, outputPerMillion, cachedInputPerMillion] of invalidPrices) {
      try {
        pricing.save({ model: 'm', inputPerMillion, outputPerMillion, cachedInputPerMillion })
        expect.unreachable('save should have thrown')
      } catch (error) {
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('INVALID_INPUT')
        expect((error as AppError).message).toBe(MODEL_PRICE_INVALID_MESSAGE)
      }
    }
    expect(pricing.list()).toEqual([deepseek])
  })

  it('deletes prices idempotently and validates the model name', () => {
    const pricing = new PricingService(library)
    pricing.save(deepseek)
    pricing.save({ model: 'qwen-max', inputPerMillion: 1, outputPerMillion: 2, cachedInputPerMillion: null })

    expect(pricing.delete('  deepseek-chat  ')).toEqual([
      { model: 'qwen-max', inputPerMillion: 1, outputPerMillion: 2, cachedInputPerMillion: null }
    ])
    expect(pricing.delete('missing')).toEqual([
      { model: 'qwen-max', inputPerMillion: 1, outputPerMillion: 2, cachedInputPerMillion: null }
    ])
    expect(() => pricing.delete('   ')).toThrowError(MODEL_NAME_INVALID_MESSAGE)
    expect(new PricingService(library).list()).toHaveLength(1)
  })

  it('finds exact model prices and computes costs only for priced models', () => {
    const pricing = new PricingService(library)
    pricing.save(deepseek)
    pricing.save({ model: 'free', inputPerMillion: 0, outputPerMillion: 0, cachedInputPerMillion: null })

    expect(pricing.find('deepseek-chat')).toEqual(deepseek)
    expect(pricing.find('  deepseek-chat  ')).toBeNull()
    expect(pricing.find('DeepSeek-Chat')).toBeNull()
    expect(pricing.find(null)).toBeNull()
    expect(pricing.find(undefined)).toBeNull()
    expect(pricing.find('')).toBeNull()

    expect(pricing.calculateCost('deepseek-chat', 1_000_000, 500_000, 200_000)).toBe(5.8)
    expect(pricing.calculateCost('free', 1_000_000, 1_000_000)).toBe(0)
    expect(pricing.calculateCost('unpriced', 1_000_000, 1_000_000)).toBeNull()
    expect(pricing.calculateCost(null, 1_000_000, 1_000_000)).toBeNull()
  })
})
