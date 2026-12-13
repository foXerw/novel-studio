import { describe, expect, it } from 'vitest'
import { countCharacters } from './text'

describe('countCharacters', () => {
  it('counts Chinese punctuation and characters but ignores whitespace', () => {
    expect(countCharacters('雨夜，钟声停了。')).toBe(8)
  })

  it('counts Latin letters and CJK characters but ignores trailing whitespace', () => {
    expect(countCharacters('hello 世界\n')).toBe(7)
  })

  it('returns zero for empty or whitespace-only text', () => {
    expect(countCharacters('')).toBe(0)
    expect(countCharacters(' \n\t')).toBe(0)
  })
})
