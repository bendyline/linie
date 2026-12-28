import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { type Browser, type Page, chromium } from '@playwright/test';

/** The app as `pnpm installer --unpacked` makes it, for each system and architecture. */
const UNPACKED: Record<string, string> = {
  'darwin-arm64': 'mac-arm64/Linie.app/Contents/MacOS/Linie',
  'win32-x64': 'win-unpacked/Linie.exe',
  'win32-arm64': 'win-arm64-unpacked/Linie.exe',
  'linux-x64': 'linux-unpacked/linie-desktop',
  'linux-arm64': 'linux-arm64-unpacked/linie-desktop',
};

/** `LINIE_INSTALLED` names the program of an installed app. */
export const program = resolve(
  process.env.LINIE_INSTALLED ??
    join(
      import.meta.dirname,
      '../dist/installers',
      UNPACKED[`${process.platform}-${process.arch}`] ?? '',
    ),
);
if (!existsSync(program)) throw new Error(`There is no Linie at ${program}`);

const isMac = process.platform === 'darwin';
export const resources = resolve(dirname(program), isMac ? '../Resources' : 'resources');
/** Where Electron keeps its fuses. */
export const electron = isMac
  ? resolve(program, '../../Frameworks/Electron Framework.framework/Electron Framework')
  : program;

export interface RunningApp {
  page: Page;
  /** Quits the app as a person would, and removes everything it wrote. */
  close(): Promise<void>;
}

/** The command lines of running programs that contain this. */
export function programsWith(text: string): string[] {
  const [command, ...args] =
    process.platform === 'win32'
      ? [
          'powershell',
          '-NoProfile',
          '-Command',
          'Get-CimInstance Win32_Process | ForEach-Object CommandLine',
        ]
      : ['ps', '-axww', '-o', 'command='];
  const lines = execFileSync(command as string, args, { encoding: 'utf8', maxBuffer: 2 ** 26 });
  return lines.split('\n').filter((line) => line.includes(text));
}

/** A folder for a test, with a home for Linie in it. */
export async function makeScratch(): Promise<{ scratch: string; home: string; project: string }> {
  const scratch = await mkdtemp(join(tmpdir(), 'linie-installed-'));
  const project = join(scratch, 'project');
  await mkdir(project);
  return { scratch, home: join(scratch, 'home'), project };
}

/**
 * Starts the app and looks at its window. Playwright's own way to start Electron needs the inspector
 * of Node, which is turned off in the installed app. A window can still be looked at as in Chrome.
 */
export async function start(scratch: string, home: string): Promise<RunningApp> {
  const child = spawn(
    program,
    ['--remote-debugging-port=0', `--user-data-dir=${join(scratch, 'profile')}`],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        LINIE_HOME: home,
        // Not the models of whoever runs this.
        GEZEL_HOME: join(scratch, 'gezel'),
      },
    },
  );
  let browser: Browser | undefined;
  let window: Page | undefined;
  const close = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const ended = once(child, 'exit');
      // Its last window ends the app, but not on a Mac. There this asks it to quit, while on Windows
      // it would end the app by force.
      await window?.close().catch(() => {});
      if (isMac || !window) child.kill();
      const force = setTimeout(() => child.kill('SIGKILL'), 30_000);
      await ended;
      clearTimeout(force);
    }
    await browser?.close().catch(() => {});
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  try {
    browser = await chromium.connectOverCDP(await addressOf(child));
    const context = browser.contexts()[0];
    window = context?.pages()[0] ?? (await context?.waitForEvent('page'));
    if (!window) throw new Error('Linie has no window');
    return { page: window, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Chromium says where it can be reached once it runs. */
function addressOf(child: ChildProcess): Promise<string> {
  return new Promise((done, fail) => {
    let output = '';
    const listen = (text: Buffer) => {
      output += text;
      const address = /DevTools listening on (ws:\S+)/.exec(output)?.[1];
      if (address) done(address);
    };
    child.stdout?.on('data', listen);
    child.stderr?.on('data', listen);
    child.once('error', fail);
    child.once('exit', (code) => fail(new Error(`Linie ended with ${code}:\n${output}`)));
    setTimeout(() => fail(new Error(`Linie did not start:\n${output}`)), 60_000).unref();
  });
}
