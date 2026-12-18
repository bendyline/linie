import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repoRoot = resolve(import.meta.dirname, '..', '..');

/**
 * Point `@bendyline/*` packages at a sibling checkout, or back at npm, by
 * editing the overrides in pnpm-workspace.yaml. It never builds or changes the
 * sibling. Do not commit a linked workspace: CI has no sibling checkout.
 */
export function runSiblingLink(sibling, packages) {
  const mode = process.argv[2];
  if (mode !== 'link' && mode !== 'unlink') fail(`Usage: ${sibling}-link.mjs <link|unlink>`);

  const links = Object.fromEntries(
    Object.entries(packages).map(([name, directory]) => [
      name,
      `link:../${sibling}/packages/${directory}`,
    ]),
  );
  if (mode === 'link') {
    for (const directory of Object.values(packages)) {
      const target = resolve(repoRoot, '..', sibling, 'packages', directory);
      if (!existsSync(resolve(target, 'dist'))) {
        fail(`Not built: ${target}\nBuild ${sibling} first, then run this again.`);
      }
    }
  }

  const workspaceFile = resolve(repoRoot, 'pnpm-workspace.yaml');
  const source = readFileSync(workspaceFile, 'utf8');
  writeFileSync(workspaceFile, updateOverrides(source, links, mode));

  const install = spawnSync('pnpm', ['install', '--no-frozen-lockfile'], {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  process.exit(install.status ?? 1);
}

function updateOverrides(source, links, mode) {
  const lines = source.trimEnd().split('\n');
  const owned = (line) => {
    const name = /^ {2}"([^"]+)":/.exec(line)?.[1];
    return name !== undefined && Object.hasOwn(links, name);
  };
  const kept = lines.filter((line) => !owned(line));

  let header = kept.indexOf('overrides:');
  if (mode === 'link') {
    if (header === -1) header = kept.push('', 'overrides:') - 1;
    kept.splice(
      header + 1,
      0,
      ...Object.entries(links).map(([name, target]) => `  "${name}": "${target}"`),
    );
  } else if (header !== -1 && !kept[header + 1]?.startsWith('  ')) {
    // Nothing is left under the key, so remove it and the blank line above it.
    kept.splice(kept[header - 1] === '' ? header - 1 : header, kept[header - 1] === '' ? 2 : 1);
  }
  return `${kept.join('\n')}\n`;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
