import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { dialog, ipcMain } from 'electron';

const FORMATS = new Set(['pdf', 'docx', 'html']);
const MAX_BYTES = 200 * 1024 * 1024;
/** Places the user picked, until they are used once. */
const picked = new Map<string, string>();

/** The page asks to export. The user picks where the file goes. The page only gets a ticket. */
ipcMain.handle('export:choose', async (_event, format: unknown) => {
  if (typeof format !== 'string' || !FORMATS.has(format)) throw new Error('Unknown format');
  const { filePath } = await dialog.showSaveDialog({ defaultPath: `document.${format}` });
  if (!filePath) return null;
  const ticket = randomUUID();
  picked.set(ticket, filePath);
  return ticket;
});

/** The page sends the finished bytes to the place the user picked. */
ipcMain.handle('export:write', async (_event, ticket: unknown, bytes: unknown) => {
  if (typeof ticket !== 'string' || !(bytes instanceof Uint8Array) || bytes.length > MAX_BYTES) {
    throw new Error('Bad request');
  }
  const target = picked.get(ticket);
  if (!target) throw new Error('Choose a place first');
  picked.delete(ticket);
  await fs.writeFile(target, bytes);
  return { written: bytes.length };
});
