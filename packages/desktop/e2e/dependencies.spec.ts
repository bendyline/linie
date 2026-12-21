import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Engine } from '@bendyline/linie-engine';
import { _electron, expect, test } from '@playwright/test';
import { FakeRegistry } from '../../engine/src/npm/fake-registry.ts';

test('shows what a project depends on as a part of it', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'linie-e2e-packages-'));
  const home = join(scratch, 'home');
  const registry = new FakeRegistry();
  const names = Array.from({ length: 24 }, (_, index) => `lib-${index}`);
  for (const name of names) {
    registry.set(name, { '1.0.0': { files: { 'index.js': `module.exports = '${name}';` } } });
  }
  const ids = names.map((name) => `${name}@1.0.0`);
  registry.advisories = [{ id: 'MAL-2026-1', name: 'lib-7', versions: ['1.0.0'] }];
  const add = async (name: string, lockfile: string) => {
    const folder = join(scratch, name);
    await mkdir(join(folder, 'src'), { recursive: true });
    await writeFile(join(folder, 'package-lock.json'), lockfile);
    for (let file = 0; file < 30; file++) {
      await writeFile(join(folder, 'src', `${file}.js`), `export const at = '${name} ${file}';\n`);
    }
    return folder;
  };
  const shop = await add('shop', registry.lockfile(...ids));
  const site = await add('site', registry.lockfile(...ids.slice(0, 6), 'new-one@1.0.0'));
  await writeFile(join(site, 'uv.lock'), 'version = 1\n');

  // Without a network here: the packages were checked before the app opens.
  const engine = new Engine({ home, fetch: registry.fetch });
  await engine.scan(engine.addFolder(shop).id, { dependencies: true });
  await engine.scan(engine.addFolder(site).id);
  engine.settings = { ...engine.settings, model: 'test:model', modelName: 'Test' };
  await engine.close();

  const app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron') as string,
    args: [resolve(import.meta.dirname, '..'), `--user-data-dir=${join(scratch, 'profile')}`],
    env: { ...(process.env as Record<string, string>), LINIE_HOME: home },
  });
  try {
    const page = await app.firstWindow();
    const picture = async (name: string) => {
      const folder = process.env.LINIE_SCREENSHOTS;
      for (const colorScheme of folder ? (['light', 'dark'] as const) : []) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: join(folder as string, `${name}-${colorScheme}.png`) });
      }
      await page.emulateMedia({ colorScheme: null });
    };
    const sidebar = page.getByRole('navigation', { name: 'What Linie checks' });
    const tabs = page.getByRole('navigation', { name: 'Views' });
    const main = page.getByRole('main');

    // It is listed below its project, and the wall of the project stands on it.
    await expect(sidebar.getByRole('listitem').locator('strong')).toHaveText([
      'shop',
      'Dependencies',
      'site',
    ]);
    await sidebar.getByRole('button', { name: /^shop No findings/ }).click();
    const packages = main.getByRole('list', { name: 'How far the packages are' });
    await expect(packages).toHaveText('24 packages checked');
    await expect(main.getByRole('list', { name: 'How far the files are' })).toHaveText(
      '31 files checked',
    );
    await expect(main.getByText('1 package that it depends on needs attention')).toBeVisible();
    await picture('packages-wall');
    await tabs.getByRole('button', { name: 'Dependencies' }).click();
    await expect(main.getByText('24 packages, last checked')).toBeVisible();
    await expect(main.getByRole('listitem').filter({ hasText: 'Known malware' })).toContainText(
      'Danger: do not use lib-7 1.0.0',
    );
    await picture('packages-verdicts');
    await main.getByRole('button', { name: 'Show findings and files' }).click();
    await expect(page.getByRole('heading', { name: 'shop dependencies' })).toBeVisible();
    await tabs.getByRole('button', { name: 'Findings' }).click();
    await expect(main.getByRole('article', { name: 'Selected finding' })).toContainText(
      'Known malware',
    );

    // Nothing was asked about the other project. What the first one shares with it is known.
    await sidebar.getByRole('button', { name: /^site/ }).click();
    await expect(packages.getByRole('listitem')).toHaveText([
      '6 packages checked',
      '1 package not checked yet',
    ]);
    await picture('packages-some');
    await tabs.getByRole('button', { name: 'Dependencies' }).click();
    await expect(main).toContainText('install 7 npm packages.');
    await expect(main).toContainText('It already knows 6 of them from another project.');
    await expect(main.getByRole('button', { name: 'Check dependencies' })).toBeEnabled();
    await expect(main).toContainText('uv.lock Linie cannot check Python packages yet.');
    await picture('packages-offer');

    // The list of scans works with the keyboard, like any menu, and starts at the last choice.
    const opener = main.getByRole('button', { name: 'Choose a scan' });
    const menu = main.getByRole('menu', { name: 'Choose a scan' });
    const choice = (name: RegExp) => menu.getByRole('menuitemradio', { name });
    await expect(main.getByRole('button', { name: 'Scan: Project' })).toBeVisible();
    await opener.press('ArrowDown');
    await expect(menu.locator('strong')).toHaveText([
      'Checks only',
      'Core',
      'Project',
      'Full',
      'Discard previous scan results',
    ]);
    await expect(choice(/^Full/)).toContainText('the 7 npm packages it depends on');
    await expect(choice(/^Project/)).toBeFocused();
    await picture('scan-menu');
    await page.keyboard.press('End');
    await expect(menu.getByRole('menuitem', { name: /^Discard previous/ })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(choice(/^Full/)).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowDown');
    await expect(choice(/^Checks only/)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(opener).toBeFocused();
    await opener.click();
    await expect(menu).toBeVisible();
    await main.getByRole('heading', { name: 'site' }).click();
    await expect(menu).toBeHidden();

    // These packages come from git, so Linie lists them as unknown and asks nobody about them.
    const forks = (...ids: string[]) =>
      JSON.stringify({
        packages: Object.fromEntries(
          ids.map((id) => [
            `node_modules/${id}`,
            { version: '1.0.0', resolved: `git+ssh://${id}` },
          ]),
        ),
      });
    await writeFile(join(site, 'package-lock.json'), forks('one'));
    await opener.click();
    await choice(/^Checks only/).click();
    await expect(main).toContainText('install 1 npm package.');
    // It is remembered for this project alone, also when the window starts again.
    await page.reload();
    const again = main.getByRole('button', { name: 'Scan: Checks only' });
    await sidebar.getByRole('button', { name: /^shop No findings/ }).click();
    await expect(main.getByRole('button', { name: 'Scan: Project' })).toBeVisible();
    await sidebar.getByRole('button', { name: /^site/ }).click();
    await expect(again).toBeVisible();
    await tabs.getByRole('button', { name: 'Dependencies' }).click();
    await main.getByRole('button', { name: 'Check dependencies' }).click();
    await expect(main.getByText('1 package, last checked')).toBeVisible();
    const parts = sidebar.getByRole('button', { name: 'site dependencies' });
    await expect(parts).toBeVisible();

    // From then on, Linie keeps up by itself when the lockfile changes.
    await writeFile(join(site, 'package-lock.json'), forks('one', 'two'));
    if (process.platform === 'linux') await again.click();
    await expect(main.getByText('2 packages, last checked')).toBeVisible({ timeout: 20_000 });
    await expect(main.getByRole('row', { name: 'Could not be checked 2 packages' })).toBeVisible();

    // They go with their project.
    await sidebar.getByRole('button', { name: /^site (?!dependencies)/ }).click();
    await page.evaluate(() => Object.assign(globalThis, { confirm: () => true }));
    await main.getByRole('button', { name: 'Remove' }).click();
    await expect(parts).toBeHidden();
    await expect(sidebar.getByRole('button', { name: 'shop dependencies' })).toBeVisible();
    const requests = await page.evaluate(() =>
      Reflect.get(globalThis, 'linieHost').getNetworkLog(),
    );
    expect(requests.filter(({ url }: { url: string }) => /one|two/.test(url))).toEqual([]);
  } finally {
    await app.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
