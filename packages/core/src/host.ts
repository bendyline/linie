import type { AppInfo } from './app-info.js';

/** IPC channel names, written `domain:verb`. */
export const HOST_CHANNELS = {
  appInfo: 'app:info',
} as const;

/** The one object the desktop preload exposes to the UI, as `window.linieHost`. */
export interface LinieHost {
  getAppInfo(): Promise<AppInfo>;
}
