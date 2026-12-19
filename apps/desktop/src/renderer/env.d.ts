import type { IpcChannel, IpcInput, IpcResult } from '@novel-studio/core'

declare global {
  interface Window {
    novelStudio: {
      saveBeforeUnload: (input: IpcInput<'chapters:updateDraft'>) => boolean
      invoke: (channel: IpcChannel, payload: unknown) => Promise<IpcResult<unknown>>
    }
  }
}
