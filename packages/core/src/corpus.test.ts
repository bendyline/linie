import { expect, it } from 'vitest';
import { type CorpusSource, isGitsOwn } from './corpus.ts';

const folder: CorpusSource = { kind: 'folder', path: '/app' };

it.each([
  ['.git/config', true],
  ['.git/hooks/lib/run.js', true],
  ['modules/shop/.git/config', true],
  // Windows and macOS take this for the same folder.
  ['.GIT/config', true],
  // A worktree or submodule has a file there.
  ['modules/shop/.git', true],
  ['.github/workflows/ci.yml', false],
  ['.gitignore', false],
  ['shop.git/config', false],
  ['src/.git.ts', false],
])('tells what belongs to git in a folder: %s, %s', (path, isOwn) => {
  expect(isGitsOwn(folder, path)).toBe(isOwn);
});

it('takes nothing for git’s own in what others deliver, where code could hide in it', () => {
  const release: CorpusSource = { kind: 'release', path: '/app.zip', previous: null };
  const packages: CorpusSource = { kind: 'dependencies', path: '/app' };
  const website: CorpusSource = { kind: 'website', url: 'https://shop.example/' };
  for (const source of [release, packages, website]) {
    expect(isGitsOwn(source, '.git/hooks/run.js')).toBe(false);
  }
});
