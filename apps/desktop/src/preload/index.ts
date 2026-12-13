import type { IpcChannel, IpcResult } from '@novel-studio/core'
import { contextBridge, ipcRenderer } from 'electron'

export interface NovelStudioApi {
  invoke: (channel: IpcChannel, payload: unknown) => Promise<IpcResult<unknown>>
}

/**
 * The only renderer-accessible surface: a typed invoke bridge. No Node APIs,
 * filesystem, or secret material are exposed.
 */
const novelStudioApi: NovelStudioApi = {
  invoke: (channel, payload) => ipcRenderer.invoke(channel, payload) as Promise<IpcResult<unknown>>
}

contextBridge.exposeInMainWorld('novelStudio', novelStudioApi)
