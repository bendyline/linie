import { watch } from 'node:fs';
import { join } from 'node:path';
import { HOST_EVENT_CHANNEL } from '@bendyline/linie';
import {
  BrowserWindow,
  Menu,
  type Session,
  type TitleBarOverlay,
  app,
  nativeTheme,
  powerMonitor,
  protocol,
  session,
  shell,
} from 'electron';
import { EngineClient } from './engine-client.ts';
import { registerHostMethods } from './host-methods.ts';
import {
  RENDERER_URL,
  isBrowserLink,
  isLocalUrl,
  isTrustedRendererUrl,
} from './renderer-origin.ts';
import { serveRenderer } from './renderer-protocol.ts';

const RENDERER_ROOT = join(import.meta.dirname, '..', 'renderer');
const PRELOAD = join(import.meta.dirname, '..', 'preload', 'preload.cjs');
// Windows picks the best size from an .ico. A Mac takes the icon of the app bundle instead, which
// has to be made from icon-mac.png.
const ICON = join(
  import.meta.dirname,
  '..',
  '..',
  'assets',
  process.platform === 'win32' ? 'icon.ico' : 'icon.png',
);

const engine = new EngineClient({
  entry: join(import.meta.dirname, 'engine-host.js'),
  version: app.getVersion(),
  resources: app.isPackaged ? process.resourcesPath : null,
  onEvent: (event) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(HOST_EVENT_CHANNEL, event);
    }
  },
});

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

/** Unattended reviews wait while the computer runs on its battery. */
function watchPower(): void {
  const tell = (onBattery: boolean) => engine.call('setOnBattery', onBattery).catch(() => {});
  powerMonitor.on('on-battery', () => tell(true));
  powerMonitor.on('on-ac', () => tell(false));
  void tell(powerMonitor.isOnBatteryPower());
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

/**
 * The page draws the title bar, and the system its own buttons on top of it. On
 * Windows they have no background, so the bar shows through and is one color, even
 * while the page and the system disagree about dark mode. Elsewhere the colors are
 * those of `--linie-bar`, which only the page can read.
 */
function titleBarOverlay(): TitleBarOverlay {
  const bar = nativeTheme.shouldUseDarkColors ? '#183a47' : '#1d4e60';
  return {
    color: process.platform === 'win32' ? '#00000000' : bar,
    symbolColor: '#f3efe4',
    // One less than the bar, because rounding can make it stick out below.
    height: 39,
  };
}

async function openWindow(): Promise<void> {
  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 640,
    minHeight: 480,
    show: false,
    title: 'Linie',
    icon: ICON,
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarOverlay(),
    trafficLightPosition: { x: 14, y: 13 },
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
  contents.setWindowOpenHandler(({ url }) => {
    // A model's license on Hugging Face opens in the browser. Linie itself opens no other window.
    if (isTrustedRendererUrl(contents.getURL()) && isBrowserLink(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('will-frame-navigate', (event) => {
    if (!isTrustedRendererUrl(event.url)) event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    if (!isTrustedRendererUrl(event.url)) event.preventDefault();
  });
});

// A Mac keeps its buttons the same in light and dark.
if (process.platform !== 'darwin') {
  nativeTheme.on('updated', () => {
    for (const window of BrowserWindow.getAllWindows())
      window.setTitleBarOverlay(titleBarOverlay());
  });
}

let hasStopped = false;
app.on('will-quit', (event) => {
  if (hasStopped) return;
  event.preventDefault();
  void engine.stop().then(() => {
    hasStopped = true;
    app.quit();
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
  registerHostMethods(engine);
  watchPower();
  setMenu();
  await openWindow();
});
