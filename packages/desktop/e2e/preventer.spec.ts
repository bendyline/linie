import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Engine } from '@bendyline/linie-engine';
import type { AiPort } from '@bendyline/linie-engine/ai';
import { _electron, expect, test } from '@playwright/test';

// Found by reading one file, so a model cannot see there that the other one prevents it.
const CLAIMED = 'response = requests.get(address)';
const GUARD = 'if host not in HOSTS: abort(400)  # <b>not markup</b>';

const MODEL = {
  ...{ id: 'test:model', name: 'Test', installed: true, downloadBytes: null },
  ...{ fit: null, recommended: true, toolTurns: true },
};

/** Claims something about one file, and then points at the line in the other that prevents it. */
const ai: AiPort = {
  parallel: 1,
  listModels: async () => [MODEL],
  prepareModel: async () => {},
  close: async () => {},
  complete: async ({ prompt }) => {
    const concern = {
      ...{ line: 1, quote: CLAIMED, category: 'server-side-request-forgery', severity: 'high' },
      ...{ title: 'Fetches any address', attack: 'It can be inside the network.' },
    };
    const reply = prompt.includes('Task: another reviewer saw only one')
      ? {
          explanation: 'The page checks it.',
          ...{ fileThatPreventsIt: 'shop/web.py', lineThatPreventsIt: GUARD },
          verdict: 'prevented',
        }
      : prompt.includes('Task: check a claim')
        ? { entryQuote: CLAIMED, protectionQuote: 'none', reason: '', verdict: 'real' }
        : {
            ...{ purpose: '', untrustedInput: '', addressesReviewer: false },
            concerns: prompt.includes('named "shop/worker.py"') ? [concern] : [],
          };
    return { text: JSON.stringify(reply), truncated: false };
  },
};

test('shows the line that may prevent a finding next to it', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'linie-e2e-note-'));
  const home = join(scratch, 'home');
  const project = join(scratch, 'project');
  await mkdir(join(project, 'shop'), { recursive: true });
  await writeFile(join(project, 'shop/worker.py'), `${CLAIMED}\n`);
  await writeFile(join(project, 'shop/web.py'), `${GUARD}\n`);
  const engine = new Engine({ home, ai });
  engine.addFolder(project);
  await engine.scan('project', { profile: 'comprehensive', model: 'test:model' });
  await engine.close();

  const app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron') as string,
    args: [resolve(import.meta.dirname, '..'), `--user-data-dir=${join(scratch, 'profile')}`],
    env: { ...(process.env as Record<string, string>), LINIE_HOME: home },
  });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: /^project 1 finding/ }).click();
    await expect(page.getByText('A model read 2 of 2 files worth reading')).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'read by AI' })).toHaveText(
      '2 read by AI',
    );
    const row = page.getByRole('button', { name: /Fetches any address/ });
    await expect(row).toContainText('shop/worker.py:1, perhaps prevented');
    const detail = page.getByRole('article', { name: 'Selected finding' });
    const note = detail.getByRole('region', { name: 'Perhaps prevented' });
    await expect(note).toContainText('Perhaps prevented by shop/web.py:1');
    await expect(note).toContainText(GUARD);
    if (process.env.LINIE_SCREENSHOTS) {
      await page.screenshot({ path: join(process.env.LINIE_SCREENSHOTS, 'preventer.png') });
    }
  } finally {
    await app.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
