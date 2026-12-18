import { mkdtemp, rm } from 'node:fs/promises';
import { type Server, createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { type ElectronApplication, type Page, _electron, expect, test } from '@playwright/test';

const desktopRoot = resolve(import.meta.dirname, '..');
// Outside Electron, the `electron` package exports the path to its executable.
const executablePath = createRequire(import.meta.url)('electron') as string;

let app: ElectronApplication;
let page: Page;
let profile: string;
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

  profile = await mkdtemp(join(tmpdir(), 'linie-e2e-'));
  app = await _electron.launch({
    executablePath,
    args: [desktopRoot, `--user-data-dir=${profile}`],
  });
  page = await app.firstWindow();
});

test.afterAll(async () => {
  await app?.close();
  server?.close();
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 5 });
});

test('opens the shell', async () => {
  await expect(page.getByRole('heading', { name: 'Linie' })).toBeVisible();
  await expect(page.getByText('Version 0.0.0')).toBeVisible();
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
    host: Object.keys(Reflect.get(globalThis, 'linieHost')),
  }));
  expect(globals).toEqual({ require: 'undefined', process: 'undefined', host: ['getAppInfo'] });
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
      heading: await contents.executeJavaScript(`document.querySelector('h1').textContent`),
      url: contents.getURL(),
      windows: BrowserWindow.getAllWindows().length,
    };
  }, serverUrl);
  expect(result).toEqual({
    popupRefused: true,
    navigationRefused: true,
    heading: 'Linie',
    url: 'app://linie/index.html',
    windows: 1,
  });
  expect(serverHits).toEqual([]);
});
