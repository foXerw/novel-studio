import { IpcChannels } from '@novel-studio/core'
import type { IpcHandlers } from '@novel-studio/server'
import { ipcMain } from 'electron'

/**
 * Registers one `ipcMain.handle` per contracted channel. Handlers already
 * resolve to `IpcResult` envelopes, so renderer calls never reject with raw
 * service errors.
 */
export function registerIpcHandlers(handlers: IpcHandlers): void {
  ipcMain.on(IpcChannels.chaptersUpdateDraft, (event, payload: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame) {
      event.returnValue = false
      return
    }
    void handlers[IpcChannels.chaptersUpdateDraft](payload).then(
      (result) => { event.returnValue = result.ok },
      () => { event.returnValue = false }
    )
  })

  for (const channel of Object.values(IpcChannels)) {
    ipcMain.handle(channel, (_event, payload: unknown) => handlers[channel](payload))
  }
}
