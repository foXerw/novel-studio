import { describe, expect, it } from 'vitest'
import { APP_NAME, APP_VERSION } from './version'

describe('app identity', () => {
  it('has the product name', () => expect(APP_NAME).toBe('Novel Studio'))
  it('has a semver version', () => expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/))
})
