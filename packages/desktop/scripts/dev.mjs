// Rebuilds the UI on every change and reloads the window. The app still loads
// from app:// under the release content policy; there is no development server.
// Changes to src/main or src/preload need a restart.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { build as bundleMain } from 'tsup';
import { build as bundleRenderer } from 'vite';

// Skips a catalog that is already unpacked and current.
await import('./unpack-catalogs.mjs');
await bundleMain({});
const watcher = await bundleRenderer({ build: { watch: {} } });
await new Promise((ready) => {
  watcher.on('event', (event) => event.code === 'END' && ready());
});

// Outside Electron, the `electron` package exports the path to its executable.
const executable = createRequire(import.meta.url)('electron');
const app = spawn(executable, ['.', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, LINIE_DEV: '1' },
});
app.on('exit', (code) => process.exit(code ?? 0));
