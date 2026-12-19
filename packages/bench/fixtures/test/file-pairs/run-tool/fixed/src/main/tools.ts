import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ipcMain } from 'electron';

const run = promisify(execFile);
const TOOLS = new Map([
  ['git', '--version'],
  ['node', '--version'],
  ['java', '-version'],
]);

/** The page asks for the versions of tools, to show them on the help screen. */
ipcMain.handle('tools:version', async (_event, tool: unknown) => {
  const flag = typeof tool === 'string' ? TOOLS.get(tool) : undefined;
  if (typeof tool !== 'string' || !flag) throw new Error('Unknown tool');
  // No shell, so nothing in the arguments is interpreted.
  const { stdout } = await run(tool, [flag], { timeout: 5000 });
  return stdout.trim();
});
