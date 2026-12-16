import { describe, expect, it } from 'vitest'
import { formatDateTime, formatFileSize } from './format'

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
