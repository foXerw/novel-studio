import { contextBridge, ipcRenderer } from 'electron'

export interface NovelStudioApi {
  getVersion: () => Promise<string>
}

const novelStudioApi: NovelStudioApi = {
  getVersion: () => ipcRenderer.invoke('app:getVersion') as Promise<string>
}

contextBridge.exposeInMainWorld('novelStudio', novelStudioApi)
