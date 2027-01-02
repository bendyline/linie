import { execFile } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { verifyNativeBinaries } from '@bendyline/gezel-inference';
import { Engine } from '@bendyline/linie-engine';
import { expect, test } from '@playwright/test';
import { makeDeck } from '../../engine/src/test-office.ts';
import manifest from '../package.json' with { type: 'json' };
import { electron, makeScratch, programsWith, resources, start } from './app.ts';

test('has the switches of Electron as Linie wants them', async () => {
  const binary = await readFile(electron);
  // Electron marks the place with this, then come a version, a length, and a digit for each.
  const mark = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
  const at = binary.indexOf(mark) + mark.length;
  expect(at).toBeGreaterThan(mark.length);
  const switches = binary.toString('latin1', at + 2, at + 2 + (binary[at + 1] ?? 0));
  expect({
    runAsNode: switches[0],
    cookieEncryption: switches[1],
    nodeOptions: switches[2],
    nodeInspector: switches[3],
    checksItsCode: switches[4],
    onlyItsCode: switches[5],
    ownSnapshot: switches[6],
    fileRights: switches[7],
  }).toEqual({
    runAsNode: '1',
    cookieEncryption: '0',
    nodeOptions: '0',
    nodeInspector: '0',
    checksItsCode: '1',
    onlyItsCode: '1',
    ownSnapshot: '0',
    fileRights: '0',
  });
});

test('carries its licenses', async () => {
  const read = (name: string) => readFile(join(resources, 'licenses', name), 'utf8');
  expect(await read('Linie.txt')).toContain('MIT License');
  expect(await read('Electron.txt')).toContain('Electron contributors');
  expect(await read('Chromium.html')).toContain('Chromium');
  expect(await read('elkjs-EPL-2.0.md')).toContain('Eclipse Public License');
  const packages = await read('Packages.txt');
  for (const name of ['react', 'mermaid', 'hono', '@bendyline/gezel-inference']) {
    expect(packages).toMatch(new RegExp(`^${name} \\d`, 'm'));
  }
  const engines = join(resources, 'gezel-native');
  for (const { name } of (await readdir(engines, { withFileTypes: true })).filter((entry) =>
    entry.isDirectory(),
  )) {
    expect(await readdir(join(engines, name))).toContain('THIRD_PARTY_LICENSES');
  }
});

test('has every engine as Gezel released it, and the one for any processor runs', async () => {
  const engines = join(resources, 'gezel-native');
  const checked = await verifyNativeBinaries({
    candidates: [engines],
    allowStandaloneMacPayload: true,
  });
  expect(checked).toMatchObject({ reused: true });

  // On a Mac, there is one engine for all of it.
  const variant = process.platform === 'darwin' ? 'metal' : 'cpu';
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const engine = join(
    engines,
    `${process.platform}-${process.arch}-${variant}`,
    `gezel-llama-server${suffix}`,
  );
  const PATH = `${process.env.PATH}${delimiter}${join(resources, 'vc-runtime')}`;
  const { stdout, stderr } = await promisify(execFile)(engine, ['--version'], {
    env: { ...process.env, PATH },
  });
  expect(stdout + stderr).toContain('version:');
});

test('opens, and reads a document in a process of its own', async () => {
  const { scratch, home, project } = await makeScratch();
  // Joined at run time, so that this file does not itself look like it holds a secret.
  const key = ['AKIA', 'Q3Z7KD2MW5XRVPSA'].join('');
  await writeFile(join(project, 'talk.pptx'), makeDeck(['Welcome', `Sign in with ${key}`]));
  const engine = new Engine({ home });
  engine.addFolder(project);
  await engine.close();

  const { page, close } = await start(scratch, home);
  try {
    await page
      .getByRole('navigation', { name: 'What Linie checks' })
      .getByRole('button', { name: /^project/ })
      .click();
    await page.getByRole('button', { name: /^Scan: / }).click();
    const finding = page.getByRole('article', { name: 'Selected finding' });
    await expect(finding).toContainText('An AWS access key');
    await expect(finding).toContainText('talk.pptx:5 (Slide 2)');
    await page.getByRole('button', { name: 'Settings…' }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toContainText(manifest.version);
  } finally {
    await close();
  }
});

/**
 * Not the smallest that Gezel has, but the one that thinks the least before it answers. Without a graphics
 * card, that decides how long a file takes.
 */
const MODEL = 'MiniCPM5 (1B';

test('needs only a model to review a file with AI', async () => {
  test.skip(
    process.env.LINIE_WITH_MODEL !== '1',
    'LINIE_WITH_MODEL is not 1. It downloads 690 MB.',
  );
  test.setTimeout(35 * 60_000);
  const { scratch, home, project } = await makeScratch();
  // More than it reads before the test quits the app.
  for (let port = 8000; port < 8040; port++) {
    await writeFile(
      join(project, `server-${port}.js`),
      `const app = require('express')();
app.get('/file', (request, response) => response.sendFile('/srv/' + request.query.name));
app.listen(${port});
`,
    );
  }
  const engine = new Engine({ home });
  engine.addFolder(project);
  await engine.close();

  const { page, close } = await start(scratch, home);
  try {
    await page.getByRole('button', { name: 'Settings…' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('tab', { name: 'AI' }).click();
    await settings.getByRole('button', { name: 'Add model…' }).click();
    const adding = page.getByRole('dialog', { name: 'Add a model' });
    await adding.getByRole('searchbox', { name: 'Search' }).fill(`${MODEL})`);
    await adding.getByRole('button', { name: `Download ${MODEL})` }).click();
    await adding.getByRole('button', { name: 'Done' }).click();
    const model = settings.getByRole('listitem').filter({ hasText: MODEL });
    // The first model is used at once.
    await expect(model).toContainText('In use', { timeout: 6 * 60_000 });
    await settings.getByRole('button', { name: 'Done' }).click();

    await page
      .getByRole('navigation', { name: 'What Linie checks' })
      .getByRole('button', { name: /^project/ })
      .click();
    await page.getByRole('button', { name: 'Scan: Project' }).click();
    // What it finds is not the question here, only that it answers.
    const files = page.getByRole('list', { name: 'How far the files are' });
    // About one answer in six repeats itself until it is cut off. It then takes minutes without a
    // graphics card, and the other files wait for it.
    await expect(files).toContainText(/[1-9]\d* read by AI/, { timeout: 25 * 60_000 });
    // The engine has the model in memory and is busy, and still must not outlive the app.
    await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
    expect(programsWith(basename(scratch)).join()).toContain('gezel-llama-server');
  } catch (error) {
    // Tells an engine that is slow from one that never started.
    const shown = page.locator('body').innerText({ timeout: 5_000 });
    console.log(await shown.catch(String));
    console.log(programsWith(basename(scratch)).join('\n'));
    // How long each answer was, and how fast.
    const logs = join(home, 'gezel', 'logs');
    for (const name of await readdir(logs).catch(() => [])) {
      const lines = (await readFile(join(logs, name), 'utf8')).trim().split('\n');
      const answers = lines.filter((line) => !line.includes('n_gen ='));
      console.log([...answers.slice(-150), lines.at(-1)].join('\n'));
    }
    throw error;
  } finally {
    await close();
  }
  expect(programsWith(basename(scratch))).toEqual([]);
});
