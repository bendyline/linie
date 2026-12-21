import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Engine } from '@bendyline/linie-engine';
import { _electron, expect, test } from '@playwright/test';

test('lists wording apart from findings, and forgets what is OK', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'linie-e2e-wording-'));
  const home = join(scratch, 'home');
  const folder = join(scratch, 'project');
  await mkdir(folder);
  await writeFile(
    join(folder, 'a.js'),
    '// a dumb idea\n// dumb again\neval(input); // ask greta.olsen@fjordbank.no\n',
  );
  const engine = new Engine({ home });
  engine.addFolder(folder);
  await engine.close();

  const app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron') as string,
    args: [resolve(import.meta.dirname, '..'), `--user-data-dir=${join(scratch, 'profile')}`],
    env: { ...(process.env as Record<string, string>), LINIE_HOME: home },
  });
  try {
    const page = await app.firstWindow();
    await page
      .getByRole('navigation', { name: 'What Linie checks' })
      .getByRole('button', { name: /^project/ })
      .click();
    // With the workers from the bundle, one of which would be missing if nobody listed it there.
    await page.getByRole('button', { name: 'Scan: Checks only' }).click();
    const findings = page.getByRole('list', { name: 'Findings' });
    await expect(findings.getByRole('button')).toHaveCount(1);

    await page.getByRole('button', { name: 'Wording', exact: true }).click();
    const list = page.getByRole('list', { name: 'Wording' });
    await expect(list.getByRole('button')).toHaveCount(2);
    await expect(list).toContainText('Private details');
    await expect(list).toContainText('greta.olsen@fjordbank.no');
    await expect(list).toContainText('Mild word, 2 places');
    await expect(page.locator('.linie-status')).toContainText('Read 1 of 1 file');
    await expect(page.getByRole('region', { name: 'File content' })).toContainText('a.js');
    const pictures = process.env.LINIE_SCREENSHOTS;
    for (const colorScheme of pictures ? (['light', 'dark'] as const) : []) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: join(pictures as string, `wording-${colorScheme}.png`) });
    }
    await page.emulateMedia({ colorScheme: null });

    // Each press goes on to the next one, and the button keeps the focus.
    const text = page.getByRole('article', { name: 'Selected text' });
    await text.getByRole('button', { name: "It's OK" }).click();
    await expect(text).toContainText('// a dumb idea');
    await text.getByRole('button', { name: 'OK in this project' }).press('Enter');
    await expect(page.getByText('Nothing to look at here.')).toBeVisible();

    await page.getByRole('checkbox', { name: 'What you said is OK' }).check();
    const allowed = page.getByRole('list', { name: 'What you said is OK' });
    await expect(allowed).toContainText('In this project, 2 places here');
    await allowed.getByRole('button', { name: 'Show again' }).first().click();
    await expect(allowed.getByRole('listitem')).toHaveCount(1);
    await page.getByRole('checkbox', { name: 'What you said is OK' }).uncheck();
    await expect(list.getByRole('button')).toHaveCount(1);

    // None of this is about security.
    await page.getByRole('button', { name: 'Findings', exact: true }).click();
    await expect(findings.getByRole('button')).toHaveCount(1);

    await page.getByRole('button', { name: 'Settings…' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByLabel('Names to look for, one on each line').fill('Fjordbank\nFjordbank');
    if (pictures) await page.screenshot({ path: join(pictures, 'wording-settings.png') });
    await settings.getByRole('button', { name: 'Done' }).click();
    const saved = async () => JSON.parse(await readFile(join(home, 'settings.json'), 'utf8'));
    await expect.poll(async () => (await saved()).privateNames).toEqual(['Fjordbank']);
  } finally {
    await app.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
