import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, expect, test } from '@playwright/test';
import { FakeGezel } from '../../engine/src/ai/test-gezel.ts';

test("connects to the user's own Gezel, and does without it", async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'linie-e2e-gezel-'));
  const home = join(scratch, 'home');
  const gezel = new FakeGezel(join(scratch, 'gezel'));
  const app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron') as string,
    args: [resolve(import.meta.dirname, '..'), `--user-data-dir=${join(scratch, 'profile')}`],
    // Never the Gezel of whoever runs this.
    env: {
      ...(process.env as Record<string, string>),
      ...{ LINIE_HOME: home, GEZEL_HOME: join(scratch, 'gezel') },
      ...{ APPDATA: scratch, USERPROFILE: scratch, HOME: scratch },
    },
  });
  try {
    const page = await app.firstWindow();
    const picture = async (name: string) => {
      const folder = process.env.LINIE_SCREENSHOTS;
      if (folder) await page.screenshot({ path: join(folder, `gezel-${name}.png`) });
    };
    await app.evaluate(({ dialog }) => {
      const asked: string[] = [];
      Object.assign(globalThis, { asked });
      Object.assign(dialog, {
        showMessageBox: async (_window: unknown, { message }: { message: string }) => {
          asked.push(message);
          return { response: 0 };
        },
      });
    });
    const asked = () => app.evaluate(() => Reflect.get(globalThis, 'asked') as string[]);
    const saved = async () => JSON.parse(await readFile(join(home, 'settings.json'), 'utf8'));
    const settings = page.getByRole('dialog', { name: 'Settings' });
    const openSettings = async () => {
      await page.getByRole('button', { name: 'Settings…' }).click();
      await settings.getByRole('tab', { name: 'AI' }).click();
    };
    const connect = settings.getByRole('checkbox', { name: 'Connect to Gezel' });
    const model = settings.getByRole('listitem').filter({ hasText: 'GPT 9' });

    // Without a Gezel it stays on, and says so.
    await openSettings();
    await expect(connect).not.toBeChecked();
    await connect.check();
    await expect(settings).toContainText('Gezel was not found on this computer.');
    await expect(connect).toBeChecked();
    expect(await saved()).toMatchObject({ useGezel: true });
    await picture('not-found');

    // The person approves Linie in Gezel, with the code that Linie shows.
    gezel.approves = null;
    await gezel.open();
    await settings.getByRole('button', { name: 'Look again' }).click();
    await expect(settings).toContainText(`type this code into Gezel: ${gezel.code}`);
    await picture('code');
    gezel.approves = true;
    await expect(settings).toContainText('Connected to Gezel 9.8.7.');
    await expect(model).toBeVisible({ timeout: 25_000 });
    expect(await asked()).toEqual([]);

    // A model in the cloud still needs its own yes, and has to work.
    await model.getByRole('button', { name: 'Use GPT 9' }).click();
    await expect(model).toContainText('In use');
    expect(await asked()).toEqual(['Send your files to OpenAI?']);
    expect(gezel.questions).toHaveLength(1);
    await expect(settings).toContainText('The files it reads are sent to OpenAI.');
    await expect(settings).toContainText('While Gezel is closed, no model reads files');
    await picture('connected');

    // Gezel comes and goes, without another question to the person.
    await gezel.close();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(settings).toContainText('Gezel is closed.');
    await picture('closed');
    await gezel.open();
    // Whoever comes back while Linie is still looking gets the answer of that look, which can be old.
    await expect(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(settings).toContainText('Connected to Gezel 9.8.7.', { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    expect(gezel.requests).toBe(1);

    await settings.getByRole('button', { name: 'What this means' }).click();
    await expect(settings).toBeHidden();
    const article = page.getByRole('region', { name: 'Article', exact: true });
    await expect(article).toContainText('Connecting to Gezel');
    await picture('help');

    await openSettings();
    await expect(connect).toBeChecked();
    await connect.uncheck();
    await expect(model).toHaveCount(0);
    // The window shows it at once, and the rest follows.
    await expect.poll(saved).toMatchObject({ useGezel: false, model: null, elsewhere: null });
    await expect.poll(() => gezel.permissions.size).toBe(0);
  } finally {
    await app.close();
    await gezel.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
