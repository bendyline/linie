import { type ChildProcess, type StdioOptions, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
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
const isWindows = process.platform === 'win32';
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
  const profile = join(scratch, 'profile');
  const child = launch(['--remote-debugging-port=0', `--user-data-dir=${profile}`], {
    ...process.env,
    LINIE_HOME: home,
    // Not the models of whoever runs this.
    GEZEL_HOME: join(scratch, 'gezel'),
  });
  // Playwright may not notice that the app has crashed. It then waits forever, also to close.
  const died = once(child, 'exit').then(([code]): never => {
    throw new Error(`Linie ended with ${code} before it had a window`);
  });
  died.catch(() => {});
  let browser: Browser | undefined;
  let window: Page | undefined;
  const close = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const ended = once(child, 'exit');
      // Its last window ends the app, but not on a Mac. There this asks it to quit, while on Windows
      // it would end the app by force.
      await window?.close().catch(() => {});
      if (isMac || !window) end(child);
      const force = setTimeout(() => end(child, 'SIGKILL'), 30_000);
      await ended;
      clearTimeout(force);
      await browser?.close().catch(() => {});
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  try {
    browser = await chromium.connectOverCDP(await addressOf(child, profile));
    const context = browser.contexts()[0];
    window = context?.pages()[0] ?? (await Promise.race([context?.waitForEvent('page'), died]));
    if (!window) throw new Error('Linie has no window');
    return { page: window, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/**
 * On Windows, starts the app as the Start menu does: with nowhere to write to. With a pipe, it would
 * not show what goes wrong only then. PowerShell stays until the app ends, and ends with its code.
 */
function launch(args: string[], env: NodeJS.ProcessEnv): ChildProcess {
  const stdio: StdioOptions = ['ignore', 'pipe', 'pipe'];
  if (!isWindows) return spawn(program, args, { stdio, env });
  const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;
  const list = args.map((argument) => quote(`"${argument}"`)).join(',');
  const script = `$app = Start-Process ${quote(program)} ${list} -PassThru
    $null = $app.Handle # Without this, there is no exit code.
    $app.WaitForExit()
    exit $app.ExitCode`;
  return spawn('powershell', ['-NoProfile', '-Command', script], { stdio, env });
}

/** On Windows, the app is a child of the PowerShell that started it. */
function end(child: ChildProcess, signal?: NodeJS.Signals): void {
  if (isWindows) spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  else child.kill(signal);
}

/** Chromium says where it can be reached once it runs, and also writes it to its profile. */
function addressOf(child: ChildProcess, profile: string): Promise<string> {
  return new Promise((done, fail) => {
    let output = '';
    if (isWindows) {
      const poll = setInterval(async () => {
        const file = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
        const [, port, path] = /^(\d+)\n(\/\S+)/.exec(file) ?? [];
        if (port) done(`ws://127.0.0.1:${port}${path}`);
        if (port || child.exitCode !== null) clearInterval(poll);
      }, 100);
      poll.unref();
    }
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
