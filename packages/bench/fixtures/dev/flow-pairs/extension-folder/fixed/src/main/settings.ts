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
/** What the page may change. The app asks the user for a folder in a dialog of its own. */
const FROM_PAGE: Record<string, (value: unknown) => boolean> = {
  theme: (value) => value === 'light' || value === 'dark',
  gridSize: (value) => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 100,
};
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
    const isAllowed = typeof name === 'string' && Object.hasOwn(FROM_PAGE, name);
    if (!isAllowed || !FROM_PAGE[name]?.(value)) throw new Error('Not a setting of the page');
    writeFileSync(file(), JSON.stringify({ ...readSettings(), [name]: value }));
  });
}
