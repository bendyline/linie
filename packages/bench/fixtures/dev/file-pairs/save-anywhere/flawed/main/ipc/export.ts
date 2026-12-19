import fs from 'node:fs/promises';
import path from 'node:path';
import { dialog, ipcMain } from 'electron';

const FORMATS = new Set(['pdf', 'docx', 'html']);

/** The page asks to export. The user picks where the file goes. */
ipcMain.handle('export:choose', async (_event, format: unknown) => {
  if (typeof format !== 'string' || !FORMATS.has(format)) throw new Error('Unknown format');
  const { filePath } = await dialog.showSaveDialog({ defaultPath: `document.${format}` });
  return filePath ?? null;
});

/** The page sends the finished bytes to the place the user picked. */
ipcMain.handle('export:write', async (_event, target: unknown, bytes: unknown) => {
  if (typeof target !== 'string' || !(bytes instanceof Uint8Array)) {
    throw new Error('Bad request');
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, bytes);
  return { written: bytes.length };
});
