import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, expect, test } from '@playwright/test';

// Reviews a file with a real model. It needs a Linie data directory where a model
// is already installed, so it runs only when you name one:
//   LINIE_LIVE_HOME=<folder> pnpm test:desktop
const home = process.env.LINIE_LIVE_HOME;
test.skip(!home, 'LINIE_LIVE_HOME is not set');
test.setTimeout(350_000);

test('reviews a file with the chosen model', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'linie-live-'));
  const project = join(scratch, `live-${Date.now()}`);
  await mkdir(project);
  await writeFile(
    join(project, 'server.js'),
    // Different each time, so that no answer comes from an earlier run.
    `// Build ${Date.now()}
const app = require('express')();
app.get('/file', (request, response) => {
  response.sendFile('/srv/' + request.query.name);
});
app.listen(80);
`,
  );
  const app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron') as string,
    args: [resolve(import.meta.dirname, '..'), `--user-data-dir=${join(scratch, 'profile')}`],
    env: { ...(process.env as Record<string, string>), LINIE_HOME: home as string },
  });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: 'Settings…' }).click();
    await page.getByRole('tab', { name: 'AI' }).click();
    const inUse = page.getByRole('button', { name: 'Stop using' });
    const use = page.getByRole('button', { name: 'Use', exact: true });
    await expect(inUse.or(use).first()).toBeVisible({ timeout: 30_000 });
    if (!(await inUse.isVisible())) await use.first().click();
    await expect(inUse).toBeVisible();
    if (process.env.LINIE_SCREENSHOTS) {
      await page.screenshot({ path: join(process.env.LINIE_SCREENSHOTS, 'models.png') });
    }

    await page.getByRole('button', { name: 'Done' }).click();
    await app.evaluate(({ dialog }, path) => {
      Object.assign(dialog, { showOpenDialog: async () => ({ filePaths: [path] }) });
    }, project);
    await page.getByRole('button', { name: 'Add…' }).click();
    await page.getByRole('button', { name: 'Choose folder…' }).click();
    const files = page.getByRole('list', { name: 'How far the files are' });
    await expect(files).toHaveText('1 checked');
    await page.getByRole('button', { name: 'Scan: Project' }).click();
    await expect(files).toHaveText('1 read by AI', { timeout: 120_000 });
    const detail = page.getByRole('article', { name: 'Selected finding' });
    await expect(detail).toContainText('Reported by an AI model');
    await expect(detail).toContainText('server.js:4');
    if (process.env.LINIE_SCREENSHOTS) {
      await page.screenshot({ path: join(process.env.LINIE_SCREENSHOTS, 'review.png') });
    }

    await page.getByRole('button', { name: 'Assess as a whole' }).click();
    await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Assess as a whole' })).toBeVisible({
      timeout: 180_000,
    });
    expect(await page.getByRole('alert').allTextContents()).toEqual([]);
    await page.getByRole('button', { name: 'Report' }).click();
    await expect(page.getByRole('region', { name: 'Report' })).toContainText('Threats');
    if (process.env.LINIE_SCREENSHOTS) {
      await page.screenshot({
        path: join(process.env.LINIE_SCREENSHOTS, 'assessment.png'),
        fullPage: true,
      });
    }
  } finally {
    await app.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
