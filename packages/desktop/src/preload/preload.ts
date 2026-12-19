import {
  HOST_CHANNELS,
  HOST_EVENT_CHANNEL,
  type HostEvent,
  type HostMethod,
  type LinieHost,
} from '@bendyline/linie';
import { type IpcRendererEvent, contextBridge, ipcRenderer, webUtils } from 'electron';

type Reply = { ok: true; value: unknown } | { ok: false; message: string };

/** Calls the app. Errors arrive as plain messages, without Electron's wrapping. */
function call(method: HostMethod) {
  return async (...args: unknown[]) => {
    const reply: Reply = await ipcRenderer.invoke(HOST_CHANNELS[method], ...args);
    if (!reply.ok) throw new Error(reply.message);
    return reply.value;
  };
}

const methods = Object.fromEntries(
  (Object.keys(HOST_CHANNELS) as HostMethod[]).map((method) => [method, call(method)]),
) as unknown as Omit<LinieHost, 'onEvent'>;

const host: LinieHost = {
  ...methods,
  // Where a dropped file is goes to the app, never to the page. The app asks the user first.
  attachDroppedFiles: async (investigationId, files) => {
    const paths = [...files].flatMap((file) => {
      try {
        // Throws for what is not a file. A file the page made has no path.
        const path = webUtils.getPathForFile(file as File);
        return path ? [path] : [];
      } catch {
        return [];
      }
    });
    if (paths.length === 0) return [];
    return call('attachDroppedFiles')(investigationId, paths) as ReturnType<
      LinieHost['attachDroppedFiles']
    >;
  },
  onEvent: (listener) => {
    // Never pass Electron's own event object to the page.
    const handle = (_event: IpcRendererEvent, event: HostEvent) => listener(event);
    ipcRenderer.on(HOST_EVENT_CHANNEL, handle);
    return () => ipcRenderer.off(HOST_EVENT_CHANNEL, handle);
  },
};

contextBridge.exposeInMainWorld('linieHost', host);
