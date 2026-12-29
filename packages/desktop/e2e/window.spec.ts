import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { type Server, createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { extractGezkVerified } from '@bendyline/gezel-knowledge';
import {
  type ElectronApplication,
  type Locator,
  type Page,
  _electron,
  expect,
  test,
} from '@playwright/test';
import { writeCatalog } from '../../engine/test/catalog-fixture.ts';

const desktopRoot = resolve(import.meta.dirname, '..');
// Outside Electron, the `electron` package exports the path to its executable.
const executablePath = createRequire(import.meta.url)('electron') as string;

// They share one window and build on each other, so after a failure the rest says nothing.
test.describe.configure({ mode: 'serial' });

/** Set on the page, because macOS makes a window no larger than the screen, and CI has a small one. */
const SIZE = { width: 1200, height: 800 };

let app: ElectronApplication;
let page: Page;
let scratch: string;
let project: string;
let server: Server;
let serverUrl: string;
let serverHits: string[];

test.beforeAll(async () => {
  serverHits = [];
  server = createServer((request, response) => {
    serverHits.push(request.url ?? '');
    response.end('reached');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  scratch = await mkdtemp(join(tmpdir(), 'linie-e2e-'));
  project = join(scratch, 'project');
  await mkdir(project);
  // A small reference that is newer than any a build can have, as if it had been downloaded.
  const version = '9999.1.1';
  const archive = join(scratch, 'reference.gezk');
  await writeCatalog(archive, { version });
  await extractGezkVerified(archive, join(scratch, 'home/catalogs/security', version));
  app = await _electron.launch({
    executablePath,
    args: [desktopRoot, `--user-data-dir=${join(scratch, 'profile')}`],
    env: { ...(process.env as Record<string, string>), LINIE_HOME: join(scratch, 'home') },
  });
  page = await app.firstWindow();
  await page.setViewportSize(SIZE);
});

test.afterAll(async () => {
  await app?.close();
  server?.close();
  if (scratch) await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
});

/** Answer the next system dialog, which a test cannot click. */
async function answerDialog(method: 'showOpenDialog' | 'showSaveDialog', path: string) {
  await app.evaluate(
    ({ dialog }, answer) => {
      Object.assign(dialog, {
        [answer.method]: async () => ({
          canceled: false,
          filePath: answer.path,
          filePaths: [answer.path],
        }),
      });
    },
    { method, path },
  );
}

test('checks a folder, from adding it to saving a report', async () => {
  // Quoted in findings and reports, this must stay plain text.
  const hostile = `eval(atob(x)) // <img src="${serverUrl}/finding"> ![a](${serverUrl}/report)`;
  await writeFile(join(project, 'index.js'), `${hostile}\n`);
  await writeFile(join(project, 'other.js'), 'const fine = true;\n');

  await expect(page.getByRole('heading', { name: 'Nothing to check yet' })).toBeVisible();
  await page.getByRole('button', { name: 'Add something to check…' }).click();
  const adding = page.getByRole('dialog', { name: 'What should Linie check?' });
  await expect(adding).toBeVisible();
  for (const colorScheme of process.env.LINIE_SCREENSHOTS ? (['light', 'dark'] as const) : []) {
    await page.emulateMedia({ colorScheme });
    const path = join(process.env.LINIE_SCREENSHOTS as string, `add-${colorScheme}.png`);
    await page.screenshot({ path });
  }
  await page.emulateMedia({ colorScheme: null });
  await answerDialog('showOpenDialog', project);
  await adding.getByRole('button', { name: 'Choose folder…' }).click();
  await expect(adding).toBeHidden();

  await expect(page.getByRole('heading', { name: 'project' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'How far the files are' })).toHaveText('2 checked');
  // The wall says it all, so nothing below it repeats that.
  await expect(page.getByRole('main').locator('.linie-status')).toBeHidden();
  const detail = page.getByRole('article', { name: 'Selected finding' });
  await expect(detail).toContainText('Decodes text and runs it as code');
  await expect(detail).toContainText(hostile);

  // Dismissing moves a finding out of the list, and undoing brings it back.
  await detail.getByLabel('Note').fill('Reviewed');
  await detail.getByRole('button', { name: 'Accept the risk' }).click();
  await expect(page.getByText('No findings here.')).toBeVisible();
  await page.getByLabel('Dismissed').check();
  await expect(detail).toContainText('Dismissed as an accepted risk: Reviewed');
  await detail.getByRole('button', { name: 'Show again' }).click();
  await page.getByLabel('Dismissed').uncheck();
  await expect(detail).toBeVisible();

  // Linux has no cheap way to watch folders, so there the button starts the check.
  await writeFile(join(project, 'other.js'), 'eval(input);\n');
  const checkNow = page.getByRole('button', { name: 'Scan: Checks only' });
  if (process.platform === 'linux') await checkNow.click();
  await expect(page.getByRole('button', { name: /^project/ })).toContainText('2 findings', {
    timeout: 20_000,
  });
  await page.getByRole('button', { name: 'Changes' }).click();
  const changes = page.getByRole('region', { name: 'Changes' });
  await expect(changes).toContainText('Runs text as code other.js:1');
  await expect(changes).toContainText('1 changed file');

  await page.getByRole('button', { name: 'Report' }).click();
  await expect(page.getByRole('heading', { name: 'Security scan of project' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Report' })).toContainText(hostile);
  const saved = join(scratch, 'report.html');
  await answerDialog('showSaveDialog', saved);
  await page.getByRole('button', { name: 'Save as' }).click();
  const formats = page.getByRole('menu', { name: 'Save as' });
  await expect(formats.getByRole('menuitem')).toHaveCount(6);
  if (process.env.LINIE_SCREENSHOTS) {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      const path = join(process.env.LINIE_SCREENSHOTS, `report-${colorScheme}.png`);
      await page.screenshot({ path });
    }
    await page.emulateMedia({ colorScheme: null });
  }
  // The keyboard works too: from the first to the last, and back out.
  await page.keyboard.press('ArrowUp');
  await expect(formats.getByRole('menuitem', { name: 'SARIF' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(formats).toBeHidden();
  await page.getByRole('button', { name: 'Save as' }).click();
  await formats.getByRole('menuitem', { name: 'Web page' }).click();
  await expect(page.getByText(`Saved to ${saved}`)).toBeVisible();
  expect(await readFile(saved, 'utf8')).toContain('Security scan of');

  // Other kinds of report say what they need when nobody has made them yet.
  const reports = page.getByRole('region', { name: 'Report' });
  await reports.getByRole('button', { name: 'Threat model' }).click();
  await expect(page.getByRole('heading', { name: /^Threat model/ })).toBeVisible();
  await reports.getByRole('button', { name: 'Save as' }).click();
  await expect(formats.getByRole('menuitem')).toHaveCount(5);
  await page.keyboard.press('Escape');

  if (process.env.LINIE_SCREENSHOTS) {
    await page.getByRole('button', { name: 'Findings', exact: true }).click();
    await expect(detail).toBeVisible();
    await page.screenshot({ path: join(process.env.LINIE_SCREENSHOTS, 'findings.png') });
  }
  expect(serverHits).toEqual([]);
});

test('hands out a work list, and leaves it to the user what to make of the answers', async () => {
  const reports = page.getByRole('region', { name: 'Report' });
  await page.getByRole('button', { name: 'Report', exact: true }).click();
  await reports.getByRole('button', { name: 'Work list' }).click();
  await expect(page.getByRole('heading', { name: /^Task 2:/ })).toBeVisible();
  const list = join(scratch, 'work.md');
  await answerDialog('showSaveDialog', list);
  await reports.getByRole('button', { name: 'Save as' }).click();
  await page.getByRole('menuitem', { name: 'Markdown' }).click();
  await expect(page.getByText(`Saved to ${list}`)).toBeVisible();

  // What an agent could write, with a try at more than text.
  const note = `Only tests <img src="${serverUrl}/note"> call it`;
  await writeFile(
    list,
    (await readFile(list, 'utf8'))
      .replace('answered by:', 'answered by: Agent')
      .replaceAll('outcome: open\nnote:', `outcome: not-a-problem\nnote: ${note}`),
  );
  await answerDialog('showOpenDialog', list);
  await reports.getByRole('button', { name: 'Read answers…' }).click();
  const answers = page.getByRole('region', { name: 'Answers in the work list' });
  await expect(answers).toContainText('2 answers in the work list');
  await expect(answers.getByRole('blockquote').first()).toHaveText(note);
  if (process.env.LINIE_SCREENSHOTS) {
    await page.screenshot({ path: join(process.env.LINIE_SCREENSHOTS, 'answers.png') });
  }

  // Keeping them dismisses only what the user picks.
  await expect(answers.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await answers.getByRole('checkbox').first().check();
  await answers.getByRole('button', { name: 'Keep answers and dismiss 1 finding' }).click();
  await expect(page.getByText('Kept 2 answers and dismissed 1 finding.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^project/ })).toContainText('1 finding');

  await page.getByRole('button', { name: 'Findings', exact: true }).click();
  const detail = page.getByRole('article', { name: 'Selected finding' });
  await expect(detail).toContainText('Not a problem, says Agent');
  await expect(detail).toContainText('Linie still finds it.');
  await expect(detail.getByLabel('Note')).toHaveValue(note);
  if (process.env.LINIE_SCREENSHOTS) {
    await page.screenshot({ path: join(process.env.LINIE_SCREENSHOTS, 'answered.png') });
  }
  await detail.getByRole('button', { name: 'Forget' }).click();
  await expect(detail).not.toContainText('says Agent');

  // The page can name a list, but not make up what one said.
  const refusal = await page.evaluate(async () => {
    const host = Reflect.get(globalThis, 'linieHost');
    const [{ corpus }] = await host.listCorpora();
    return host
      .keepAnswers(corpus.id, '0123456789abcdef', [])
      .catch((error: Error) => error.message);
  });
  expect(refusal).toContain('Read the work list again');

  await page.getByLabel('Dismissed').check();
  await expect(detail).toContainText(`Dismissed as not a problem: Agent: ${note}`);
  await detail.getByRole('button', { name: 'Forget' }).click();
  await detail.getByRole('button', { name: 'Show again' }).click();
  await page.getByLabel('Dismissed').uncheck();
  await expect(page.getByRole('button', { name: /^project/ })).toContainText('2 findings');
  await expect(detail).not.toContainText('says Agent');
  expect(serverHits).toEqual([]);
});

test('lets only content be selected, not the app around it', async () => {
  await page.getByRole('button', { name: 'Findings', exact: true }).click();
  const detail = page.getByRole('article', { name: 'Selected finding' });
  await expect(detail).toBeVisible();
  /** Drag from one place to another, as with a mouse that slips, and read what that selects. */
  const drag = async (from: Locator, to: Locator) => {
    await page.evaluate(() => getSelection()?.empty());
    const start = await from.boundingBox();
    const end = await to.boundingBox();
    if (!start || !end) throw new Error('Nothing to drag over');
    await page.mouse.move(start.x + 1, start.y + 1);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width - 1, end.y + end.height - 1, { steps: 5 });
    await page.mouse.up();
    return page.evaluate(() => getSelection()?.toString() ?? '');
  };

  const files = page.getByRole('list', { name: 'How far the files are' });
  expect(await drag(files, page.getByText('At least'))).toBe('');
  const evidence = detail.locator('pre');
  expect(await drag(evidence, evidence)).toContain('eval(');

  // Selecting everything takes the content and leaves the buttons, also those in the middle of it.
  await page.evaluate(() => document.execCommand('selectAll'));
  const all = await page.evaluate(() => getSelection()?.toString() ?? '');
  expect(all).toContain(await detail.getByRole('heading').innerText());
  expect(all).toContain(project);
  for (const name of ['At least', '2 checked', 'Remove', 'Settings', 'Accept the risk']) {
    expect(all).not.toContain(name);
  }
  // The text of a list to choose from is never in the result, but could still light up.
  await expect(page.getByLabel('At least')).toHaveCSS('user-select', 'none');
  await page.evaluate(() => getSelection()?.empty());

  // A text box is not content, but what is typed in it can be.
  const note = detail.getByLabel('Note');
  await note.fill('word');
  await note.dblclick({ position: { x: 20, y: 12 } });
  expect(
    await note.evaluate((box: HTMLInputElement) => [box.selectionStart, box.selectionEnd]),
  ).toEqual([0, 4]);
  await note.fill('');
});

test('explains why a project without a usable lockfile cannot be checked', async () => {
  const lockfile = join(scratch, 'package-lock.json');
  await writeFile(lockfile, '{"lockfileVersion":1,"dependencies":{}}');
  await answerDialog('showOpenDialog', lockfile);
  await page.getByRole('button', { name: 'Add…' }).click();
  await page.getByRole('button', { name: 'Choose lockfile…' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  const failure = page.getByRole('main').getByRole('alert');
  await expect(failure).toContainText('This lockfile is from npm 6 or older');
  // Before the first check, every tab says why it is empty.
  await expect(page.getByRole('button', { name: 'Packages', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('main').getByText('Not checked yet')).toBeVisible();
  await page.getByRole('button', { name: 'Settings…' }).click();
  await page.getByRole('tab', { name: 'Network' }).click();
  await expect(page.getByText('None so far.')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
});

test('keeps settings, and leads to them when a model is needed', async () => {
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const daily = dialog.getByLabel('Check npm packages and websites again every day');
  const open = () => page.getByRole('button', { name: 'Settings…' }).click();
  const picture = async (name: string) => {
    const folder = process.env.LINIE_SCREENSHOTS;
    if (folder) await page.screenshot({ path: join(folder, `settings-${name}.png`) });
  };
  await page.getByRole('button', { name: /^project/ }).click();
  await open();
  await expect(daily).toBeChecked();
  await picture('general');
  await daily.uncheck();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await open();
  await expect(daily).not.toBeChecked();

  // The tabs follow the arrow keys, like any others.
  await dialog.getByRole('tab', { name: 'General' }).press('ArrowLeft');
  await expect(dialog.getByRole('tab', { name: 'Network' })).toBeFocused();
  await expect(dialog.getByText('None so far.')).toBeVisible();
  await picture('network');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();

  // Without a model, the button does what works without one. The rest leads here, and is remembered.
  await page.getByRole('button', { name: 'Choose a scan' }).click();
  await page.getByRole('menuitemradio', { name: /^Project/ }).click();
  await expect(dialog.getByRole('tab', { name: 'AI' })).toHaveAttribute('aria-selected', 'true');
  await dialog.getByRole('radio', { name: /Overnight/ }).check();
  // Only models that are here are in the tab. The others are a dialog away.
  const addModel = dialog.getByRole('button', { name: 'Add model…' });
  await expect(addModel).toBeEnabled({ timeout: 25_000 });
  await picture('ai');
  await addModel.click();
  const adding = page.getByRole('dialog', { name: 'Add a model' });
  const search = adding.getByRole('searchbox', { name: 'Search' });
  await expect(search).toBeFocused();
  const offered = adding.getByRole('button', { name: /^Download / });
  expect(await offered.count()).toBeGreaterThan(5);
  await picture('add-model');
  await search.fill('no model is called this');
  await expect(adding.getByRole('status')).toContainText('No model matches');
  await expect(offered).toHaveCount(0);
  // The first Escape only empties the field, as in any search.
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(adding).toBeHidden();
  await expect(dialog).toBeVisible();

  // A download is too large for a test, so send what one would report. It shows up although
  // this window did not start it, as after the window was closed or reloaded.
  const send = (event: object) =>
    app.evaluate(
      ({ BrowserWindow }, message) =>
        BrowserWindow.getAllWindows()[0]?.webContents.send('host:event', message),
      event,
    );
  const modelId = await page.evaluate(async () => {
    const answer = await Reflect.get(globalThis, 'linieHost').manageModels({ action: 'list' });
    return answer.value.find((model: { state: string }) => model.state === 'offered')?.id;
  });
  if (modelId) {
    const transfer = {
      phase: 'downloading',
      bytesDone: 8_379_024_123,
      bytesTotal: 16_500_000_000,
      percent: 50.8,
    };
    await send({ type: 'models', change: { kind: 'progress', id: modelId, transfer } });
    const bar = dialog.getByRole('progressbar');
    await expect(bar).toHaveAttribute('value', '50.8');
    await expect(dialog.getByText('7.8 GB of 15 GB, 50%')).toBeVisible();
    await expect(page.getByText('Model: 8.4 GB of 16.5 GB')).toBeAttached();
    await picture('download');
    // It ended. The app knows of no such download, so nothing of it is left.
    await send({ type: 'models', change: { kind: 'models' } });
    await expect(bar).toBeHidden();
  }

  // Quick changes must not undo each other. These come faster than one is saved.
  await dialog.evaluate((element) => {
    for (const choice of [0, 2, 1]) element.querySelectorAll('input')[choice]?.click();
  });
  await expect(dialog.getByRole('radio', { name: /Overnight/ })).toBeChecked();
  await dialog.getByRole('button', { name: 'Done' }).click();
  const read = async () =>
    JSON.parse(await readFile(join(scratch, 'home', 'settings.json'), 'utf8'));
  const saved = {
    ...{ model: null, modelName: null, elsewhere: null, github: null, git: null },
    ...{ reviewWhen: 'overnight', recheckDaily: false, scanners: {} },
    useGezel: false,
    ...{ checkWording: true, reviewWording: false, reviewPictures: false, privateNames: [] },
  };
  await expect.poll(read).toEqual(saved);

  // The name of the model in use stays in view, and does not change which tab opens first.
  const choose = async (changes: object) => {
    await page.evaluate(
      (data) => Reflect.get(globalThis, 'linieHost').changeSettings(data),
      changes,
    );
    await send({ type: 'models', change: { kind: 'models' } });
  };
  const settings = page.getByRole('button', { name: 'Settings…' });
  await choose({ model: 'm', modelName: 'Model M (4B)', reviewWhen: 'never' });
  await expect(settings).toContainText('Model: Model M (4B)');
  await picture('model-name');
  await open();
  await expect(dialog.getByRole('tab', { name: 'General' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.keyboard.press('Escape');
  await choose({ model: null });
  await expect(settings).not.toContainText('Model');
});

test('shows in the title bar what AI holds in memory', async () => {
  const bar = page.getByRole('banner');
  const pill = bar.getByRole('button', { name: /^AI: / });
  const choose = async (model: string | null) => {
    await page.evaluate(
      (id) => Reflect.get(globalThis, 'linieHost').changeSettings({ model: id }),
      model,
    );
    await page.reload();
  };
  // A model is too large for a test, so answer what Gezel would.
  const answer = (activity: object) =>
    app.evaluate(({ ipcMain }, value) => {
      ipcMain.removeHandler('model:activity');
      ipcMain.handle('model:activity', () => ({ ok: true, value }));
    }, activity);
  const nothing = { models: [], memory: null };

  // Without a model there is no AI to show anything about.
  await answer(nothing);
  await page.reload();
  await page.waitForTimeout(500);
  await expect(pill).toBeHidden();
  await choose('m');
  await expect(pill).toHaveAccessibleName('AI: no model in memory');

  // What other programs use is there before a model is.
  const gigabyte = 1024 ** 3;
  const others = { kind: 'vram', aiBytes: 0, approximate: false, otherBytes: 9 * gigabyte };
  await answer({ models: [], memory: { ...others, totalBytes: 24 * gigabyte } });
  const idle = 'AI: no model in memory, and everything else uses 9.0 GB of 24 GB';
  await expect(pill).toHaveAccessibleName(idle, { timeout: 15_000 });
  const model = { waiting: 0, unloadsAt: null };
  await answer({
    models: [
      {
        ...model,
        id: 'llama-cpp:m',
        name: 'Model M (4B)',
        state: 'working',
        running: 3,
        waiting: 2,
        slots: 4,
        reservedBytes: 6 * gigabyte,
      },
      {
        ...model,
        id: 'llama-cpp:n',
        name: 'Model N (1B)',
        state: 'idle',
        running: 0,
        slots: 1,
        reservedBytes: 2 * gigabyte,
        unloadsAt: Date.now() + 4.5 * 60_000,
      },
    ],
    memory: {
      kind: 'unified',
      aiBytes: 8 * gigabyte,
      approximate: true,
      otherBytes: 9 * gigabyte,
      totalBytes: 24 * gigabyte,
    },
  });
  // While nothing happens, the pill looks only every five seconds. It names what
  // everything else holds too, so the share of AI reads in context.
  const name = 'AI: working, using about 8.0 GB of 24 GB, and everything else 9.0 GB';
  await expect(pill).toHaveAccessibleName(name, { timeout: 15_000 });
  await pill.click();
  const panel = bar.getByRole('region', { name: 'AI in this app' });
  await expect(panel).toContainText('Working on 3 requests, up to 4 at once, 2 waiting');
  await expect(panel).toContainText('Ready, one at a time, unloads in about 4 min');
  const { right, top } = await panel.evaluate((element) => element.getBoundingClientRect());
  expect(right).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
  expect(top).toBeGreaterThanOrEqual(0);
  for (const colorScheme of process.env.LINIE_SCREENSHOTS ? (['light', 'dark'] as const) : []) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(400);
    const path = join(process.env.LINIE_SCREENSHOTS as string, `engine-${colorScheme}.png`);
    await page.screenshot({ path });
  }
  await page.emulateMedia({ colorScheme: null });
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(pill).toBeFocused();

  // A model that was let go can stay in memory for a while.
  await choose(null);
  await expect(pill).toBeVisible();
  await answer(nothing);
  await expect(pill).toBeHidden();
});

test('has help that can be read, followed and searched', async () => {
  const open = page.getByRole('button', { name: 'Help', exact: true });
  const help = page.getByRole('region', { name: 'Help' });
  const list = help.getByRole('region', { name: 'Articles' });
  const article = help.getByRole('region', { name: 'Article', exact: true });
  const chosen = list.locator('[aria-current="true"]');
  const title = article.getByRole('heading', { level: 2 }).first();
  const picture = async (name: string) => {
    const folder = process.env.LINIE_SCREENSHOTS;
    for (const colorScheme of folder ? (['light', 'dark'] as const) : []) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: join(folder as string, `help-${name}-${colorScheme}.png`) });
    }
    await page.emulateMedia({ colorScheme: null });
  };
  await open.click();
  await expect(open).toHaveAttribute('aria-current', 'page');
  await expect(title).toHaveText('What Linie does');
  await expect(chosen).toContainText('What Linie does');
  await picture('welcome');
  // It starts where the search field does, and its list scrolls at the edge of the column.
  const search = page.getByRole('combobox', { name: 'Search everything' });
  const heading = help.getByRole('heading', { name: 'Help', exact: true });
  expect((await heading.boundingBox())?.x).toBe((await search.boundingBox())?.x);
  const gap = await list.evaluate((column) => {
    const scroller = column.querySelector('.gk-viewer-scroll') as Element;
    return column.getBoundingClientRect().right - scroller.getBoundingClientRect().right;
  });
  expect(gap).toBeLessThanOrEqual(1);

  await article.getByRole('link', { name: 'What Linie can access' }).click();
  await expect(title).toHaveText('What Linie can access');
  await expect(chosen).toBeInViewport();

  await help.getByRole('searchbox').fill('false alarm');
  await list.getByRole('button', { name: /^Dismissing a finding/ }).click();
  await expect(title).toHaveText('Dismissing a finding');
  await picture('search');

  // It opens again where it was left.
  await page.getByRole('button', { name: /^project/ }).click();
  await expect(help).toBeHidden();
  await open.click();
  await expect(title).toHaveText('Dismissing a finding');

  // In a narrow window, one part at a time.
  await page.setViewportSize({ width: 700, height: 600 });
  await expect(list).toBeHidden();
  await picture('narrow');
  await article.getByRole('button', { name: 'Articles' }).click();
  await expect(article).toBeHidden();
  await list.getByRole('button', { name: /^Findings from AI/ }).click();
  await expect(title).toHaveText('Findings from AI');
  await page.setViewportSize(SIZE);
  await expect(list).toBeVisible();
  expect(serverHits).toEqual([]);
});

test('explains the kind of weakness behind a finding', async () => {
  const reference = page.getByRole('region', { name: 'Security reference' });
  const article = reference.getByRole('region', { name: 'Article', exact: true });
  await page.getByRole('button', { name: 'Security reference' }).click();
  await expect(reference).toContainText('Version 9999.1.1');
  await expect(reference).toContainText('2 articles on weaknesses in software');
  // There is no key to check an update with yet, so Linie must not offer one.
  await expect(reference.getByRole('button', { name: /update/ })).toBeHidden();

  await page.getByRole('button', { name: /^project/ }).click();
  const detail = page.getByRole('article', { name: 'Selected finding' });
  await expect(detail).toContainText('(CWE-506)');
  await detail.getByRole('button', { name: 'CWE-506' }).click();
  await expect(article).toContainText('CWE-506: Embedded Malicious Code');
  // Who wrote it, and where, as the license asks. The address is text.
  await expect(article).toContainText('Terms of CWE · Copyright MITRE');
  await expect(article).toContainText('https://cwe.example/cwe-506');
  await expect(article).toContainText('the source (https://cwe.example/506)');
  await expect(article.locator('a[href^="http"]')).toHaveCount(0);
  await article.getByRole('link', { name: 'CWE-95' }).click();
  await expect(article).toContainText('CWE-95: Eval Injection');

  // Both catalogs remember their own article.
  await page.getByRole('button', { name: 'Help', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Help' })).toContainText('Findings from AI');
  await page.getByRole('button', { name: 'Security reference' }).click();
  await expect(article).toContainText('CWE-95: Eval Injection');
  expect(serverHits).toEqual([]);
});

test('shows every file with what is known about it', async () => {
  // A worker or style that the content policy stops would only show up here.
  const complaints: string[] = [];
  const listen = (message: { type(): string; text(): string }) => {
    if (message.type() !== 'log') complaints.push(message.text());
  };
  const fail = (error: Error) => complaints.push(error.message);
  page.on('console', listen);
  page.on('pageerror', fail);
  const lines = Array.from({ length: 200 }, (_, n) => `const line${n + 1} = ${n + 1};`);
  lines[1] = "const { exec } = require('child_process');";
  lines[149] = 'exec(`ls ${folder}`); // \u202e hidden';
  lines[9] = `const link = '${serverUrl}/link'; // <img src="${serverUrl}/code">`;
  await mkdir(join(project, 'src', 'deep'), { recursive: true });
  await writeFile(join(project, 'src', 'deep', 'long.js'), lines.join('\n'));
  await writeFile(join(project, 'readme.md'), '# Title\n\n<!-- a comment -->\n');
  await writeFile(join(project, 'data.bin'), Buffer.from([1, 0, 2]));
  await page.getByRole('button', { name: /^project/ }).click();
  await expect(page.getByRole('button', { name: 'Scan: Project' })).toBeVisible();
  // Linie also notices the new files by itself. When it starts to check them, the open list goes away.
  await expect(async () => {
    await page.getByRole('button', { name: 'Choose a scan' }).click({ timeout: 10_000 });
    await page.getByRole('menuitemradio', { name: /^Checks only/ }).click({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  const stages = page.getByRole('list', { name: 'How far the files are' });
  await expect(stages.getByRole('listitem')).toHaveText(['4 checked', '1 not text']);
  const widthOf = async (part: typeof stages) => (await part.boundingBox())?.width;
  const tabs = page.getByRole('navigation', { name: 'Views' });
  expect(await widthOf(page.locator('.linie-main .linie-wall'))).toBe(await widthOf(tabs));

  await page.getByRole('button', { name: 'Files', exact: true }).click();
  // The wall belongs to the findings.
  await expect(stages).toBeHidden();
  const tree = page.getByRole('tree', { name: 'Files' });
  const row = (name: string) => tree.getByRole('treeitem').filter({ hasText: name });
  await expect(tree.getByRole('treeitem')).toHaveCount(5);
  // A folder counts what is inside it.
  await expect(row('src').getByTitle('1 high or critical')).toBeVisible();
  await expect(row('data.bin').getByTitle('Not text, so only recorded')).toBeVisible();

  const show = page.getByLabel('Show', { exact: true });
  await show.selectOption('High or critical');
  await expect(row('long.js')).toBeVisible();
  await expect(row('readme.md')).toHaveCount(0);
  await show.selectOption('All files');
  await page.getByLabel('Search files').fill('READ');
  await expect(tree.getByRole('treeitem')).toHaveCount(1);
  await row('readme.md').click();
  const content = page.getByRole('region', { name: 'File content' });
  // The source, not the document that it makes.
  await expect(content).toContainText('<!-- a comment -->');
  await page.getByLabel('Search files').fill('');

  // The keyboard opens folders and files, and stays in the tree.
  await row('src').click();
  await tree.press('ArrowRight');
  await tree.press('ArrowRight');
  await tree.press('ArrowRight');
  await tree.press('Enter');
  await expect(page.getByRole('heading', { name: 'src/deep/long.js' })).toBeVisible();
  await expect(content).toContainText('const line1 = 1;');
  await expect(tree).toBeFocused();

  const about = page.getByRole('region', { name: 'About this file' });
  await expect(about).toContainText('No model has read this file.');
  // Its scroll bar is at the edge of the window.
  expect(
    await about.evaluate((pane) => innerWidth - pane.getBoundingClientRect().right),
  ).toBeLessThan(1);
  await expect(about).toContainText('200');
  await expect(about).toContainText('process');
  // Picking a finding scrolls to its line and points at it.
  await expect(content).not.toContainText('exec(');
  await about.getByRole('button', { name: /Hidden characters/ }).click();
  await expect(content).toContainText('exec(');
  await expect(content.locator('.linie-mark-selected')).toBeVisible();
  await expect(about.getByRole('article', { name: 'Selected finding' })).toContainText('unicode/');
  // The edge of the line has the color of the worst finding on it.
  const edge = content.locator('.linie-mark-edge.linie-mark-high');
  const onTop = await edge.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return document.elementFromPoint(x + width / 2, y + height / 2) === element;
  });
  expect(onTop).toBe(true);
  // Clicking the line goes through the findings on it.
  await content.getByText('exec(').click();
  await expect(about.getByRole('article', { name: 'Selected finding' })).toContainText('weakness/');

  const bar = page.getByRole('separator').first();
  const before = Number(await bar.getAttribute('aria-valuenow'));
  const box = (await bar.boundingBox()) as { x: number; y: number };
  await page.mouse.move(box.x + 4, box.y + 50);
  await page.mouse.down();
  await page.mouse.move(box.x + 104, box.y + 50);
  await page.mouse.up();
  expect(Number(await bar.getAttribute('aria-valuenow'))).toBeGreaterThan(before + 5);
  for (const colorScheme of process.env.LINIE_SCREENSHOTS ? (['light', 'dark'] as const) : []) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(200);
    const path = join(process.env.LINIE_SCREENSHOTS as string, `files-${colorScheme}.png`);
    await page.screenshot({ path });
  }
  await page.emulateMedia({ colorScheme: null });

  // Findings use the same view of the file.
  await page.getByRole('button', { name: 'Findings', exact: true }).click();
  await page.getByRole('button', { name: /Hidden characters.*long\.js/ }).click();
  await expect(content).toContainText('exec(');
  if (process.env.LINIE_SCREENSHOTS) {
    await page.screenshot({ path: join(process.env.LINIE_SCREENSHOTS, 'findings-view.png') });
  }

  // Starting over forgets what was found until a scan works it out again. Linie asks first.
  const asked = page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const ask = globalThis.confirm;
        globalThis.confirm = (question) => {
          globalThis.confirm = ask;
          resolve(String(question));
          return true;
        };
      }),
  );
  await page.getByRole('button', { name: 'Choose a scan' }).click();
  await page.getByRole('menuitem', { name: /^Discard previous scan results/ }).click();
  expect(await asked).toContain('Other projects with the same files lose those results too.');
  await expect(stages.getByRole('listitem')).toHaveText(['5 not checked yet']);
  await expect(page.getByText('No findings here.')).toBeVisible();
  // It is not a way to scan, so the button keeps the last one.
  await page.getByRole('button', { name: 'Scan: Checks only' }).click();
  await expect(stages.getByRole('listitem')).toHaveText(['4 checked', '1 not text']);
  page.off('console', listen);
  page.off('pageerror', fail);
  expect(complaints).toEqual([]);
  expect(serverHits).toEqual([]);
});

test('looks inside a release file', async () => {
  const file = join(scratch, 'release.gz');
  await writeFile(file, gzipSync('eval(atob(x))'));
  await answerDialog('showOpenDialog', file);
  await page.getByRole('button', { name: 'Add…' }).click();
  await page.getByRole('button', { name: 'Choose file…' }).click();
  await expect(page.getByRole('heading', { name: 'release.gz' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'How far the files are' })).toHaveText('1 checked');
});

test('goes home, and finds things from the title bar', async () => {
  const home = page.getByRole('region', { name: 'Home' });
  const button = page.getByRole('button', { name: 'Home' });
  await button.click();
  await expect(home.getByRole('heading')).toHaveText(/^\d+ open findings$/);
  await expect(home.getByRole('button', { name: /^project/ })).toContainText('high');
  await expect(button).toHaveAttribute('aria-current', 'page');
  const picture = async (name: string) => {
    for (const colorScheme of process.env.LINIE_SCREENSHOTS ? (['light', 'dark'] as const) : []) {
      await page.emulateMedia({ colorScheme });
      const path = join(process.env.LINIE_SCREENSHOTS as string, `${name}-${colorScheme}.png`);
      await page.screenshot({ path });
    }
    await page.emulateMedia({ colorScheme: null });
  };
  await picture('home');

  const search = page.getByRole('combobox', { name: 'Search everything' });
  const hits = page.getByRole('listbox', { name: 'Search results' });
  await page.keyboard.press('Control+K');
  await expect(search).toBeFocused();
  await search.fill('long');
  await expect(hits.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await picture('search');
  // The file comes last, so going up from the first leads to it.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(hits).toBeHidden();
  await expect(page.getByRole('heading', { name: 'src/deep/long.js' })).toBeVisible();
  // Its folders are open, and the tree shows it.
  await expect(page.getByRole('treeitem', { name: 'long.js' })).toBeInViewport();

  await search.fill('hidden long');
  await hits.getByRole('option', { name: /Hidden characters/ }).click();
  await expect(page.getByRole('article', { name: 'Selected finding' })).toContainText('unicode/');

  await search.fill('no such thing');
  await expect(hits).toHaveText('Nothing found');
  await page.keyboard.press('Escape');
  await expect(hits).toBeHidden();
  await search.fill('project');
  await hits.getByRole('option').first().click();
  const heading = page.getByRole('heading', { name: 'project', exact: true });
  await expect(heading).toBeVisible();
  // The search field starts where the page does.
  expect((await search.boundingBox())?.x).toBe((await heading.boundingBox())?.x);
});

test('reads a website only after the user agrees to the address', async () => {
  const hits: string[] = [];
  const website = createServer((request, response) => {
    hits.push(`${request.method} ${request.url}`);
    response.setHeader('content-type', 'text/html');
    response.statusCode = request.url === '/' ? 200 : 404;
    response.end('<h1>Hello</h1>');
  });
  await new Promise<void>((done) => website.listen(0, '127.0.0.1', done));
  const host = `127.0.0.1:${(website.address() as AddressInfo).port}`;
  const answerQuestion = (response: number) =>
    app.evaluate(({ dialog }, answer) => {
      Object.assign(dialog, {
        showMessageBox: async (_window: unknown, question: { message: string }) => {
          Reflect.set(globalThis, 'lastQuestion', question.message);
          return { response: answer };
        },
      });
    }, response);
  try {
    const open = page.getByRole('button', { name: 'Add…' });
    const adding = page.getByRole('dialog');
    await open.click();
    await page.getByLabel('Address').fill('ftp://example.com');
    await page.getByRole('button', { name: 'Read site…' }).click();
    // The reason has to be in the dialog, as that covers the rest of the window.
    await expect(adding.getByRole('alert')).toContainText('is not the address of a website');
    await page.keyboard.press('Escape');
    await expect(adding).toBeHidden();
    await open.click();
    await expect(adding.getByRole('alert')).toBeHidden();
    await adding.getByRole('button', { name: 'Cancel' }).click();
    await expect(adding).toBeHidden();

    await open.click();
    await page.getByLabel('Address').fill(`http://${host}`);
    await answerQuestion(1);
    await page.getByRole('button', { name: 'Read site…' }).click();
    await expect
      .poll(() => app.evaluate(() => Reflect.get(globalThis, 'lastQuestion')))
      .toBe(`Let Linie read ${host}?`);
    expect(hits).toEqual([]);
    // Saying no leads back to the dialog, with the address still there to correct.
    await expect(page.getByLabel('Address')).toHaveValue(`http://${host}`);

    await answerQuestion(0);
    await page.getByRole('button', { name: 'Read site…' }).click();
    await expect(page.getByRole('heading', { name: host })).toBeVisible();
    await expect(page.getByRole('list', { name: 'How far the files are' })).toHaveText('2 checked');
    expect(hits).toContain('GET /');
    expect(hits.every((hit) => hit.startsWith('GET '))).toBe(true);
  } finally {
    website.close();
  }
});

test('investigates a project with files the user attaches', async () => {
  const access = join(scratch, 'access.log');
  const errors = join(scratch, 'error.log');
  await writeFile(access, '10.0.0.1 GET /admin?debug=1 200\n10.0.0.1 GET /export 200\n');
  await writeFile(errors, 'TypeError: x is not a function\n');
  const send = (event: object) =>
    app.evaluate(
      ({ BrowserWindow }, message) =>
        BrowserWindow.getAllWindows()[0]?.webContents.send('host:event', message),
      event,
    );
  const chooseModel = async (model: string | null) => {
    await page.evaluate(
      (id) => Reflect.get(globalThis, 'linieHost').changeSettings({ model: id }),
      model,
    );
    await send({ type: 'models', change: { kind: 'models' } });
  };
  const answerQuestion = (response: number) =>
    app.evaluate(({ dialog }, answer) => {
      Reflect.set(globalThis, 'lastQuestion', null);
      Object.assign(dialog, {
        showMessageBox: async (_window: unknown, question: { message: string }) => {
          Reflect.set(globalThis, 'lastQuestion', question.message);
          return { response: answer };
        },
      });
    }, response);
  const lastQuestion = () => app.evaluate(() => Reflect.get(globalThis, 'lastQuestion'));
  /** Drop files from the disk on the message box, as a person would from a file manager. */
  const drop = async (paths: string[]) => {
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.id = 'e2e-files';
      input.hidden = true;
      document.body.append(input);
    });
    await page.setInputFiles('#e2e-files', paths);
    await page.evaluate(() => {
      const input = document.getElementById('e2e-files') as HTMLInputElement;
      const carried = new DataTransfer();
      for (const file of input.files ?? []) carried.items.add(file);
      input.remove();
      const form = document.querySelector('.linie-investigate form.gk-chat-composer');
      for (const type of ['dragover', 'drop']) {
        form?.dispatchEvent(
          new DragEvent(type, { dataTransfer: carried, bubbles: true, cancelable: true }),
        );
      }
    });
  };

  await page.getByRole('button', { name: /^project/ }).click();
  const views = page.getByRole('navigation', { name: 'Views' });
  await views.getByRole('button', { name: 'Investigate', exact: true }).click();
  const tab = page.getByRole('region', { name: 'Investigate' });
  await expect(tab.getByText('Investigating needs a model.')).toBeVisible();
  await expect(tab.getByText('Choose a model in the AI settings first.')).toBeVisible();
  await expect(tab.getByRole('button', { name: 'Write a remediation report' })).toBeVisible();

  await chooseModel('m');
  await expect(tab.getByText('Investigating needs a model.')).toBeHidden();
  const waiting = tab.getByRole('list', { name: 'Attached' });

  // Attaching by the dialog starts the conversation.
  await answerDialog('showOpenDialog', access);
  await tab.getByRole('button', { name: 'Attach files…' }).click();
  await expect(waiting).toContainText('access.log');
  await expect(waiting).toContainText('2 lines');

  // A drop names files the page could not, so the app asks, and attaches only what the user agrees to.
  await answerQuestion(1);
  await drop([errors]);
  await expect.poll(lastQuestion).toBe('Attach this file?');
  await expect(waiting.getByRole('listitem')).toHaveCount(1);
  await answerQuestion(0);
  await drop([errors]);
  await expect(waiting).toContainText('error.log');
  await expect(waiting.getByRole('listitem')).toHaveCount(2);

  // Files that the page made up have no place on the disk, so nothing is asked or attached.
  await answerQuestion(0);
  const made = await page.evaluate(async () => {
    const select = document.querySelector('.linie-investigate select') as HTMLSelectElement;
    const file = new File(['made up'], 'made.log');
    return Reflect.get(globalThis, 'linieHost').attachDroppedFiles(select.value, [file]);
  });
  expect(made).toEqual([]);
  expect(await lastQuestion()).toBeNull();

  await tab.getByRole('button', { name: /^Attachments/ }).click();
  const table = tab.getByRole('table');
  await expect(table).toContainText('access.log');
  await expect(table).toContainText('goes with the next message');
  await waiting.getByRole('button', { name: 'Remove error.log' }).click();
  await expect(waiting.getByRole('listitem')).toHaveCount(1);
  await expect(table).not.toContainText('error.log');

  // A finding leads to a new conversation about it, with the question written but not sent.
  await views.getByRole('button', { name: 'Findings', exact: true }).click();
  await page
    .getByRole('article', { name: 'Selected finding' })
    .getByRole('button', { name: 'Investigate with AI…' })
    .click();
  await expect(tab).toBeVisible();
  await expect(tab.getByText(/^About the finding “/)).toBeVisible();
  await expect(tab.getByLabel(/^Ask about this project/)).toHaveValue(/Is this finding real/);
  await expect(waiting).toBeHidden();
  // The first conversation is still there, with its file.
  await tab
    .getByRole('combobox', { name: 'Conversation' })
    .selectOption({ label: 'New investigation' });
  await expect(waiting).toContainText('access.log');
  await expect(tab.getByLabel(/^Ask about this project/)).toHaveValue('');

  if (process.env.LINIE_SCREENSHOTS) {
    await page.screenshot({ path: join(process.env.LINIE_SCREENSHOTS, 'investigate.png') });
  }
  await chooseModel(null);
  expect(serverHits).toEqual([]);
});

test('shows what the model thinks, its tool calls and its answer, in the order they came', async () => {
  const send = (event: object) =>
    app.evaluate(
      ({ BrowserWindow }, message) =>
        BrowserWindow.getAllWindows()[0]?.webContents.send('host:event', message),
      event,
    );
  await page.evaluate(() => Reflect.get(globalThis, 'linieHost').changeSettings({ model: 'm' }));
  await send({ type: 'models', change: { kind: 'models' } });
  // No model runs here, so the test answers in the engine's place, and puts the engine back after.
  await app.evaluate(({ ipcMain }) => {
    const handlers = Reflect.get(ipcMain, '_invokeHandlers') as Map<string, unknown>;
    Reflect.set(globalThis, 'engineAsks', handlers.get('investigation:ask'));
    ipcMain.removeHandler('investigation:ask');
    ipcMain.handle('investigation:ask', (_event, id: string) => {
      Reflect.set(globalThis, 'asked', id);
      return { ok: true, value: 'turn-e2e' };
    });
  });
  try {
    const tab = page.getByRole('region', { name: 'Investigate' });
    const message = tab.getByLabel(/^Ask about this project/);
    await message.fill('Who can export data?');
    await message.press('Enter');
    const asked = () => app.evaluate(() => Reflect.get(globalThis, 'asked') as string | undefined);
    await expect.poll(asked).toBeTruthy();
    const investigationId = (await asked()) as string;
    const happen = (event: object) => send({ type: 'investigation', investigationId, event });

    const turnId = 'turn-e2e';
    const record = {
      id: turnId,
      question: 'Who can export data?',
      attachments: [],
      answer: '',
      status: 'answering',
      error: null,
      steps: [],
      parts: [],
      issues: [],
      notes: [],
      sections: [],
      finish: null,
      tokens: null,
      window: null,
      model: 'm',
      snapshotId: 1,
      startedAt: Date.now(),
      endedAt: null,
    };
    const grep = {
      callId: 'c1',
      tool: 'grep',
      input: '{"pattern":"exportAll"}',
      summary: 'Searched for exportAll: 2 lines',
      state: 'done',
      durationMs: 12,
      resultChars: 180,
      cut: false,
    };
    const read = {
      ...grep,
      callId: 'c2',
      tool: 'read_lines',
      input: '{"path":"src/routes.js"}',
      summary: 'Read src/routes.js from line 1',
    };
    const note = {
      ...grep,
      callId: 'c3',
      tool: 'note',
      input: JSON.stringify({ text: 'exportAll checks no session.', paths: ['src/routes.js'] }),
      summary: 'Took a note',
      state: 'failed',
      resultChars: 120,
      error: 'The arguments do not fit: text has 812 characters, and at most 500 fit.',
    };
    await happen({ type: 'turn', turn: record });
    await happen({
      type: 'reasoning',
      turnId,
      text: 'The log shows GET /export from one address.\nFind the route that serves it.',
    });
    const answer = tab.locator('.gk-chat-answer').last();
    const thinking = answer.locator('.gk-chat-thinking').first();
    await expect(thinking).toContainText('Thinking…');
    await expect(thinking).toContainText('Find the route that serves it.');
    if (process.env.LINIE_SCREENSHOTS) {
      await page.screenshot({
        path: join(process.env.LINIE_SCREENSHOTS, 'investigate-thinking.png'),
      });
    }

    await happen({ type: 'text', turnId, text: 'Let me look at the export route.' });
    await happen({
      type: 'step',
      turnId,
      step: { ...grep, state: 'running', durationMs: null, resultChars: null },
    });
    await expect(answer).toContainText('Searched for exportAll');
    await happen({ type: 'step', turnId, step: grep });
    await happen({ type: 'step', turnId, step: read });
    await happen({ type: 'step', turnId, step: note });
    await happen({ type: 'reasoning', turnId, text: 'Nothing checks the user before exportAll.' });
    await happen({ type: 'text', turnId, text: 'The **export** route is open to anyone.' });
    await happen({
      type: 'turn',
      turn: {
        ...record,
        status: 'done',
        answer: 'Let me look at the export route.The **export** route is open to anyone.',
        steps: [grep, read, note],
        parts: [
          {
            kind: 'reasoning',
            text: 'The log shows GET /export from one address.\nFind the route that serves it.',
          },
          { kind: 'text', text: 'Let me look at the export route.' },
          { kind: 'steps', callIds: ['c1', 'c2', 'c3'] },
          { kind: 'reasoning', text: 'Nothing checks the user before exportAll.' },
          { kind: 'text', text: 'The **export** route is open to anyone.' },
        ],
        finish: 'stop',
        endedAt: Date.now(),
      },
    });

    await expect(answer).toHaveAttribute('aria-busy', 'false');
    const order = await answer.evaluate((node) =>
      [...node.children].map((child) => child.className),
    );
    expect(order).toEqual([
      'gk-chat-speaker',
      'gk-chat-thinking',
      'gk-chat-part',
      'gk-chat-steps',
      'gk-chat-thinking',
      'gk-chat-part',
    ]);
    // Thoughts close once the answer is done, and open on request.
    await expect(answer.locator('.gk-chat-thinking summary').first()).toHaveText(
      'Thoughts 14 words',
    );
    await expect(answer.getByText('Find the route that serves it.')).toBeHidden();
    await answer.locator('.gk-chat-thinking summary').first().click();
    await expect(answer.getByText(/Find the route that serves it\./)).toBeVisible();
    // The tools it used are named, each once, without what they were given, and
    // the closed line says that one failed.
    const steps = answer.locator('.gk-chat-steps > details > summary');
    await expect(steps).toHaveText('Used 3 tools: Searched, Read files, Took notes 1 failed');
    await steps.click();
    // Opened, a failed call says why, and its arguments read by name.
    const failed = answer.locator('.gk-chat-step[data-state="error"]');
    await expect(failed.locator('.gk-chat-step-error')).toHaveText(note.error);
    await failed.locator('summary').click();
    await expect(failed.locator('.gk-chat-step-fields dt')).toHaveText(['Note', 'Files']);
    await expect(failed.locator('.gk-chat-step-fields dd').first()).toHaveText(
      'exportAll checks no session.',
    );
    // The answer says which model gave it, and the question when it was asked.
    await expect(answer.locator('.gk-chat-speaker')).toHaveText('m');
    await expect(tab.locator('.gk-chat-question time').last()).toHaveAttribute(
      'datetime',
      /^\d{4}-\d\d-\d\dT/,
    );
    // Words are drawn as Markdown, in which nothing can act.
    await expect(answer.locator('.gk-chat-part strong')).toHaveText('export');

    if (process.env.LINIE_SCREENSHOTS) {
      await tab
        .locator('.linie-chat-scroll')
        .evaluate((scroller) => scroller.scrollTo(0, scroller.scrollHeight));
      await page.screenshot({ path: join(process.env.LINIE_SCREENSHOTS, 'investigate-turn.png') });
    }

    // The report that the model wrote is saved from the same kind of list as any other.
    await app.evaluate(({ ipcMain }) => {
      type Handler = (event: unknown, ...args: string[]) => Promise<{ ok: true; value: object }>;
      const handlers = Reflect.get(ipcMain, '_invokeHandlers') as Map<string, Handler>;
      const get = handlers.get('investigation:get') as Handler;
      Reflect.set(
        globalThis,
        'engineReports',
        ['get', 'report', 'save-report'].map((name) => [
          `investigation:${name}`,
          handlers.get(`investigation:${name}`),
        ]),
      );
      handlers.set('investigation:get', async (event, id = '') => {
        const { value } = await get(event, id);
        return {
          ok: true,
          value: { ...value, report: { model: 'm', writtenAt: 1, sections: [] } },
        };
      });
      const reply = (value: unknown) => async () => ({ ok: true, value }) as never;
      handlers.set('investigation:report', reply('# Remediation report\n\nLock the route.\n'));
      handlers.set('investigation:save-report', (_event, _id, format) =>
        reply(`report.${format}`)(),
      );
    });
    await happen({ type: 'changed' });
    const side = tab.getByRole('complementary', { name: 'About this conversation' });
    await side.getByRole('button', { name: 'Report', exact: true }).click();
    await expect(side.getByRole('heading', { name: 'Remediation report' })).toBeVisible();
    await side.getByRole('button', { name: 'Save as' }).click();
    await expect(side.getByRole('menuitem')).toHaveCount(5);
    if (process.env.LINIE_SCREENSHOTS) {
      const path = join(process.env.LINIE_SCREENSHOTS, 'investigate-report.png');
      await page.screenshot({ path });
    }
    await side.getByRole('menuitem', { name: 'Word' }).click();
    await expect(side).toContainText('Saved to report.docx');
    await expect(side.getByRole('menu')).toBeHidden();
  } finally {
    await app.evaluate(({ ipcMain }) => {
      const handlers = Reflect.get(ipcMain, '_invokeHandlers') as Map<string, unknown>;
      handlers.set('investigation:ask', Reflect.get(globalThis, 'engineAsks'));
      const reports = Reflect.get(globalThis, 'engineReports') as [string, unknown][] | undefined;
      for (const [name, handler] of reports ?? []) handlers.set(name, handler);
    });
    await page.evaluate(() => Reflect.get(globalThis, 'linieHost').changeSettings({ model: null }));
  }
});

test('refuses malformed calls from the page', async () => {
  const results = await page.evaluate(async () => {
    const host = Reflect.get(globalThis, 'linieHost');
    const attempts: (() => Promise<unknown>)[] = [
      () => host.getResult({ path: 'C:/' }),
      () => host.getResult(),
      () => host.search(''),
      () => host.removeCorpus('x', 'extra'),
      () => host.saveReport('x', 'summary', 'exe'),
      () => host.saveReport('x', 'secrets', 'md'),
      () => host.readWorkList('x', 'C:/work.md'),
      () => host.keepAnswers('x', 'list', 'all'),
      () => host.decideFinding('x', 'y', { state: 'accepted', note: '', more: 1 }),
      () => host.askInvestigation('investigation-1', '', []),
      () => host.askInvestigation('investigation-1', 'x'.repeat(40_000), []),
      () => host.askInvestigation('../../etc', 'Why?', []),
      () => host.startInvestigation('x', { path: '/etc/passwd', finding: 'f' }),
      () => host.saveInvestigationReport('investigation-1', 'exe'),
      () => host.detachFiles('investigation-1', []),
      () => host.getResult('no-such-corpus'),
    ];
    return Promise.all(attempts.map((attempt) => attempt().catch((error) => error.message)));
  });
  const refused = results.slice(0, -1);
  for (const message of refused) expect(message).toContain('malformed IPC call');
  expect(results.at(-1)).toBe('There is no corpus named "no-such-corpus"');
});

test('isolates and sandboxes the page', async () => {
  const preferences = await app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    // Electron implements this method but leaves it out of its typings.
    const contents = window?.webContents as unknown as {
      getLastWebPreferences(): Record<string, unknown>;
    };
    return contents.getLastWebPreferences();
  });
  expect(preferences).toMatchObject({
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
  });

  const globals = await page.evaluate(() => ({
    require: typeof Reflect.get(globalThis, 'require'),
    process: typeof Reflect.get(globalThis, 'process'),
    ipcRenderer: typeof Reflect.get(globalThis, 'ipcRenderer'),
  }));
  expect(globals).toEqual({
    require: 'undefined',
    process: 'undefined',
    ipcRenderer: 'undefined',
  });
});

test('refuses inline script', async () => {
  const ran = await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'globalThis.inlineScriptRan = true';
    document.body.append(script);
    return Reflect.get(globalThis, 'inlineScriptRan') === true;
  });
  expect(ran).toBe(false);
});

test('reaches no server from the page', async () => {
  await page.evaluate(async (url) => {
    const settled = (element: HTMLElement) =>
      new Promise<void>((done) => {
        element.addEventListener('load', () => done());
        element.addEventListener('error', () => done());
        document.body.append(element);
      });
    const image = Object.assign(new Image(), { src: `${url}/image` });
    const script = Object.assign(document.createElement('script'), { src: `${url}/script` });
    // Inline styles are allowed, so they must not be a way out either.
    const style = document.createElement('style');
    style.textContent = `@import url(${url}/import); body { background: url(${url}/style) }
      @font-face { font-family: x; src: url(${url}/font) } h1 { font-family: x }`;
    document.head.append(style);
    document.body.style.borderImage = `url(${url}/attribute)`;
    document.body.getBoundingClientRect();
    await Promise.all([
      fetch(`${url}/fetch`).catch(() => undefined),
      settled(image),
      settled(script),
    ]);
  }, serverUrl);
  expect(serverHits).toEqual([]);

  // The content policy stopped those; this proves the session blocks them too.
  const sessionFetch = await app.evaluate(
    ({ session }, url) =>
      session.defaultSession.fetch(`${url}/session`).then(
        () => 'reached',
        () => 'blocked',
      ),
    serverUrl,
  );
  expect(sessionFetch).toBe('blocked');
  expect(serverHits).toEqual([]);
});

// Last, because Playwright keeps waiting for the navigation that Linie refuses.
test('refuses popups and navigation', async () => {
  const result = await app.evaluate(async ({ BrowserWindow }, url) => {
    const contents = BrowserWindow.getAllWindows()[0]?.webContents;
    if (!contents) throw new Error('No window');
    const refused = new Promise<boolean>((done) => {
      contents.once('will-frame-navigate', (event) => done(event.defaultPrevented));
    });
    const popup = await contents.executeJavaScript(`window.open('${url}/popup') === null`);
    await contents.executeJavaScript(`location.href = '${url}/navigate'; undefined`);
    return {
      popupRefused: popup,
      navigationRefused: await refused,
      stillThere: await contents.executeJavaScript(`document.querySelector('h1') !== null`),
      url: contents.getURL(),
      windows: BrowserWindow.getAllWindows().length,
    };
  }, serverUrl);
  expect(result).toEqual({
    popupRefused: true,
    navigationRefused: true,
    stillThere: true,
    url: 'app://linie/index.html',
    windows: 1,
  });
  expect(serverHits).toEqual([]);
});
