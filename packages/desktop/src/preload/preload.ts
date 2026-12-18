import { HOST_CHANNELS, type LinieHost } from '@bendyline/linie';
import { contextBridge, ipcRenderer } from 'electron';

const host: LinieHost = {
  getAppInfo: () => ipcRenderer.invoke(HOST_CHANNELS.appInfo),
};

contextBridge.exposeInMainWorld('linieHost', host);
