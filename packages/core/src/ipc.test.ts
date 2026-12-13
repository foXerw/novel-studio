import { describe, expect, it } from 'vitest'
import { IpcChannels } from './ipc'

const CHANNEL_PREFIX = /^(app|projects|ai|blueprint|jobs):/

describe('IpcChannels', () => {
  const values = Object.values(IpcChannels)

  it('has at least one channel', () => {
    expect(values.length).toBeGreaterThan(0)
  })

  it('uses unique channel names', () => {
    expect(new Set(values).size).toBe(values.length)
  })

  it('uses a known namespace prefix', () => {
    for (const channel of values) {
      expect(channel).toMatch(CHANNEL_PREFIX)
    }
  })
})
