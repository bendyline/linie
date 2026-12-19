import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { type Server, createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { type ElectronApplication, type Page, _electron, expect, test } from '@playwright/test';

const desktopRoot = resolve(import.meta.dirname, '..');
// Outside Electron, the `electron` package exports the path to its executable.
const executablePath = createRequire(import.meta.url)('electron') as string;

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
  app = await _electron.launch({
    executablePath,
    args: [desktopRoot, `--user-data-dir=${join(scratch, 'profile')}`],
    env: { ...(process.env as Record<string, string>), LINIE_HOME: join(scratch, 'home') },
  });
  page = await app.firstWindow();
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

  await expect(page.getByRole('heading', { name: 'What should Linie check?' })).toBeVisible();
  if (process.env.LINIE_SCREENSHOTS) {
    await page.screenshot({ path: join(process.env.LINIE_SCREENSHOTS, 'add.png') });
  }
  await answerDialog('showOpenDialog', project);
  await page.getByRole('main').getByRole('button', { name: 'Add folder' }).click();

  await expect(page.getByRole('heading', { name: 'project' })).toBeVisible();
  await expect(page.getByText('Checked 2 of 2 files')).toBeVisible();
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
  if (process.platform === 'linux') await page.getByRole('button', { name: 'Check now' }).click();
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
  await page.getByRole('button', { name: 'Web page' }).click();
  await expect(page.getByText(`Saved to ${saved}`)).toBeVisible();
  expect(await readFile(saved, 'utf8')).toContain('Security scan of');

  await page.getByRole('button', { name: 'What Linie can access' }).click();
  await expect(page.getByRole('heading', { name: 'What Linie can access' })).toBeVisible();
  if (process.env.LINIE_SCREENSHOTS) {
    await page.getByRole('button', { name: /^project/ }).click();
    await expect(detail).toBeVisible();
    await page.screenshot({ path: join(process.env.LINIE_SCREENSHOTS, 'findings.png') });
  }
  expect(serverHits).toEqual([]);
});

test('explains why a project without a usable lockfile cannot be checked', async () => {
  const lockfile = join(scratch, 'package-lock.json');
  await writeFile(lockfile, '{"lockfileVersion":1,"dependencies":{}}');
  await answerDialog('showOpenDialog', lockfile);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Choose lockfile' }).click();
  await expect(page.getByRole('alert')).toContainText('This lockfile is from npm 6 or older');
  await page.getByRole('button', { name: 'What Linie can access' }).click();
  await expect(page.getByText('None so far.')).toBeVisible();
});

test('looks inside a release file', async () => {
  const file = join(scratch, 'release.gz');
  await writeFile(file, gzipSync('eval(atob(x))'));
  await answerDialog('showOpenDialog', file);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Choose file' }).click();
  await expect(page.getByRole('heading', { name: 'release.gz' })).toBeVisible();
  await expect(page.getByText('Checked 1 of 1 file')).toBeVisible();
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
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByLabel('Address').fill(`http://${host}`);
    await answerQuestion(1);
    await page.getByRole('button', { name: 'Read site' }).click();
    await expect
      .poll(() => app.evaluate(() => Reflect.get(globalThis, 'lastQuestion')))
      .toBe(`Let Linie read ${host}?`);
    expect(hits).toEqual([]);

    await answerQuestion(0);
    await page.getByRole('button', { name: 'Read site' }).click();
    await expect(page.getByRole('heading', { name: host })).toBeVisible();
    await expect(page.getByText('Checked 2 of 2 files')).toBeVisible();
    expect(hits).toContain('GET /');
    expect(hits.every((hit) => hit.startsWith('GET '))).toBe(true);
  } finally {
    website.close();
  }
});

test('refuses malformed calls from the page', async () => {
  const results = await page.evaluate(async () => {
    const host = Reflect.get(globalThis, 'linieHost');
    const attempts: (() => Promise<unknown>)[] = [
      () => host.getResult({ path: 'C:/' }),
      () => host.getResult(),
      () => host.removeCorpus('x', 'extra'),
      () => host.saveReport('x', 'exe'),
      () => host.decideFinding('x', 'y', { state: 'accepted', note: '', more: 1 }),
      () => host.getResult('no-such-corpus'),
    ];
    return Promise.all(attempts.map((attempt) => attempt().catch((error) => error.message)));
  });
  for (const message of results.slice(0, 5)) expect(message).toContain('malformed IPC call');
  expect(results[5]).toBe('There is no corpus named "no-such-corpus"');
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
