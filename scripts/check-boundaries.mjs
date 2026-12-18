// Keeps the package layering in docs/architecture.md true. pnpm only lets a
// package import what it declares, so checking the manifests is enough.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const CORE = '@bendyline/linie';
const STORE = '@bendyline/linie-store';
const ENGINE = '@bendyline/linie-engine';
const CLI = '@bendyline/linie-cli';
const REACT = '@bendyline/linie-react';
const DESKTOP = 'linie-desktop';

/** `only` lists every allowed runtime dependency; `never` lists forbidden ones. */
const RULES = {
  core: { only: ['zod'] },
  store: { only: [CORE] },
  engine: { never: [CLI, REACT, DESKTOP, 'electron', 'react'] },
  cli: { never: [REACT, DESKTOP, 'electron', 'react'] },
  react: { never: [STORE, ENGINE, CLI, DESKTOP, 'electron'] },
  bench: { never: [CLI, REACT, DESKTOP, 'electron'] },
  desktop: { never: [CLI] },
};

const EXACT_VERSION = /^\d+\.\d+\.\d+(-[\w.]+)?$/;
const root = resolve(import.meta.dirname, '..');
const problems = [];

function checkVersions(label, manifest) {
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    for (const [name, version] of Object.entries(manifest[field] ?? {})) {
      if (version !== 'workspace:*' && !EXACT_VERSION.test(version)) {
        problems.push(`${label}: pin ${name} to an exact version (found "${version}")`);
      }
    }
  }
}

const readManifest = (path) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));

checkVersions('package.json', readManifest('package.json'));
for (const directory of readdirSync(resolve(root, 'packages'))) {
  const label = `packages/${directory}`;
  const manifest = readManifest(`${label}/package.json`);
  checkVersions(label, manifest);

  const rule = RULES[directory];
  if (!rule) {
    problems.push(`${label}: add a layering rule to scripts/check-boundaries.mjs`);
    continue;
  }
  const runtime = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies });
  const declared = rule.only
    ? runtime
    : [...runtime, ...Object.keys(manifest.devDependencies ?? {})];
  for (const name of declared) {
    if (rule.never?.includes(name) || (rule.only && !rule.only.includes(name))) {
      problems.push(`${label}: may not depend on ${name}`);
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
