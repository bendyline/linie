import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app } from 'electron';
import { readSettings } from './settings.js';

/** Starts every extension the user has installed. They are trusted like the app itself. */
export async function loadExtensions(): Promise<void> {
  const folder = readSettings().extensionFolder ?? join(app.getPath('userData'), 'extensions');
  if (!existsSync(folder)) return;
  for (const name of readdirSync(folder)) {
    if (!name.endsWith('.mjs')) continue;
    const extension = await import(pathToFileURL(join(folder, name)).href);
    extension.activate?.();
  }
}
