import { contextBridge, ipcRenderer } from 'electron'
contextBridge.exposeInMainWorld('photon', {
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  reveal: (p: string) => { void ipcRenderer.invoke('reveal', p) },
  openExternal: (u: string) => { void ipcRenderer.invoke('open-external', u) },
  onMenu: (cb: (cmd: string) => void) => { ipcRenderer.on('menu', (_e, c: string) => cb(c)) },
})
