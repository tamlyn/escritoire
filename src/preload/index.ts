import { contextBridge, ipcRenderer } from 'electron'
import type { ApiConnection } from '../shared/api-client'

// The API itself goes over a WebSocket, as from a browser; this only says where, with a token.
contextBridge.exposeInMainWorld('desktop', {
  apiConnection: (): Promise<ApiConnection> => ipcRenderer.invoke('apiConnection'),
  // The system's folder picker, which only makes sense on the machine it opens on.
  chooseFolder: (): Promise<string | null> => ipcRenderer.invoke('chooseFolder'),
  ...(process.platform === 'darwin' ? {
    openFolderInFinder: (projectId: string, path: string): Promise<void> => ipcRenderer.invoke('openFolderInFinder', projectId, path),
  } : {}),
})
