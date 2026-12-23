import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FolderWatcher } from './index.ts';

/** Far more than it needs, also on a busy computer. */
const PATIENCE_MS = 20_000;

let folder: string;
let watcher: FolderWatcher | undefined;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'linie-watch-'));
  mkdirSync(join(folder, 'src'));
});

afterEach(() => {
  watcher?.close();
  rmSync(folder, { recursive: true, force: true });
});

it.skipIf(process.platform === 'linux')('reports many changes once', async () => {
  const onChange = vi.fn();
  watcher = new FolderWatcher(folder, onChange, { quietMs: 200 });
  // A Mac starts to watch a moment later, and never tells what was written before that.
  await vi.waitFor(
    () => {
      if (onChange.mock.calls.length > 0) return;
      writeFileSync(join(folder, 'first.js'), 'x');
      throw new Error('It does not watch yet');
    },
    { timeout: PATIENCE_MS, interval: 500 },
  );
  await sleep(400);
  onChange.mockClear();

  for (let n = 0; n < 5; n++) writeFileSync(join(folder, 'src', `${n}.js`), 'x');
  await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), { timeout: PATIENCE_MS });
  await sleep(400);
  expect(onChange).toHaveBeenCalledTimes(1);
});

it('checks now and then, even for a folder it cannot watch', async () => {
  const onChange = vi.fn();
  watcher = new FolderWatcher(join(folder, 'missing'), onChange, { checkEveryMs: 50 });
  await vi.waitFor(() => expect(onChange.mock.calls.length).toBeGreaterThan(1), {
    timeout: PATIENCE_MS,
  });
});
