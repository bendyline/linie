import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ipcMain } from 'electron';

const run = promisify(execFile);

/** The page asks for the versions of tools, to show them on the help screen. */
ipcMain.handle('tools:version', async (_event, tool: unknown, flags: unknown) => {
  if (typeof tool !== 'string' || !Array.isArray(flags)) throw new Error('Bad request');
  // No shell, so nothing in the arguments is interpreted.
  const { stdout } = await run(tool, flags.map(String), { timeout: 5000 });
  return stdout.trim();
});
