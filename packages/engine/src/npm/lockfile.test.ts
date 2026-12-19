import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPackageName, parseLockfile } from './lockfile.ts';

const ids = (file: string, text: string) =>
  parseLockfile(file, text).map(
    ({ name, version, integrity, elsewhere }) =>
      `${name}@${version} ${integrity ?? 'no hash'}${elsewhere ? ` (${elsewhere})` : ''}`,
  );

describe('npm', () => {
  const entry = {
    version: '1.0.0',
    resolved: 'https://registry.npmjs.org/x',
    integrity: 'sha512-a',
  };
  const lock = (packages: object) => JSON.stringify({ packages });

  it('finds packages at every depth, once each', () => {
    const packages = {
      '': { name: 'app' },
      'node_modules/a': entry,
      'node_modules/a/node_modules/@s/b': { ...entry, version: '2.0.0' },
      'node_modules/c/node_modules/a': entry,
    };
    expect(ids('package-lock.json', lock(packages))).toEqual([
      '@s/b@2.0.0 sha512-a',
      'a@1.0.0 sha512-a',
    ]);
  });

  it('uses the real name of an alias, and skips workspaces and bundled packages', () => {
    const packages = {
      'packages/mine': { version: '1.0.0' },
      'node_modules/mine': { link: true, resolved: 'packages/mine' },
      'node_modules/nick': { ...entry, name: 'real-name' },
      'node_modules/a/node_modules/inside': { ...entry, inBundle: true },
    };
    expect(ids('package-lock.json', lock(packages))).toEqual(['real-name@1.0.0 sha512-a']);
  });

  it('refuses names that could change an address', () => {
    const packages = { 'node_modules/..%2f..%2fadmin?x': entry, 'node_modules/a/b/c': entry };
    for (const item of parseLockfile('package-lock.json', lock(packages))) {
      expect(item.elsewhere).toContain('npm does not allow');
    }
    expect(isPackageName('../x')).toBe(false);
    expect(isPackageName('@scope/ok-name_1.x')).toBe(true);
  });

  it('explains an old or broken lockfile', () => {
    expect(() => parseLockfile('package-lock.json', '{"dependencies":{}}')).toThrow('npm 6');
    expect(() => parseLockfile('package-lock.json', '<<<<<<< HEAD')).toThrow('not valid JSON');
  });
});

describe('pnpm', () => {
  it('reads current and older layouts', () => {
    const text = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      a:
        specifier: 1.0.0
        version: 1.0.0

packages:

  '@s/b@2.0.0':
    resolution: {integrity: sha512-b}
    engines: {node: '>=18'}

  a@1.0.0:
    resolution: {integrity: sha512-a}

  /old@3.0.0(peer@1.0.0):
    resolution: {integrity: sha512-c}

  forked@https://codeload.github.com/x/y/tar.gz/abc:
    resolution: {tarball: https://codeload.github.com/x/y/tar.gz/abc}
    version: 1.0.0

snapshots:

  a@1.0.0: {}
`;
    expect(ids('pnpm-lock.yaml', text)).toEqual([
      '@s/b@2.0.0 sha512-b',
      'a@1.0.0 sha512-a',
      expect.stringContaining('(it comes from another server)'),
      'old@3.0.0 sha512-c',
    ]);
  });

  it('reads the lockfile of this repository in full', () => {
    const path = resolve(import.meta.dirname, '../../../../pnpm-lock.yaml');
    const text = readFileSync(path, 'utf8');
    const packages = parseLockfile('pnpm-lock.yaml', text);
    const section = text.slice(text.indexOf('\npackages:\n'), text.indexOf('\nsnapshots:\n'));
    expect(packages.length).toBe(section.match(/^ {4}resolution: /gm)?.length);
    expect(packages.filter((item) => item.elsewhere || !item.integrity)).toEqual([]);
  });
});

describe('Yarn 1', () => {
  it('reads packages, aliases and other sources', () => {
    const text = `# yarn lockfile v1


"@s/b@^2.0.0", "@s/b@^2.1.0":
  version "2.1.0"
  resolved "https://registry.yarnpkg.com/@s/b/-/b-2.1.0.tgz#abc"
  integrity sha512-b

"nick@npm:real@^1.0.0":
  version "1.0.0"
  resolved "https://registry.yarnpkg.com/real/-/real-1.0.0.tgz#abc"
  integrity sha512-r
  dependencies:
    x "^1.0.0"

"forked@git+https://github.com/x/y.git":
  version "1.0.0"
  resolved "git+https://github.com/x/y.git#abc"
`;
    expect(ids('yarn.lock', text)).toEqual([
      '@s/b@2.1.0 sha512-b',
      expect.stringMatching(/^forked@.*\(it comes from a git repository\)$/),
      'real@1.0.0 sha512-r',
    ]);
  });

  it('says so when it cannot read a newer Yarn lockfile', () => {
    expect(() => parseLockfile('yarn.lock', '__metadata:\n  version: 8\n')).toThrow('Yarn 2');
  });
});
