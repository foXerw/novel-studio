import { describe, expect, it } from 'vitest'
import { formatCurrency, formatDateTime, formatFileSize } from './format'

describe('formatDateTime', () => {
  it('formats a valid ISO timestamp in local time as YYYY-MM-DD HH:mm', () => {
    const local = new Date(2026, 0, 2, 9, 5, 30)
    expect(formatDateTime(local.toISOString())).toBe('2026-01-02 09:05')
  })

  it('returns a fallback for empty or invalid timestamps', () => {
    expect(formatDateTime('')).toBe('未知时间')
    expect(formatDateTime('   ')).toBe('未知时间')
    expect(formatDateTime('not a date')).toBe('未知时间')
  })
})

describe('formatFileSize', () => {
  it('formats bytes, kilobytes, and megabytes with stable precision', () => {
    expect(formatFileSize(0)).toBe('0 B')
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(1023)).toBe('1023 B')
    expect(formatFileSize(1024)).toBe('1.0 KB')
    expect(formatFileSize(1536)).toBe('1.5 KB')
    expect(formatFileSize(1024 * 1024)).toBe('1.0 MB')
    expect(formatFileSize(15 * 1024 * 1024 + 512 * 1024)).toBe('15.5 MB')
  })

  it('falls back to 0 B for negative or non-finite values', () => {
    expect(formatFileSize(-1)).toBe('0 B')
    expect(formatFileSize(Number.NaN)).toBe('0 B')
    expect(formatFileSize(Number.POSITIVE_INFINITY)).toBe('0 B')
  })
})

describe('formatCurrency', () => {
  it('formats CNY amounts with two decimals and no thousands separators', () => {
    expect(formatCurrency(0)).toBe('¥0.00')
    expect(formatCurrency(0.1234)).toBe('¥0.12')
    expect(formatCurrency(5.8)).toBe('¥5.80')
    expect(formatCurrency(1234.5)).toBe('¥1234.50')
    expect(formatCurrency(-3)).toBe('-¥3.00')
  })

  it('falls back to ¥0.00 for non-finite values', () => {
    expect(formatCurrency(Number.NaN)).toBe('¥0.00')
    expect(formatCurrency(Number.POSITIVE_INFINITY)).toBe('¥0.00')
    expect(formatCurrency(Number.NEGATIVE_INFINITY)).toBe('¥0.00')
  })
})
