import type { IpcChannel, IpcResult } from '@novel-studio/core'

declare global {
  interface Window {
    novelStudio: {
      invoke: (channel: IpcChannel, payload: unknown) => Promise<IpcResult<unknown>>
    }
  }
}
