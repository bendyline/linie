import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('sketch', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSetting: (name: string, value: unknown) => ipcRenderer.invoke('settings:set', name, value),
});
