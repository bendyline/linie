import { join } from 'node:path';
import { BrowserWindow, app } from 'electron';
import { loadExtensions } from './extensions.js';
import { registerSettings } from './settings.js';

app.whenReady().then(async () => {
  registerSettings();
  await loadExtensions();
  const window = new BrowserWindow({
    webPreferences: {
      preload: join(import.meta.dirname, '../preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  await window.loadFile(join(import.meta.dirname, '../page/index.html'));
});
