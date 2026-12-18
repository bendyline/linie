import { watch } from 'node:fs';
import { join } from 'node:path';
import { type AppInfo, HOST_CHANNELS } from '@bendyline/linie';
import { BrowserWindow, Menu, type Session, app, ipcMain, protocol, session } from 'electron';
import { assertTrustedCall } from './ipc-authority.js';
import { RENDERER_URL, isLocalUrl, isTrustedRendererUrl } from './renderer-origin.js';
import { serveRenderer } from './renderer-protocol.js';

const RENDERER_ROOT = join(import.meta.dirname, '..', 'renderer');
const PRELOAD = join(import.meta.dirname, '..', 'preload', 'preload.cjs');

// Both calls must run before the app is ready.
app.enableSandbox();
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true } },
]);

/** The page gets no browser permissions and no network, whatever its content asks for. */
function lockDownSession(target: Session): void {
  target.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  target.setPermissionCheckHandler(() => false);
  target.setDevicePermissionHandler(() => false);
  target.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isLocalUrl(details.url) });
  });
}

function registerIpc(): void {
  ipcMain.handle(HOST_CHANNELS.appInfo, (event, ...args: unknown[]): AppInfo => {
    assertTrustedCall(event, args, 0);
    return { name: 'Linie', version: app.getVersion() };
  });
}

// The default menu adds a Help entry that opens external websites.
function setMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' } as const] : []),
      { role: 'fileMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ]),
  );
}

async function openWindow(): Promise<void> {
  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 640,
    minHeight: 480,
    show: false,
    title: 'Linie',
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      // Chromium's spell checker downloads dictionaries from a Google server.
      spellcheck: false,
    },
  });
  window.once('ready-to-show', () => window.show());

  if (process.env.LINIE_DEV === '1' && !app.isPackaged) reloadOnRebuild(window);
  await window.loadURL(RENDERER_URL);
}

function reloadOnRebuild(window: BrowserWindow): void {
  let timer: NodeJS.Timeout | undefined;
  const watcher = watch(RENDERER_ROOT, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => window.webContents.reload(), 200);
  });
  window.once('closed', () => {
    clearTimeout(timer);
    watcher.close();
  });
}

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('will-frame-navigate', (event) => {
    if (!isTrustedRendererUrl(event.url)) event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    if (!isTrustedRendererUrl(event.url)) event.preventDefault();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) void openWindow();
});

void app.whenReady().then(async () => {
  lockDownSession(session.defaultSession);
  protocol.handle('app', (request) => serveRenderer(RENDERER_ROOT, request.url));
  registerIpc();
  setMenu();
  await openWindow();
});
