// Makes the installers of Linie. Run `pnpm build` first, which makes the app itself.
//
//   pnpm installer                              for this computer
//   pnpm installer --unpacked                   the app as it is installed, without an installer
//   pnpm installer --unsigned                   on a Mac, for tests without a certificate of Apple
//   pnpm installer --system win --arch arm64    for another one. Only its own system can sign or run it.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const DESKTOP = resolve(import.meta.dirname, '..');
const SYSTEMS = { darwin: 'mac', win32: 'win', linux: 'linux' };
/** Without Macs with an Intel processor: Gezel has no engines for them. */
const ARCHITECTURES = { mac: ['arm64'], win: ['x64', 'arm64'], linux: ['x64', 'arm64'] };

const { values } = parseArgs({
  // `pnpm installer -- --unpacked` hands the dashes on as well.
  args: process.argv.slice(2).filter((argument) => argument !== '--'),
  options: {
    system: { type: 'string', default: SYSTEMS[process.platform] },
    arch: { type: 'string', multiple: true, default: [process.arch] },
    unpacked: { type: 'boolean', default: false },
    unsigned: { type: 'boolean', default: false },
  },
});
const { system, arch: architectures, unpacked, unsigned } = values;
for (const architecture of architectures) {
  if (!ARCHITECTURES[system]?.includes(architecture)) {
    throw new Error(`There is no Linie for ${system} on ${architecture}`);
  }
}
if (!existsSync(join(DESKTOP, 'dist/renderer-files.json'))) throw new Error('Run pnpm build first');

const builder = createRequire(import.meta.url).resolve('electron-builder/cli.js');
// One at a time: together, they would unpack several gigabytes at once.
for (const architecture of architectures) {
  const args = [
    `--${system}`,
    ...(unpacked ? ['dir'] : []),
    `--${architecture}`,
    '--publish=never',
    // The usual NSIS is a program for Intel. This newer one is a beta, so a release does without.
    ...(system === 'win' && process.platform === 'darwin' ? ['--config.toolsets.nsis=1.2.1'] : []),
    // Without a team in its signature, the app could not load its own parts with this.
    ...(unsigned ? ['--config.mac.hardenedRuntime=false'] : []),
  ];
  const { status } = spawnSync(process.execPath, [builder, ...args], {
    cwd: DESKTOP,
    stdio: 'inherit',
    env: { ...process.env, ...(unsigned && { CSC_IDENTITY_AUTO_DISCOVERY: 'false' }) },
  });
  if (status !== 0) process.exit(status ?? 1);
}
