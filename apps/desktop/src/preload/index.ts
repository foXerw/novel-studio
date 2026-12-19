import type { IpcChannel, IpcInput, IpcResult } from '@novel-studio/core'
import { contextBridge, ipcRenderer } from 'electron'

export interface NovelStudioApi {
  saveBeforeUnload: (input: IpcInput<'chapters:updateDraft'>) => boolean
  invoke: (channel: IpcChannel, payload: unknown) => Promise<IpcResult<unknown>>
}

/**
 * Typed invoke and a final draft write on unload. No Node APIs,
 * filesystem, or secret material are exposed.
 */
const novelStudioApi: NovelStudioApi = {
  // Electron cannot await a promise during beforeunload. This one last write
  // uses the same validation and database transaction as ordinary autosaves.
  saveBeforeUnload: (input) => ipcRenderer.sendSync('chapters:updateDraft', input) === true,
  invoke: (channel, payload) => ipcRenderer.invoke(channel, payload) as Promise<IpcResult<unknown>>
}

contextBridge.exposeInMainWorld('novelStudio', novelStudioApi)
