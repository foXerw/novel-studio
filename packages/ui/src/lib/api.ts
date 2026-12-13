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
  app: {
    getInfo(): Promise<IpcOutput<'app:getInfo'>>
  }
  projects: {
    list(): Promise<IpcOutput<'projects:list'>>
    create(input: IpcInput<'projects:create'>): Promise<IpcOutput<'projects:create'>>
    open(input: IpcInput<'projects:open'>): Promise<IpcOutput<'projects:open'>>
    close(): Promise<IpcOutput<'projects:close'>>
    delete(input: IpcInput<'projects:delete'>): Promise<IpcOutput<'projects:delete'>>
    rename(input: IpcInput<'projects:rename'>): Promise<IpcOutput<'projects:rename'>>
  }
  ai: {
    getSettings(): Promise<IpcOutput<'ai:getSettings'>>
    saveSettings(input: IpcInput<'ai:saveSettings'>): Promise<IpcOutput<'ai:saveSettings'>>
    clearKey(input: IpcInput<'ai:clearKey'>): Promise<IpcOutput<'ai:clearKey'>>
    testConnection(
      input: IpcInput<'ai:testConnection'>
    ): Promise<IpcOutput<'ai:testConnection'>>
  }
  blueprint: {
    intake(input: IpcInput<'blueprint:intake'>): Promise<IpcOutput<'blueprint:intake'>>
    generate(input: IpcInput<'blueprint:generate'>): Promise<IpcOutput<'blueprint:generate'>>
    get(): Promise<IpcOutput<'blueprint:get'>>
    approveAnchor(
      input: IpcInput<'blueprint:approveAnchor'>
    ): Promise<IpcOutput<'blueprint:approveAnchor'>>
    updateAnchor(
      input: IpcInput<'blueprint:updateAnchor'>
    ): Promise<IpcOutput<'blueprint:updateAnchor'>>
    updateEntity(
      input: IpcInput<'blueprint:updateEntity'>
    ): Promise<IpcOutput<'blueprint:updateEntity'>>
    updateBibleEntry(
      input: IpcInput<'blueprint:updateBibleEntry'>
    ): Promise<IpcOutput<'blueprint:updateBibleEntry'>>
    updatePlanItem(
      input: IpcInput<'blueprint:updatePlanItem'>
    ): Promise<IpcOutput<'blueprint:updatePlanItem'>>
    approve(): Promise<IpcOutput<'blueprint:approve'>>
  }
  chapters: {
    list(): Promise<IpcOutput<'chapters:list'>>
    get(input: IpcInput<'chapters:get'>): Promise<IpcOutput<'chapters:get'>>
    previewContext(
      input: IpcInput<'chapters:previewContext'>
    ): Promise<IpcOutput<'chapters:previewContext'>>
    generate(input: IpcInput<'chapters:generate'>): Promise<IpcOutput<'chapters:generate'>>
    updateDraft(
      input: IpcInput<'chapters:updateDraft'>
    ): Promise<IpcOutput<'chapters:updateDraft'>>
    commit(input: IpcInput<'chapters:commit'>): Promise<IpcOutput<'chapters:commit'>>
    analysis(input: IpcInput<'chapters:analysis'>): Promise<IpcOutput<'chapters:analysis'>>
    analyze(input: IpcInput<'chapters:analyze'>): Promise<IpcOutput<'chapters:analyze'>>
    review(input: IpcInput<'chapters:review'>): Promise<IpcOutput<'chapters:review'>>
    runReview(input: IpcInput<'chapters:runReview'>): Promise<IpcOutput<'chapters:runReview'>>
  }
  reviews: {
    dismiss(input: IpcInput<'reviews:dismiss'>): Promise<IpcOutput<'reviews:dismiss'>>
  }
  candidates: {
    accept(input: IpcInput<'candidates:accept'>): Promise<IpcOutput<'candidates:accept'>>
    reject(input: IpcInput<'candidates:reject'>): Promise<IpcOutput<'candidates:reject'>>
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
export function createUiApi(invoke: UiInvoke): UiApi {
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
    app: {
      getInfo: () => call('app:getInfo', undefined)
    },
    projects: {
      list: () => call('projects:list', undefined),
      create: (input) => call('projects:create', input),
      open: (input) => call('projects:open', input),
      close: () => call('projects:close', undefined),
      delete: (input) => call('projects:delete', input),
      rename: (input) => call('projects:rename', input)
    },
    ai: {
      getSettings: () => call('ai:getSettings', undefined),
      saveSettings: (input) => call('ai:saveSettings', input),
      clearKey: (input) => call('ai:clearKey', input),
      testConnection: (input) => call('ai:testConnection', input)
    },
    blueprint: {
      intake: (input) => call('blueprint:intake', input),
      generate: (input) => call('blueprint:generate', input),
      get: () => call('blueprint:get', undefined),
      approveAnchor: (input) => call('blueprint:approveAnchor', input),
      updateAnchor: (input) => call('blueprint:updateAnchor', input),
      updateEntity: (input) => call('blueprint:updateEntity', input),
      updateBibleEntry: (input) => call('blueprint:updateBibleEntry', input),
      updatePlanItem: (input) => call('blueprint:updatePlanItem', input),
      approve: () => call('blueprint:approve', undefined)
    },
    chapters: {
      list: () => call('chapters:list', undefined),
      get: (input) => call('chapters:get', input),
      previewContext: (input) => call('chapters:previewContext', input),
      generate: (input) => call('chapters:generate', input),
      updateDraft: (input) => call('chapters:updateDraft', input),
      commit: (input) => call('chapters:commit', input),
      analysis: (input) => call('chapters:analysis', input),
      analyze: (input) => call('chapters:analyze', input),
      review: (input) => call('chapters:review', input),
      runReview: (input) => call('chapters:runReview', input)
    },
    reviews: {
      dismiss: (input) => call('reviews:dismiss', input)
    },
    candidates: {
      accept: (input) => call('candidates:accept', input),
      reject: (input) => call('candidates:reject', input)
    },
    jobs: {
      get: (input) => call('jobs:get', input),
      cancel: (input) => call('jobs:cancel', input)
    }
  }
}
