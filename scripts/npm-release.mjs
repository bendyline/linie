// Publishes Linie's packages to npm. docs/publishing.md has the steps.
//
//   check             pack every package, look at what is inside, install it elsewhere and try it
//   bootstrap         publish the packages that npm does not know yet, by hand, from this computer
//   ready             whether the workflow can release: every package known to npm, and tagged
//   commit            record the versions that were just tagged on main
//   pack <folder>     pack every version that npm lacks, in the order to publish them
//   publish <folder>  publish what `pack` made. Needs nothing but Node.js and npm.

import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const REGISTRY = (process.env.npm_config_registry ?? 'https://registry.npmjs.org').replace(
  /\/$/,
  '',
);
const CLI = '@bendyline/linie-cli';
/** Needs a bundler, so it is not imported when the packages are tried. */
const REACT = '@bendyline/linie-react';

const run = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: ROOT, stdio: 'inherit', ...options });
const read = (command, args, options = {}) =>
  execFileSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  }).trim();
const git = (...args) => read('git', args);

export const tagOf = ({ name, version }) => `${name}@${version}`;

/** The text of a package.json with another version, and nothing else changed. */
export function withVersion(text, version) {
  const changed = text.replace(/^( {2}"version": ")[^"]+"/m, (_, before) => `${before}${version}"`);
  if (JSON.parse(changed).version !== version) throw new Error('Found no version to replace');
  return changed;
}

/** Each package after those it depends on. */
export function inOrder(packages) {
  const sorted = new Set();
  const visit = (item, path) => {
    if (path.includes(item)) throw new Error(`${item.name} depends on itself`);
    for (const name of Object.keys({ ...item.dependencies, ...item.peerDependencies })) {
      const sibling = packages.find((other) => other.name === name);
      if (sibling) visit(sibling, [...path, item]);
    }
    sorted.add(item);
  };
  for (const item of packages) visit(item, []);
  return [...sorted];
}

/** The manifests of the packages to publish, each with its folder, in the order to publish them. */
function readPackages() {
  const manifests = readdirSync(join(ROOT, 'packages')).map((name) => {
    const folder = `packages/${name}`;
    return { ...JSON.parse(readFileSync(join(ROOT, folder, 'package.json'), 'utf8')), folder };
  });
  return inOrder(manifests.filter((manifest) => !manifest.private));
}

async function onNpm(name, version = '') {
  const url = `${REGISTRY}/${name.replace('/', '%2f')}${version && `/${version}`}`;
  // Packing and publishing block this process for longer than a server keeps a connection open, so
  // each question gets a connection of its own.
  const headers = { 'cache-control': 'no-cache', connection: 'close' };
  const response = await fetch(url, { headers }).catch((error) => {
    throw new Error(`Cannot reach ${url}: ${error.cause?.message ?? error.message}`);
  });
  await response.body?.cancel();
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return true;
}

async function filterAsync(items, test) {
  const results = await Promise.all(items.map(test));
  return items.filter((_, index) => results[index]);
}

/** What is wrong with a packed package. `versions` has the version of each of Linie's packages. */
export function problemsIn(manifest, files, versions) {
  const problems = [];
  if (manifest.version !== versions.get(manifest.name)) problems.push('has another version');
  if (manifest.publishConfig?.access !== 'public') problems.push('is not public');
  for (const [name, wanted] of Object.entries({
    ...manifest.dependencies,
    ...manifest.peerDependencies,
  })) {
    const expected = versions.get(name);
    if (wanted.startsWith('workspace:') || (expected && wanted !== expected)) {
      problems.push(`depends on ${name} ${wanted}, not ${expected}`);
    }
  }
  const targets = (value, condition) => {
    // Only Linie's own checkout has the source.
    if (condition === '@bendyline/source') return [];
    if (typeof value === 'string') return [value.replace(/^\.\//, '')];
    return Object.entries(value ?? {}).flatMap(([key, inner]) => targets(inner, key));
  };
  const needed = ['README.md', 'LICENSE', ...targets(manifest.exports), ...targets(manifest.bin)];
  for (const file of needed) if (!files.includes(file)) problems.push(`lacks ${file}`);
  for (const file of files) {
    if (/\.map$|\.tsbuildinfo$|\.test\.|(^|\/)\.env/.test(file)) problems.push(`contains ${file}`);
  }
  return problems;
}

const manifestIn = (file) => JSON.parse(read('tar', ['-xzOf', file, 'package/package.json']));

/** Packs and checks packages. The names of the files sort in the order to publish them. */
function pack(packages, folder) {
  mkdirSync(folder, { recursive: true });
  const versions = new Map(readPackages().map(({ name, version }) => [name, version]));
  return packages.map((item, index) => {
    const name = `${index + 1}-${item.name.slice(1).replace('/', '-')}-${item.version}.tgz`;
    const file = join(folder, name);
    read('pnpm', ['pack', '--out', file], { cwd: join(ROOT, item.folder) });
    const files = read('tar', ['-tzf', file])
      .split(/\r?\n/)
      .map((path) => path.replace(/^package\//, ''));
    const problems = problemsIn(manifestIn(file), files, versions);
    if (problems.length > 0) throw new Error(`${item.name} ${problems.join(`\n${item.name} `)}`);
    console.log(`Packed ${tagOf(item)}, ${files.length} files`);
    return file;
  });
}

/** Installs the packages into an empty project, as anyone would, and uses them there. */
function tryPackages(packages, files, folder) {
  const linie = (...args) =>
    read(process.execPath, [join(folder, 'node_modules', CLI, 'dist/bin.js'), ...args], {
      cwd: folder,
      env: { ...process.env, LINIE_HOME: join(folder, 'home') },
    });
  const usable = packages.filter(({ name }) => name !== REACT);
  writeFileSync(join(folder, 'package.json'), '{ "private": true, "type": "module" }\n');
  const args = ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'];
  run('npm', [...args, ...usable.map((item) => files[packages.indexOf(item)])], { cwd: folder });

  const entries = usable.flatMap(({ name, exports }) =>
    Object.keys(exports)
      .filter((path) => !path.endsWith('.json'))
      .map((path) => name + path.slice(1)),
  );
  const script = `for (const name of ${JSON.stringify(entries)}) await import(name);`;
  run(process.execPath, ['--input-type=module', '--eval', script], { cwd: folder });

  const { version } = packages.find(({ name }) => name === CLI);
  const answer = linie('--version');
  if (answer !== version) throw new Error(`linie --version says ${answer}, not ${version}`);
  // Linie looks at its own release files too.
  for (const file of files) {
    try {
      linie('release', file, '--fail-on', 'high');
    } catch (error) {
      throw new Error(`Linie found something in ${file}\n${error.stdout}`);
    }
  }
  console.log(`Installed them elsewhere: ${entries.length} imports and linie ${version} work`);
}

function check() {
  const folder = mkdtempSync(join(tmpdir(), 'linie-packages-'));
  try {
    const packages = readPackages();
    tryPackages(packages, pack(packages, join(folder, 'packed')), folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const tagsOnOrigin = () =>
  new Map(
    git('ls-remote', '--tags', 'origin')
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('\t'))
      .map(([commit, ref]) => [ref.replace('refs/tags/', ''), commit]),
  );

/** Trusted publishing cannot create a package, so each one is published once by hand. */
async function bootstrap() {
  if (git('status', '--porcelain')) throw new Error('Commit first: a tag has to name the source');
  git('fetch', '--quiet', 'origin', 'main');
  const head = git('rev-parse', 'HEAD');
  if (git('branch', '--show-current') !== 'main' || head !== git('rev-parse', 'FETCH_HEAD')) {
    throw new Error('Check out main, at the same commit as origin/main');
  }
  const tags = tagsOnOrigin();
  // One that npm has without a tag was published by a run that stopped halfway, or by hand.
  const untagged = readPackages().filter((item) => !tags.has(tagOf(item)));
  const known = await filterAsync(untagged, ({ name }) => onNpm(name));
  const stray = await filterAsync(known, async (item) => !(await onNpm(item.name, item.version)));
  if (stray.length > 0) {
    const names = stray.map(({ name }) => name).join(', ');
    throw new Error(`npm has other versions of ${names}. Release those with the workflow.`);
  }
  const fresh = untagged.filter((item) => !known.includes(item));
  if (fresh.length > 0) {
    console.log(`Signed in to npm as ${read('npm', ['whoami', `--registry=${REGISTRY}`])}`);
    run('pnpm', ['exec', 'tsc', '-b']);
    check();
    const folder = mkdtempSync(join(tmpdir(), 'linie-publish-'));
    try {
      pack(fresh, folder);
      // npm can say where a package was built only when a workflow built it.
      await publish(folder, ['--provenance=false']);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
  for (const item of untagged) {
    if (!git('tag', '--list', tagOf(item))) git('tag', tagOf(item), head);
    run('git', ['push', '--quiet', 'origin', `refs/tags/${tagOf(item)}`]);
    console.log(`Tagged ${tagOf(item)}`);
  }
  if (untagged.length === 0) console.log('Every package is on npm and tagged. Nothing to do.');
}

async function ready() {
  const missing = await filterAsync(readPackages(), async ({ name }) => {
    return !git('tag', '--merged', 'HEAD', '--list', `${name}@*`) || !(await onNpm(name));
  });
  if (missing.length > 0) {
    const names = missing.map(({ name }) => name).join(', ');
    throw new Error(`Publish these by hand first, with \`pnpm release:bootstrap\`: ${names}`);
  }
  // semantic-release would only log this, and end well without a release.
  const tip = git('ls-remote', 'origin', 'refs/heads/main').split('\t')[0];
  if (tip !== git('rev-parse', 'HEAD')) {
    throw new Error(`main has moved to ${tip} since this run began. Start another run.`);
  }
  console.log('Ready to release');
}

/** Commits the version and changelog of each package whose tag reached GitHub, and pushes that. */
function commit() {
  const head = git('rev-parse', 'HEAD');
  const tags = tagsOnOrigin();
  const released = readPackages().filter((item) => tags.get(tagOf(item)) === head);
  for (const { folder } of released) {
    git('add', '--', `${folder}/package.json`, `${folder}/CHANGELOG.md`);
  }
  // multi-semantic-release also leaves changes in packages that it did not get to.
  git('checkout', '--', '.');
  if (released.length === 0 || !git('diff', '--cached', '--name-only')) {
    console.log('No new versions');
    return;
  }
  const list = released.map((item) => `- ${tagOf(item)}`).join('\n');
  git('commit', '--quiet', '-m', 'chore(release): publish packages [skip ci]', '-m', list);
  console.log(list);

  // What gets packed stays the source that was tagged, also when main has moved in the meantime.
  let candidate = git('rev-parse', 'HEAD');
  for (let attempt = 1; ; attempt++) {
    try {
      git('push', '--quiet', 'origin', `${candidate}:refs/heads/main`);
      return;
    } catch (error) {
      if (attempt === 4) throw error;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 2000);
    git('fetch', '--quiet', 'origin', 'main');
    const tip = git('rev-parse', 'FETCH_HEAD');
    if (git('merge-base', candidate, tip) === candidate) return;
    const tree = git('merge-tree', '--write-tree', `--merge-base=${head}`, tip, 'HEAD');
    candidate = git('commit-tree', tree, '-p', tip, '-m', git('log', '-1', '--format=%B'));
  }
}

async function packMissing(folder) {
  const packages = readPackages();
  for (const { name, version } of packages) {
    const [newest] = git(
      'tag',
      '--merged',
      'HEAD',
      '--list',
      `${name}@*`,
      '--sort=-v:refname',
    ).split('\n');
    if (newest !== tagOf({ name, version })) {
      throw new Error(`${name} is at ${version} here, but its newest tag is ${newest || 'none'}`);
    }
  }
  const missing = await filterAsync(packages, async (item) => {
    return !(await onNpm(item.name, item.version));
  });
  pack(missing, folder);
  if (missing.length === 0) console.log('npm has every version');
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `count=${missing.length}\n`);
  }
}

async function publish(folder, options = []) {
  const files = readdirSync(folder).filter((name) => name.endsWith('.tgz'));
  if (files.length === 0) throw new Error(`No packages in ${folder}`);
  for (const file of files.sort()) {
    const path = join(folder, file);
    const manifest = manifestIn(path);
    if (await onNpm(manifest.name, manifest.version)) {
      console.log(`npm has ${tagOf(manifest)} already`);
      continue;
    }
    try {
      // The terminal stays connected, because npm may ask for a second factor.
      const args = ['publish', path, '--access=public', `--registry=${REGISTRY}`, ...options];
      run('npm', args);
    } catch {
      throw new Error(
        `Could not publish ${tagOf(manifest)}. Run this again to continue from here. npm needs a few minutes to show a new version, so wait if it says that it has this one.`,
      );
    }
  }
}

const commands = { check, bootstrap, ready, commit, pack: packMissing, publish };

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [name, folder] = process.argv.slice(2);
  const needsFolder = name === 'pack' || name === 'publish';
  if (!Object.hasOwn(commands, name ?? '') || needsFolder !== Boolean(folder)) {
    console.error(
      `Usage: node scripts/npm-release.mjs ${Object.keys(commands).join('|')} [folder]`,
    );
    process.exit(2);
  }
  try {
    await commands[name](folder && resolve(folder));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
