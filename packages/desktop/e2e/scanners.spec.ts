import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Engine } from '@bendyline/linie-engine';
import { _electron, expect, test } from '@playwright/test';

test.skip(process.platform !== 'darwin', 'Linie can run other scanners only on a Mac so far.');

test('adds a scanner only when the user agrees, and says when one did not run', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'linie-e2e-scanners-'));
  const home = join(scratch, 'home');
  const folder = join(scratch, 'project');
  await mkdir(folder);
  await writeFile(join(folder, 'a.js'), 'ok()');
  // Added once, but its program is gone, as after an update that comes with another version.
  const engine = new Engine({ home });
  engine.settings = { ...engine.settings, scanners: { gitleaks: { since: 1 } } };
  await engine.scan(engine.addFolder(folder).id);
  await engine.close();

  const app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron') as string,
    args: [resolve(import.meta.dirname, '..'), `--user-data-dir=${join(scratch, 'profile')}`],
    env: { ...(process.env as Record<string, string>), LINIE_HOME: home },
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }) => {
      const asked: string[] = [];
      Object.assign(globalThis, { asked });
      Object.assign(dialog, {
        // The user never agrees here, so this test downloads nothing.
        showMessageBox: async (_window: unknown, question: { message: string; detail: string }) => {
          asked.push(question.message, question.detail);
          return { response: 1 };
        },
      });
    });
    const asked = () => app.evaluate(() => Reflect.get(globalThis, 'asked') as string[]);
    const saved = async () => JSON.parse(await readFile(join(home, 'settings.json'), 'utf8'));

    await page
      .getByRole('navigation', { name: 'What Linie checks' })
      .getByRole('button', { name: /^project/ })
      .click();
    const status = page.getByRole('main').locator('.linie-status');
    await expect(status).toContainText('Gitleaks has not checked 1 file');
    await expect(status).toContainText('is not on this computer yet');

    await page.getByRole('button', { name: 'Settings…' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings).toContainText('Other scanners');
    const pictures = process.env.LINIE_SCREENSHOTS;
    if (pictures) await page.screenshot({ path: join(pictures, 'scanners-settings.png') });
    await settings.getByRole('button', { name: 'Add Gitleaks…' }).click();
    await expect
      .poll(async () => (await asked())[0])
      .toBe('Download Gitleaks and check your projects with it?');
    expect((await asked())[1]).toContain('github.com/gitleaks/gitleaks');

    // The page cannot say it for them, nor name a scanner of its own.
    const attempt = (method: string, value: unknown) =>
      page.evaluate(
        ([name, argument]) =>
          Reflect.get(globalThis, 'linieHost')
            [name as string](argument)
            .then(
              () => 'done',
              () => 'refused',
            ),
        [method, value],
      );
    expect(await attempt('changeSettings', { scanners: { gitleaks: { since: 2 } } })).toBe(
      'refused',
    );
    expect(await attempt('addScanner', '../../evil')).toBe('refused');
    expect((await saved()).scanners).toEqual({ gitleaks: { since: 1 } });
    expect(existsSync(join(home, 'scanners', 'gitleaks'))).toBe(false);
    expect(existsSync(join(home, 'egress.log'))).toBe(false);

    await settings.getByRole('button', { name: 'Remove Gitleaks' }).click();
    await expect(settings.getByRole('button', { name: 'Remove Gitleaks' })).toBeHidden();
    await expect(settings.getByRole('button', { name: 'Add Gitleaks…' })).toBeVisible();
    expect((await saved()).scanners).toEqual({});
    await settings.getByRole('button', { name: 'Done' }).click();
    // That was all it had to say, so the line itself is gone.
    await expect(status).toBeHidden();
  } finally {
    await app.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
