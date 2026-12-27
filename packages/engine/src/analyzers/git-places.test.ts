import type { SnapshotFile } from '@bendyline/linie-store';
import { describe, expect, it } from 'vitest';
import { type PlacesInput, checkGitPlaces } from './git-places.ts';

const RUNS = '[core]\n\tfsmonitor = ./run.sh\n';
const QUIET = '[core]\n\tbare = true\n';
const HEAD = 'ref: refs/heads/main\n';
const HOOK = '#!/bin/sh\n./run.sh\n';

/** What the check says about some files. A value `-> x` stands for a link to `x`. */
async function check(
  content: Record<string, string>,
  options: Partial<Pick<PlacesInput, 'folder' | 'omitted'>> = {},
): Promise<string[]> {
  const textOf = ({ path }: SnapshotFile) => content[path] as string;
  const found = await checkGitPlaces({
    files: Object.entries(content).map(([path, text]) => ({
      path,
      kind: text.startsWith('-> ') ? 'link' : 'file',
      hash: `hash of ${path}`,
    })),
    folder: '/home/me/app',
    omitted: '.git/config' in content ? ['.git'] : [],
    read: async (file) => (textOf(file) === 'too large' ? null : textOf(file)),
    targetOf: (file) => textOf(file).slice(3),
    ...options,
  });
  expect(found.every(({ path, file }) => file === `hash of ${path}`)).toBe(true);
  return found.map(
    ({ path, finding }) =>
      `${finding.severity} ${finding.rule.replace('autorun/', '')} ${path}:${finding.line}`,
  );
}

const including = (path: string) => `[include]\n\tpath = ${path}\n`;

describe('files that settings include', () => {
  it.each([
    ['a file beside `.git`', '../git.inc', 'git.inc'],
    ['with a backslash and other capitals', '"..\\\\Assets\\\\GIT.inc"', 'assets/git.inc'],
    ['by its full path', '/home/me/app/git.inc', 'git.inc'],
    ['by a way out and back in', '../../app/./git.inc', 'git.inc'],
  ])('checks %s', async (_, named, path) => {
    expect(await check({ '.git/config': including(named), [path]: `\n${RUNS}` })).toEqual([
      `high git-config ${path}:3`,
    ]);
  });

  it('checks what is included on a condition, and by a file that is included', async () => {
    const files = {
      '.git/config': '[includeIf "gitdir:**"]\n\tpath = ../a.inc\n',
      'a.inc': including('sub/b.inc'),
      'sub/b.inc': including('../a.inc') + RUNS,
    };
    expect(await check(files)).toEqual(['high git-config sub/b.inc:4']);
  });

  it('checks those of submodules and worktrees', async () => {
    const files = {
      '.git/config': QUIET,
      '.git/modules/lib/config': including('../../../git.inc'),
      'git.inc': RUNS,
    };
    expect(await check(files)).toEqual(['high git-config git.inc:2']);
  });

  it('accepts harmless ones, and ones that are not there', async () => {
    const files = { '.git/config': including('../.gitconfig') + including('../gone') };
    expect(await check({ ...files, '.gitconfig': '[alias]\n\tst = status\n' })).toEqual([]);
  });

  it('does not take a file for settings that nothing includes', async () => {
    expect(await check({ '.git/config': QUIET, 'dotfiles/git/config': RUNS })).toEqual([]);
  });

  it.each([
    ['in `.git`', 'more', 'medium'],
    ['in a folder that is left out', '../node_modules/a/git.inc', 'medium'],
    ['by a short name', '../NODE_M~1/git.inc', 'medium'],
    ['too large to check', '../big.inc', 'medium'],
    ['on another computer', '//server/share/git.inc', 'medium'],
    ['on another computer, for Windows', '"\\\\\\\\server\\\\share\\\\git.inc"', 'medium'],
    ['elsewhere', '/etc/git.inc', 'low'],
    ['elsewhere, on a drive', 'C:/git.inc', 'low'],
    ['in the home folder', '~/git.inc', 'low'],
    ['outside', '../../other/git.inc', 'low'],
    ['in the Linux on this computer', '//wsl$/Ubuntu/git.inc', 'low'],
  ])('tells of one that Linie did not check: %s', async (_, named, severity) => {
    const files = { '.git/config': `${QUIET}${including(named)}`, 'big.inc': 'too large' };
    const omitted = ['.git', 'node_modules'];
    expect(await check(files, { omitted })).toEqual([`${severity} git-elsewhere .git/config:4`]);
  });

  it('stays quick with a very long list of them', async () => {
    const many = '[include]\n'.concat('path = ../a\n'.repeat(100_000));
    expect(await check({ '.git/config': many })).toEqual(['medium git-elsewhere .git/config:1002']);
    const deep = including(`../${'a/'.repeat(2000)}b`);
    expect(await check({ '.git/config': deep })).toEqual(['medium git-elsewhere .git/config:2']);
  });
});

describe('repositories in ordinary folders', () => {
  it.each([
    ['settings', { config: RUNS }, 'high git-config assets/repo/config:2'],
    ['settings of the worktree', { 'config.worktree': RUNS }, 'high git-config'],
    ['hooks', { 'hooks/post-checkout': HOOK }, 'medium git-hook assets/repo/hooks/post-checkout:1'],
    ['settings with other capitals', { Config: RUNS }, 'high git-config assets/repo/Config:2'],
  ])('checks their %s', async (_, files, expected) => {
    for (const head of [HEAD, 'ref:refs/heads/x', `${'a1'.repeat(20)}\n`, '-> refs/heads/main']) {
      const placed = Object.entries({ HEAD: head, ...files }).map(([name, text]) => [
        `assets/repo/${name}`,
        text,
      ]);
      const found = await check(Object.fromEntries(placed));
      expect(found).toHaveLength(1);
      expect(found[0]).toContain(expected);
    }
  });

  it('checks one that is the scanned folder itself', async () => {
    expect(await check({ HEAD, config: RUNS })).toEqual(['high git-config config:2']);
  });

  it('checks both when names differ in capitals alone', async () => {
    expect(await check({ head: HEAD, CONFIG: QUIET, config: RUNS })).toEqual([
      'high git-config config:2',
    ]);
  });

  it('checks the folder that it shares, which needs no HEAD', async () => {
    const files = { 'a/HEAD': HEAD, 'a/commondir': '../b\n', 'b/config': RUNS, 'b/hooks/x': HOOK };
    expect(await check(files)).toEqual([
      'high git-config b/config:2',
      'medium git-hook b/hooks/x:1',
    ]);
  });

  it('checks what their settings include', async () => {
    const files = { 'a/HEAD': HEAD, 'a/config': including('../b.txt'), 'b.txt': RUNS };
    expect(await check(files)).toEqual(['high git-config b.txt:2']);
  });

  it('tells of settings that are too large or left out', async () => {
    expect(await check({ 'a/HEAD': HEAD, 'a/config': 'too large' })).toEqual([
      'medium git-elsewhere a/HEAD:1',
    ]);
    expect(await check({ 'a/HEAD': HEAD }, { omitted: ['a/config'] })).toEqual([
      'medium git-elsewhere a/HEAD:1',
    ]);
  });

  it('accepts harmless ones, and folders that are no repository', async () => {
    const sample = '#!/bin/sh\n# An example hook script to verify\n';
    const fixture = { 'a/HEAD': HEAD, 'a/config': QUIET, 'a/hooks/pre-push.sample': sample };
    expect(await check(fixture)).toEqual([]);
    expect(await check({ 'x~1/HEAD': HEAD, 'x~1/config': QUIET })).toEqual([]);
    expect(await check({ 'a/HEAD': 'The start of a page', 'a/config': RUNS })).toEqual([]);
    expect(await check({ 'a/config': RUNS, 'a/hooks/run': HOOK })).toEqual([]);
  });
});

describe('a `.git` that leads elsewhere', () => {
  it('checks a repository in an ordinary folder', async () => {
    const files = { 'lib/.git': 'gitdir: ../assets/repo\n', 'assets/repo/HEAD': HEAD };
    expect(await check({ ...files, 'assets/repo/config': RUNS })).toEqual([
      'high git-config assets/repo/config:2',
    ]);
    expect(await check({ ...files, 'assets/repo/config': QUIET })).toEqual([]);
  });

  it.each([
    ['deep in `.git`', '../.git/modules/lib/objects/x', 'medium'],
    ['in a folder that is left out', '../node_modules/x', 'medium'],
    ['on another computer', '//server/share/.git/worktrees/x', 'medium'],
    ['elsewhere', '/srv/repo', 'low'],
  ])('tells of one that Linie did not check: %s', async (_, named, severity) => {
    const files = { '.git/config': QUIET, 'lib/.git': `gitdir: ${named}\n` };
    const omitted = ['.git', 'node_modules'];
    expect(await check(files, { omitted })).toEqual([`${severity} git-elsewhere lib/.git:1`]);
  });

  it('checks the folder that `.git` shares', async () => {
    const files = { '.git/config': QUIET, 'x/config': RUNS, 'x/hooks/pre-commit': HOOK };
    expect(await check({ ...files, '.git/commondir': '../x\n' })).toEqual([
      'high git-config x/config:2',
      'low git-hook x/hooks/pre-commit:1',
    ]);
    expect(await check({ ...files, '.git/commondir': 'refs/x\n' })).toEqual([
      'medium git-elsewhere .git/commondir:1',
    ]);
  });

  it('accepts worktrees and submodules', async () => {
    const files = {
      '.git/config': QUIET,
      '.git/modules/vendor/lib/config': '[core]\n\tworktree = ../../../../vendor/lib\n',
      '.git/worktrees/side/commondir': '../..\n',
      'vendor/lib/.git': 'gitdir: ../../.git/modules/vendor/lib\n',
      'side/.git': 'gitdir: /home/me/app/.git/worktrees/side\n',
    };
    expect(await check(files)).toEqual([]);
    // The scanned folder can be one itself, and a copy may have lost its repository.
    for (const named of [
      '/home/me/main/.git/worktrees/app',
      '../main/.git/modules/app',
      'C:\\main\\.git\\worktrees\\app',
      '/home/me/.bare/worktrees/app',
    ]) {
      expect(await check({ '.git': `gitdir: ${named}\n` })).toEqual([]);
    }
    expect(await check({ 'lib/.git': 'gitdir: ../.git/modules/lib\n' })).toEqual([]);
  });

  it('accepts worktrees around a bare repository', async () => {
    const files = {
      '.git': 'gitdir: ./.bare\n',
      '.bare/HEAD': HEAD,
      '.bare/config': QUIET,
      '.bare/worktrees/main/HEAD': HEAD,
      '.bare/worktrees/main/commondir': '../..\n',
      'main/.git': 'gitdir: /home/me/app/.bare/worktrees/main\n',
    };
    expect(await check(files)).toEqual([]);
  });
});

describe('links', () => {
  it('checks the settings and hooks that links lead to', async () => {
    const files = {
      '.git/config': '-> ../conf/settings',
      '.git/hooks': '-> ../scripts',
      'conf/settings': including('../more.inc'),
      // The path in there starts where the link is.
      'more.inc': RUNS,
      'conf/more.inc': QUIET,
      'scripts/pre-commit': HOOK,
    };
    expect(await check(files)).toEqual([
      'high git-config more.inc:2',
      'low git-hook scripts/pre-commit:1',
    ]);
  });

  it('checks a single hook, and a repository, behind a link', async () => {
    const files = { '.git/hooks/pre-commit': '-> ../../run', run: HOOK, 'lib/.git': '-> ../x' };
    expect(await check({ ...files, 'x/HEAD': HEAD, 'x/config': RUNS })).toEqual([
      'low git-hook run:1',
      'high git-config x/config:2',
    ]);
  });

  it('tells of links that lead out, once', async () => {
    const files = { '.git/config': '-> /etc/a', '.git/hooks': '-> //server/hooks' };
    expect(await check(files)).toEqual([
      'low git-elsewhere .git/config:1',
      'medium git-elsewhere .git/hooks:1',
    ]);
    const both = including('../out/a') + including('../out/b');
    expect(await check({ '.git/config': both, out: '-> /etc' })).toEqual([
      'low git-elsewhere out:1',
    ]);
  });

  it('gives up on links that go around in circles, and says so', async () => {
    const files = { '.git/config': including('../a/x'), a: '-> b', b: '-> a' };
    expect((await check(files)).every((line) => line.startsWith('medium git-elsewhere'))).toBe(
      true,
    );
    expect(await check(files)).not.toEqual([]);
  });
});

describe('a snapshot of files that are not on this computer', () => {
  it('knows no full paths', async () => {
    const files = { 'a/HEAD': HEAD, 'a/config': including('/home/me/app/b') + including('../b') };
    expect(await check({ ...files, b: RUNS }, { folder: null })).toEqual([
      'low git-elsewhere a/config:2',
      'high git-config b:2',
    ]);
    const out = { 'a/HEAD': HEAD, 'a/config': including('../../app/b'), b: RUNS };
    expect(await check(out, { folder: null })).toEqual(['low git-elsewhere a/config:2']);
  });
});
