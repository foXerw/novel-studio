import { describe, expect, it } from 'vitest'
import { newId } from './ids'
import { nowIso } from './time'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

describe('newId', () => {
  it('returns a UUID v4', () => {
    expect(newId()).toMatch(UUID_V4)
  })

  it('returns 1,000 unique ids', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => newId()))
    expect(ids.size).toBe(1000)
  })
})

describe('nowIso', () => {
  it('returns a finite ISO timestamp ending in Z', () => {
    const iso = nowIso()
    expect(Number.isFinite(Date.parse(iso))).toBe(true)
    expect(iso.endsWith('Z')).toBe(true)
  })
})
