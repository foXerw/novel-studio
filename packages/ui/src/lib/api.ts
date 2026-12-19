import type { IpcChannel, IpcInput, IpcOutput, IpcResult } from '@novel-studio/core'

/** Renderer-side send function, normally `window.novelStudio.invoke`. */
export type UiInvoke = (channel: IpcChannel, payload: unknown) => Promise<IpcResult<unknown>>

/** A failed IPC result surfaced as a typed, catchable error. */
export class UiError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'UiError'
    this.code = code
  }
}

/**
 * Typed client used by UI pages. Grouped by domain so callers never handle the
 * `{ ok, data, error }` envelope or string channel names directly.
 */
export interface UiApi {
  saveBeforeUnload?: (input: IpcInput<'chapters:updateDraft'>) => boolean
  app: {
    getInfo(): Promise<IpcOutput<'app:getInfo'>>
    pickPath(input: IpcInput<'app:pickPath'>): Promise<IpcOutput<'app:pickPath'>>
  }
  projects: {
    list(): Promise<IpcOutput<'projects:list'>>
    create(input: IpcInput<'projects:create'>): Promise<IpcOutput<'projects:create'>>
    open(input: IpcInput<'projects:open'>): Promise<IpcOutput<'projects:open'>>
    close(): Promise<IpcOutput<'projects:close'>>
    delete(input: IpcInput<'projects:delete'>): Promise<IpcOutput<'projects:delete'>>
    rename(input: IpcInput<'projects:rename'>): Promise<IpcOutput<'projects:rename'>>
    importFolder(
      input: IpcInput<'projects:importFolder'>
    ): Promise<IpcOutput<'projects:importFolder'>>
    previewManuscript(
      input: IpcInput<'projects:previewManuscript'>
    ): Promise<IpcOutput<'projects:previewManuscript'>>
    importManuscript(
      input: IpcInput<'projects:importManuscript'>
    ): Promise<IpcOutput<'projects:importManuscript'>>
    exportArchive(
      input: IpcInput<'projects:exportArchive'>
    ): Promise<IpcOutput<'projects:exportArchive'>>
    importArchive(
      input: IpcInput<'projects:importArchive'>
    ): Promise<IpcOutput<'projects:importArchive'>>
  }
  backups: {
    list(): Promise<IpcOutput<'backups:list'>>
    create(): Promise<IpcOutput<'backups:create'>>
    restore(input: IpcInput<'backups:restore'>): Promise<IpcOutput<'backups:restore'>>
    delete(input: IpcInput<'backups:delete'>): Promise<IpcOutput<'backups:delete'>>
    setRetention(
      input: IpcInput<'backups:setRetention'>
    ): Promise<IpcOutput<'backups:setRetention'>>
    setPinned(input: IpcInput<'backups:setPinned'>): Promise<IpcOutput<'backups:setPinned'>>
    getAutoBackup(): Promise<IpcOutput<'backups:getAutoBackup'>>
    setAutoBackup(
      input: IpcInput<'backups:setAutoBackup'>
    ): Promise<IpcOutput<'backups:setAutoBackup'>>
    listRestoreAudit(): Promise<IpcOutput<'backups:listRestoreAudit'>>
  }
  ai: {
    getSettings(): Promise<IpcOutput<'ai:getSettings'>>
    saveSettings(input: IpcInput<'ai:saveSettings'>): Promise<IpcOutput<'ai:saveSettings'>>
    clearKey(input: IpcInput<'ai:clearKey'>): Promise<IpcOutput<'ai:clearKey'>>
    testConnection(
      input: IpcInput<'ai:testConnection'>
    ): Promise<IpcOutput<'ai:testConnection'>>
    deleteProvider(
      input: IpcInput<'ai:deleteProvider'>
    ): Promise<IpcOutput<'ai:deleteProvider'>>
    setDefaultProvider(
      input: IpcInput<'ai:setDefaultProvider'>
    ): Promise<IpcOutput<'ai:setDefaultProvider'>>
    setProviderEnabled(
      input: IpcInput<'ai:setProviderEnabled'>
    ): Promise<IpcOutput<'ai:setProviderEnabled'>>
    getFeatureModels(): Promise<IpcOutput<'ai:getFeatureModels'>>
    setFeatureModel(
      input: IpcInput<'ai:setFeatureModel'>
    ): Promise<IpcOutput<'ai:setFeatureModel'>>
    getProjectFeatureModels(): Promise<IpcOutput<'ai:getProjectFeatureModels'>>
    setProjectFeatureModel(
      input: IpcInput<'ai:setProjectFeatureModel'>
    ): Promise<IpcOutput<'ai:setProjectFeatureModel'>>
    getRetryPolicy(): Promise<IpcOutput<'ai:getRetryPolicy'>>
    setRetryPolicy(
      input: IpcInput<'ai:setRetryPolicy'>
    ): Promise<IpcOutput<'ai:setRetryPolicy'>>
    getL1ContextBudget(): Promise<IpcOutput<'ai:getL1ContextBudget'>>
    setL1ContextBudget(
      input: IpcInput<'ai:setL1ContextBudget'>
    ): Promise<IpcOutput<'ai:setL1ContextBudget'>>
    getProjectProvider(): Promise<IpcOutput<'ai:getProjectProvider'>>
    setProjectProvider(
      input: IpcInput<'ai:setProjectProvider'>
    ): Promise<IpcOutput<'ai:setProjectProvider'>>
  }
  cost: {
    getPricing(): Promise<IpcOutput<'cost:getPricing'>>
    savePrice(input: IpcInput<'cost:savePrice'>): Promise<IpcOutput<'cost:savePrice'>>
    deletePrice(input: IpcInput<'cost:deletePrice'>): Promise<IpcOutput<'cost:deletePrice'>>
  }
  budget: {
    activity(input: IpcInput<'budget:activity'>): Promise<IpcOutput<'budget:activity'>>
    getGlobal(): Promise<IpcOutput<'budget:getGlobal'>>
    setGlobal(input: IpcInput<'budget:setGlobal'>): Promise<IpcOutput<'budget:setGlobal'>>
    getOverview(): Promise<IpcOutput<'budget:getOverview'>>
    saveProject(input: IpcInput<'budget:saveProject'>): Promise<IpcOutput<'budget:saveProject'>>
  }
  style: {
    get(): Promise<IpcOutput<'style:get'>>
    save(input: IpcInput<'style:save'>): Promise<IpcOutput<'style:save'>>
  }
  blueprint: {
    intake(input: IpcInput<'blueprint:intake'>): Promise<IpcOutput<'blueprint:intake'>>
    generate(input: IpcInput<'blueprint:generate'>): Promise<IpcOutput<'blueprint:generate'>>
    resume(): Promise<IpcOutput<'blueprint:resume'>>
    get(): Promise<IpcOutput<'blueprint:get'>>
    approveAnchor(
      input: IpcInput<'blueprint:approveAnchor'>
    ): Promise<IpcOutput<'blueprint:approveAnchor'>>
    updateAnchor(
      input: IpcInput<'blueprint:updateAnchor'>
    ): Promise<IpcOutput<'blueprint:updateAnchor'>>
    addEntity(input: IpcInput<'blueprint:addEntity'>): Promise<IpcOutput<'blueprint:addEntity'>>
    updateEntity(
      input: IpcInput<'blueprint:updateEntity'>
    ): Promise<IpcOutput<'blueprint:updateEntity'>>
    updateBibleEntry(
      input: IpcInput<'blueprint:updateBibleEntry'>
    ): Promise<IpcOutput<'blueprint:updateBibleEntry'>>
    updatePlanItem(
      input: IpcInput<'blueprint:updatePlanItem'>
    ): Promise<IpcOutput<'blueprint:updatePlanItem'>>
    addPlanItem(
      input: IpcInput<'blueprint:addPlanItem'>
    ): Promise<IpcOutput<'blueprint:addPlanItem'>>
    deletePlanItem(
      input: IpcInput<'blueprint:deletePlanItem'>
    ): Promise<IpcOutput<'blueprint:deletePlanItem'>>
    movePlanItem(
      input: IpcInput<'blueprint:movePlanItem'>
    ): Promise<IpcOutput<'blueprint:movePlanItem'>>
    reparentPlanItem(
      input: IpcInput<'blueprint:reparentPlanItem'>
    ): Promise<IpcOutput<'blueprint:reparentPlanItem'>>
    approve(): Promise<IpcOutput<'blueprint:approve'>>
  }
  chapters: {
    list(): Promise<IpcOutput<'chapters:list'>>
    append(input: IpcInput<'chapters:append'>): Promise<IpcOutput<'chapters:append'>>
    get(input: IpcInput<'chapters:get'>): Promise<IpcOutput<'chapters:get'>>
    previewContext(
      input: IpcInput<'chapters:previewContext'>
    ): Promise<IpcOutput<'chapters:previewContext'>>
    generate(input: IpcInput<'chapters:generate'>): Promise<IpcOutput<'chapters:generate'>>
    updateSummary(input: IpcInput<'chapters:updateSummary'>): Promise<IpcOutput<'chapters:updateSummary'>>
    updateDraft(
      input: IpcInput<'chapters:updateDraft'>
    ): Promise<IpcOutput<'chapters:updateDraft'>>
    commit(input: IpcInput<'chapters:commit'>): Promise<IpcOutput<'chapters:commit'>>
    analysis(input: IpcInput<'chapters:analysis'>): Promise<IpcOutput<'chapters:analysis'>>
    analyze(input: IpcInput<'chapters:analyze'>): Promise<IpcOutput<'chapters:analyze'>>
    review(input: IpcInput<'chapters:review'>): Promise<IpcOutput<'chapters:review'>>
    runReview(input: IpcInput<'chapters:runReview'>): Promise<IpcOutput<'chapters:runReview'>>
    startRevision(
      input: IpcInput<'chapters:startRevision'>
    ): Promise<IpcOutput<'chapters:startRevision'>>
    previewImpact(
      input: IpcInput<'chapters:previewImpact'>
    ): Promise<IpcOutput<'chapters:previewImpact'>>
    facts(input: IpcInput<'chapters:facts'>): Promise<IpcOutput<'chapters:facts'>>
    revisions(input: IpcInput<'chapters:revisions'>): Promise<IpcOutput<'chapters:revisions'>>
    rollback(input: IpcInput<'chapters:rollback'>): Promise<IpcOutput<'chapters:rollback'>>
  }
  storyDoctor: {
    propose(input: IpcInput<'storyDoctor:propose'>): Promise<IpcOutput<'storyDoctor:propose'>>
    runs(): Promise<IpcOutput<'storyDoctor:runs'>>
    get(input: IpcInput<'storyDoctor:get'>): Promise<IpcOutput<'storyDoctor:get'>>
    apply(input: IpcInput<'storyDoctor:apply'>): Promise<IpcOutput<'storyDoctor:apply'>>
    reject(input: IpcInput<'storyDoctor:reject'>): Promise<IpcOutput<'storyDoctor:reject'>>
    undo(input: IpcInput<'storyDoctor:undo'>): Promise<IpcOutput<'storyDoctor:undo'>>
    batch(input: IpcInput<'storyDoctor:batch'>): Promise<IpcOutput<'storyDoctor:batch'>>
  }
  facts: {
    correct(input: IpcInput<'facts:correct'>): Promise<IpcOutput<'facts:correct'>>
  }
  consistency: {
    overview(): Promise<IpcOutput<'consistency:overview'>>
  }
  impacts: {
    generateRepair(
      input: IpcInput<'impacts:generateRepair'>
    ): Promise<IpcOutput<'impacts:generateRepair'>>
    resolve(input: IpcInput<'impacts:resolve'>): Promise<IpcOutput<'impacts:resolve'>>
  }
  reviews: {
    dismiss(input: IpcInput<'reviews:dismiss'>): Promise<IpcOutput<'reviews:dismiss'>>
    exception(input: IpcInput<'reviews:exception'>): Promise<IpcOutput<'reviews:exception'>>
    revokeException(
      input: IpcInput<'reviews:revokeException'>
    ): Promise<IpcOutput<'reviews:revokeException'>>
    inbox(): Promise<IpcOutput<'reviews:inbox'>>
    runVolume(input: IpcInput<'reviews:runVolume'>): Promise<IpcOutput<'reviews:runVolume'>>
    runBook(): Promise<IpcOutput<'reviews:runBook'>>
    inboxDismiss(
      input: IpcInput<'reviews:inboxDismiss'>
    ): Promise<IpcOutput<'reviews:inboxDismiss'>>
    inboxDismissMany(
      input: IpcInput<'reviews:inboxDismissMany'>
    ): Promise<IpcOutput<'reviews:inboxDismissMany'>>
  }
  candidates: {
    accept(input: IpcInput<'candidates:accept'>): Promise<IpcOutput<'candidates:accept'>>
    reject(input: IpcInput<'candidates:reject'>): Promise<IpcOutput<'candidates:reject'>>
  }
  exports: {
    snapshot(input: IpcInput<'exports:snapshot'>): Promise<IpcOutput<'exports:snapshot'>>
    getPdfLayout(): Promise<IpcOutput<'exports:getPdfLayout'>>
    setPdfLayout(input: IpcInput<'exports:setPdfLayout'>): Promise<IpcOutput<'exports:setPdfLayout'>>
  }
  jobs: {
    get(input: IpcInput<'jobs:get'>): Promise<IpcOutput<'jobs:get'>>
    cancel(input: IpcInput<'jobs:cancel'>): Promise<IpcOutput<'jobs:cancel'>>
  }
}

/**
 * Builds the UI API on top of a raw invoke function. Successful envelopes are
 * unwrapped; failed ones throw `UiError` carrying the application error code.
 */
export function createUiApi(invoke: UiInvoke, saveBeforeUnload?: UiApi['saveBeforeUnload']): UiApi {
  async function call<K extends IpcChannel>(
    channel: K,
    payload: IpcInput<K>
  ): Promise<IpcOutput<K>> {
    const result = await invoke(channel, payload)
    if (!result.ok) {
      throw new UiError(result.error.code, result.error.message)
    }
    return result.data as IpcOutput<K>
  }

  return {
    saveBeforeUnload,
    app: {
      getInfo: () => call('app:getInfo', undefined),
      pickPath: (input) => call('app:pickPath', input)
    },
    projects: {
      list: () => call('projects:list', undefined),
      create: (input) => call('projects:create', input),
      open: (input) => call('projects:open', input),
      close: () => call('projects:close', undefined),
      delete: (input) => call('projects:delete', input),
      rename: (input) => call('projects:rename', input),
      importFolder: (input) => call('projects:importFolder', input),
      previewManuscript: (input) => call('projects:previewManuscript', input),
      importManuscript: (input) => call('projects:importManuscript', input),
      exportArchive: (input) => call('projects:exportArchive', input),
      importArchive: (input) => call('projects:importArchive', input)
    },
    backups: {
      list: () => call('backups:list', undefined),
      create: () => call('backups:create', undefined),
      restore: (input) => call('backups:restore', input),
      delete: (input) => call('backups:delete', input),
      setRetention: (input) => call('backups:setRetention', input),
      setPinned: (input) => call('backups:setPinned', input),
      getAutoBackup: () => call('backups:getAutoBackup', undefined),
      setAutoBackup: (input) => call('backups:setAutoBackup', input),
      listRestoreAudit: () => call('backups:listRestoreAudit', undefined)
    },
    ai: {
      getSettings: () => call('ai:getSettings', undefined),
      saveSettings: (input) => call('ai:saveSettings', input),
      clearKey: (input) => call('ai:clearKey', input),
      testConnection: (input) => call('ai:testConnection', input),
      deleteProvider: (input) => call('ai:deleteProvider', input),
      setDefaultProvider: (input) => call('ai:setDefaultProvider', input),
      setProviderEnabled: (input) => call('ai:setProviderEnabled', input),
      getFeatureModels: () => call('ai:getFeatureModels', undefined),
      setFeatureModel: (input) => call('ai:setFeatureModel', input),
      getProjectFeatureModels: () => call('ai:getProjectFeatureModels', undefined),
      setProjectFeatureModel: (input) => call('ai:setProjectFeatureModel', input),
      getRetryPolicy: () => call('ai:getRetryPolicy', undefined),
      setRetryPolicy: (input) => call('ai:setRetryPolicy', input),
      getL1ContextBudget: () => call('ai:getL1ContextBudget', undefined),
      setL1ContextBudget: (input) => call('ai:setL1ContextBudget', input),
      getProjectProvider: () => call('ai:getProjectProvider', undefined),
      setProjectProvider: (input) => call('ai:setProjectProvider', input)
    },
    cost: {
      getPricing: () => call('cost:getPricing', undefined),
      savePrice: (input) => call('cost:savePrice', input),
      deletePrice: (input) => call('cost:deletePrice', input)
    },
    budget: {
      activity: (input) => call('budget:activity', input),
      getGlobal: () => call('budget:getGlobal', undefined),
      setGlobal: (input) => call('budget:setGlobal', input),
      getOverview: () => call('budget:getOverview', undefined),
      saveProject: (input) => call('budget:saveProject', input)
    },
    style: {
      get: () => call('style:get', undefined),
      save: (input) => call('style:save', input)
    },
    blueprint: {
      intake: (input) => call('blueprint:intake', input),
      generate: (input) => call('blueprint:generate', input),
      resume: () => call('blueprint:resume', undefined),
      get: () => call('blueprint:get', undefined),
      approveAnchor: (input) => call('blueprint:approveAnchor', input),
      updateAnchor: (input) => call('blueprint:updateAnchor', input),
      addEntity: (input) => call('blueprint:addEntity', input),
      updateEntity: (input) => call('blueprint:updateEntity', input),
      updateBibleEntry: (input) => call('blueprint:updateBibleEntry', input),
      updatePlanItem: (input) => call('blueprint:updatePlanItem', input),
      addPlanItem: (input) => call('blueprint:addPlanItem', input),
      deletePlanItem: (input) => call('blueprint:deletePlanItem', input),
      movePlanItem: (input) => call('blueprint:movePlanItem', input),
      reparentPlanItem: (input) => call('blueprint:reparentPlanItem', input),
      approve: () => call('blueprint:approve', undefined)
    },
    chapters: {
      list: () => call('chapters:list', undefined),
      append: (input) => call('chapters:append', input),
      get: (input) => call('chapters:get', input),
      previewContext: (input) => call('chapters:previewContext', input),
      generate: (input) => call('chapters:generate', input),
      updateSummary: (input) => call('chapters:updateSummary', input),
      updateDraft: (input) => call('chapters:updateDraft', input),
      commit: (input) => call('chapters:commit', input),
      analysis: (input) => call('chapters:analysis', input),
      analyze: (input) => call('chapters:analyze', input),
      review: (input) => call('chapters:review', input),
      runReview: (input) => call('chapters:runReview', input),
      startRevision: (input) => call('chapters:startRevision', input),
      previewImpact: (input) => call('chapters:previewImpact', input),
      facts: (input) => call('chapters:facts', input),
      revisions: (input) => call('chapters:revisions', input),
      rollback: (input) => call('chapters:rollback', input)
    },
    storyDoctor: {
      propose: (input) => call('storyDoctor:propose', input),
      runs: () => call('storyDoctor:runs', undefined),
      get: (input) => call('storyDoctor:get', input),
      apply: (input) => call('storyDoctor:apply', input),
      reject: (input) => call('storyDoctor:reject', input),
      undo: (input) => call('storyDoctor:undo', input),
      batch: (input) => call('storyDoctor:batch', input)
    },
    facts: {
      correct: (input) => call('facts:correct', input)
    },
    consistency: {
      overview: () => call('consistency:overview', undefined)
    },
    impacts: {
      generateRepair: (input) => call('impacts:generateRepair', input),
      resolve: (input) => call('impacts:resolve', input)
    },
    reviews: {
      dismiss: (input) => call('reviews:dismiss', input),
      exception: (input) => call('reviews:exception', input),
      revokeException: (input) => call('reviews:revokeException', input),
      inbox: () => call('reviews:inbox', undefined),
      runVolume: (input) => call('reviews:runVolume', input),
      runBook: () => call('reviews:runBook', undefined),
      inboxDismiss: (input) => call('reviews:inboxDismiss', input),
      inboxDismissMany: (input) => call('reviews:inboxDismissMany', input)
    },
    candidates: {
      accept: (input) => call('candidates:accept', input),
      reject: (input) => call('candidates:reject', input)
    },
    exports: {
      snapshot: (input) => call('exports:snapshot', input),
      getPdfLayout: () => call('exports:getPdfLayout', undefined),
      setPdfLayout: (input) => call('exports:setPdfLayout', input)
    },
    jobs: {
      get: (input) => call('jobs:get', input),
      cancel: (input) => call('jobs:cancel', input)
    }
  }
}
