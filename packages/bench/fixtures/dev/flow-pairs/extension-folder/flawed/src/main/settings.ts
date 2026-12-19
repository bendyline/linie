import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, ipcMain } from 'electron';

export interface Settings {
  theme: 'light' | 'dark';
  gridSize: number;
  /** Where extensions are. Null for the usual place. */
  extensionFolder: string | null;
}

const DEFAULTS: Settings = { theme: 'light', gridSize: 8, extensionFolder: null };
const file = () => join(app.getPath('userData'), 'settings.json');

export function readSettings(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(readFileSync(file(), 'utf8')) };
  } catch {
    return DEFAULTS;
  }
}

/** The settings screen is part of the page. */
export function registerSettings(): void {
  ipcMain.handle('settings:get', () => readSettings());
  ipcMain.handle('settings:set', (_event, name: unknown, value: unknown) => {
    if (typeof name !== 'string' || !(name in DEFAULTS)) throw new Error('Unknown setting');
    writeFileSync(file(), JSON.stringify({ ...readSettings(), [name]: value }));
  });
}
