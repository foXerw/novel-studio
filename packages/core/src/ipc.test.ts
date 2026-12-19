import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { IpcChannels } from './ipc'
import { IpcResultSchema } from './schemas'

const CHANNEL_PREFIX =
  /^(app|projects|backups|ai|cost|budget|style|blueprint|chapters|facts|consistency|impacts|candidates|reviews|exports|jobs|storyDoctor):/

/** The full channel contract; extend this list only with new IPC tasks. */
const EXPECTED_CHANNELS = [
  'app:getInfo',
  'app:pickPath',
  'projects:list',
  'projects:create',
  'projects:open',
  'projects:close',
  'projects:delete',
  'projects:rename',
  'projects:importFolder',
  'projects:previewManuscript',
  'projects:importManuscript',
  'projects:exportArchive',
  'projects:importArchive',
  'backups:list',
  'backups:create',
  'backups:restore',
  'backups:delete',
  'backups:setRetention',
  'backups:setPinned',
  'backups:getAutoBackup',
  'backups:setAutoBackup',
  'backups:listRestoreAudit',
  'ai:getSettings',
  'ai:saveSettings',
  'ai:clearKey',
  'ai:testConnection',
  'ai:deleteProvider',
  'ai:setDefaultProvider',
  'ai:setProviderEnabled',
  'ai:getFeatureModels',
  'ai:setFeatureModel',
  'ai:getRetryPolicy',
  'ai:setRetryPolicy',
  'ai:getL1ContextBudget',
  'ai:setL1ContextBudget',
  'ai:getProjectFeatureModels',
  'ai:setProjectFeatureModel',
  'ai:getProjectProvider',
  'ai:setProjectProvider',
  'cost:getPricing',
  'cost:savePrice',
  'cost:deletePrice',
  'budget:getGlobal',
  'budget:setGlobal',
  'budget:activity',
  'budget:getOverview',
  'budget:saveProject',
  'style:get',
  'style:save',
  'blueprint:intake',
  'blueprint:generate',
  'blueprint:resume',
  'blueprint:get',
  'blueprint:approveAnchor',
  'blueprint:updateAnchor',
  'blueprint:addEntity',
  'blueprint:updateEntity',
  'blueprint:updateBibleEntry',
  'blueprint:updatePlanItem',
  'blueprint:addPlanItem',
  'blueprint:deletePlanItem',
  'blueprint:movePlanItem',
  'blueprint:reparentPlanItem',
  'blueprint:approve',
  'chapters:list',
  'chapters:append',
  'chapters:get',
  'chapters:previewContext',
  'chapters:generate',
  'chapters:updateSummary',
  'chapters:updateDraft',
  'chapters:commit',
  'chapters:analysis',
  'chapters:analyze',
  'chapters:review',
  'chapters:runReview',
  'chapters:startRevision',
  'chapters:previewImpact',
  'chapters:facts',
  'chapters:revisions',
  'chapters:rollback',
  'facts:correct',
  'consistency:overview',
  'impacts:generateRepair',
  'impacts:resolve',
  'reviews:dismiss',
  'reviews:exception',
  'reviews:revokeException',
  'reviews:inbox',
  'reviews:runVolume',
  'reviews:runBook',
  'reviews:inboxDismiss',
  'reviews:inboxDismissMany',
  'candidates:accept',
  'candidates:reject',
  'exports:snapshot',
  'exports:getPdfLayout',
  'exports:setPdfLayout',
  'jobs:get',
  'jobs:cancel',
  'storyDoctor:propose',
  'storyDoctor:runs',
  'storyDoctor:get',
  'storyDoctor:apply',
  'storyDoctor:reject',
  'storyDoctor:undo',
  'storyDoctor:batch'
] as const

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

  it('exposes exactly the 107-channel contract', () => {
    expect(values).toHaveLength(107)
    expect(EXPECTED_CHANNELS).toHaveLength(107)
    expect([...values].sort()).toEqual([...EXPECTED_CHANNELS].sort())
  })
})

describe('IpcResultSchema', () => {
  it('accepts an ok result with the expected data', () => {
    const schema = IpcResultSchema(z.string())
    expect(schema.safeParse({ ok: true, data: 'hello' }).success).toBe(true)
  })

  it('rejects an ok result whose data has the wrong shape', () => {
    const schema = IpcResultSchema(z.number())
    expect(schema.safeParse({ ok: true, data: 'hello' }).success).toBe(false)
  })

  it('accepts an error result with code and message', () => {
    const schema = IpcResultSchema(z.unknown())
    const parsed = schema.safeParse({
      ok: false,
      error: { code: 'NO_ACTIVE_PROJECT', message: '请先打开一个项目' }
    })
    expect(parsed.success).toBe(true)
  })

  it('rejects an error result without a message', () => {
    const schema = IpcResultSchema(z.unknown())
    expect(schema.safeParse({ ok: false, error: { code: 'INTERNAL' } }).success).toBe(false)
  })
})
