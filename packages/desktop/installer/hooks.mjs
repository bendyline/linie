// What Linie adds to the work of electron-builder, which calls these by name.
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { stageElectronNative } from '@bendyline/gezel-inference/packaging';
import { checkContents, writeLicenses } from './licenses.mjs';
import { findMissingRuntime, stageRuntime } from './vc-runtime.mjs';

const DIST = resolve(import.meta.dirname, '../dist');
/** How electron-builder numbers what Linie is built for. */
const ARCHITECTURES = { 1: 'x64', 3: 'arm64' };
const SYSTEMS = { darwin: 'mac', win32: 'win', linux: 'linux' };

/** The workflow sets this. Whatever a build on somebody's computer may go without is then an error. */
export const isRelease = process.env.LINIE_RELEASE === '1';

/** Puts the engines of models in place. Gezel says which files, and compares each with its hash. */
export async function beforePack({ electronPlatformName: platform, arch }) {
  const architecture = ARCHITECTURES[arch];
  await stageElectronNative({
    platform,
    arch: architecture,
    destination: join(DIST, 'engines', `${SYSTEMS[platform]}-${architecture}`),
    cache: join(DIST, 'engines/downloads'),
  });
  if (platform === 'win32') {
    await stageRuntime(architecture, join(DIST, 'vc-runtime', architecture), isRelease);
  }
}

/** Keeps the licenses of Electron and Chromium, which otherwise lie between the files of the app. */
export async function afterExtract(context) {
  const resources = await resourcesOf(context);
  const licenses = join(resources, 'licenses');
  await mkdir(licenses, { recursive: true });
  // On a Mac, electron-builder has moved them into the app by now.
  const folders = context.electronPlatformName === 'darwin' ? [resources] : [context.appOutDir];
  await moveFirst(folders, ['LICENSE.electron.txt', 'LICENSE'], join(licenses, 'Electron.txt'));
  await moveFirst(folders, ['LICENSES.chromium.html'], join(licenses, 'Chromium.html'));
}

/** Runs before anything is signed, so what it writes is part of what the signature covers. */
export async function afterPack(context) {
  const resources = await resourcesOf(context);
  const archive = join(resources, 'app.asar');
  checkContents(archive);
  const count = await writeLicenses(archive, DIST, join(resources, 'licenses'));
  console.log(`  • collected the licenses of ${count} packages`);

  if (context.electronPlatformName !== 'win32') return;
  const missing = await findMissingRuntime(context.appOutDir, join(resources, 'vc-runtime'));
  if (missing.length === 0) return;
  const message = `Without Microsoft's C++ runtime, some programs will not start: ${missing.join('; ')}`;
  if (isRelease) throw new Error(message);
  console.warn(`  • ${message}`);
}

/** Signs a program for Windows with Azure Trusted Signing. electron-builder calls it for each. */
export function sign({ path }) {
  // Gezel has signed its engines, and Linie runs only the exact files that Gezel released.
  if (path.replaceAll('\\', '/').includes('/resources/gezel-native/')) return;
  const { SIGNTOOL, TRUSTED_SIGNING_DLIB, TRUSTED_SIGNING_METADATA } = process.env;
  if (!SIGNTOOL || !TRUSTED_SIGNING_DLIB || !TRUSTED_SIGNING_METADATA) {
    if (isRelease) throw new Error(`Nothing is set up to sign ${path} with`);
    console.warn(`  • not signed: ${path}`);
    return;
  }
  const time = ['/tr', 'http://timestamp.acs.microsoft.com', '/td', 'SHA256'];
  const key = ['/dlib', TRUSTED_SIGNING_DLIB, '/dmdf', TRUSTED_SIGNING_METADATA];
  execFileSync(SIGNTOOL, ['sign', '/v', '/fd', 'SHA256', ...time, ...key, path], {
    stdio: 'inherit',
  });
}

async function resourcesOf({ appOutDir, electronPlatformName }) {
  if (electronPlatformName !== 'darwin') return join(appOutDir, 'resources');
  const app = (await readdir(appOutDir)).find((name) => name.endsWith('.app'));
  return join(appOutDir, app, 'Contents/Resources');
}

async function moveFirst(folders, names, target) {
  for (const folder of folders) {
    const present = await readdir(folder);
    const name = names.find((candidate) => present.includes(candidate));
    if (name) return rename(join(folder, name), target);
  }
  throw new Error(`Electron came without ${names.join(' or ')}`);
}
