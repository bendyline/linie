import { readFileSync, readdirSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Engine } from '../index.ts';
import { readIndex } from './index-file.ts';
import { type TestRepository, makeRepository } from './test-repository.ts';

let repo: TestRepository;
let engine: Engine;

beforeEach(() => {
  repo = makeRepository();
  engine = new Engine({ home: join(repo.scratch, 'home') });
});

afterEach(async () => {
  await engine.close();
  repo.remove();
});

const changed = (id: string) =>
  engine.diff(id).changes.map((change) => `${change.type} ${change.path}`);

describe('the git index', () => {
  it.each([2, 3, 4])('reads version %i as git wrote it', (version) => {
    repo.commit('start', { 'a.txt': 'a', 'deep/er/b.txt': 'b', 'deep/c.txt': 'c' });
    repo.git('update-index', '--index-version', String(version));
    repo.write({ 'x.txt': 'x' });
    repo.git('add', '-N', 'x.txt');
    const entries = readIndex(readFileSync(join(repo.folder, '.git', 'index')), 20);
    expect(entries.map((entry) => `${entry.path} ${entry.intentToAdd}`)).toEqual([
      'a.txt false',
      'deep/c.txt false',
      'deep/er/b.txt false',
      'x.txt true',
    ]);
    expect(entries[0]?.id).toBe(repo.git('rev-parse', 'HEAD:a.txt'));
  });
});

describe('work that is not committed', () => {
  it('compares tracked files with the last commit, and leaves untracked ones to the folder scan', async () => {
    repo.commit('start', { 'keep.js': 'ok()', 'edit.js': 'ok()', 'gone.js': 'eval(one)' });
    repo.write({ 'edit.js': 'eval(atob(x))', 'gone.js': null, 'untracked.js': 'eval(atob(y))' });
    repo.write({ 'added.js': 'more()' });
    repo.git('add', 'added.js');

    const part = engine.gitWork(repo.folder, false);
    await engine.scan(part.id);
    expect(changed(part.id)).toEqual(['added added.js', 'modified edit.js', 'removed gone.js']);
    const { findings, changes } = engine.result(part.id);
    expect(
      findings.filter((item) => changes?.added.includes(item.fingerprint)).map((item) => item.path),
    ).toEqual(['edit.js']);
    expect(changes?.resolved.map((item) => item.path)).toEqual(['gone.js']);

    // Unchanged work records nothing new; a further edit does.
    await engine.scan(part.id);
    expect(engine.store.listSnapshots(part.id)).toHaveLength(2);
    repo.write({ 'keep.js': 'changed()' });
    await engine.scan(part.id);
    expect(changed(part.id)).toContain('modified keep.js');
  });

  it('compares only what is staged, when asked', async () => {
    repo.commit('start', { 'a.js': 'ok()', 'b.js': 'ok()' });
    repo.write({ 'a.js': 'eval(atob(x))', 'b.js': 'eval(atob(y))' });
    repo.git('add', 'a.js');
    const part = engine.gitWork(repo.folder, true);
    await engine.scan(part.id);
    expect(changed(part.id)).toEqual(['modified a.js']);
  });

  it('ignores a file that only looks changed', async () => {
    repo.commit('start', { 'a.js': 'one\ntwo\n' });
    const past = statSync(join(repo.folder, 'a.js')).mtime.getTime() / 1000 + 5;
    // Line endings that Windows checks out, at a time git did not see.
    repo.write({ 'a.js': 'one\r\ntwo\r\n' });
    utimesSync(join(repo.folder, 'a.js'), past, past);
    const part = engine.gitWork(repo.folder, false);
    await engine.scan(part.id);
    expect(changed(part.id)).toEqual([]);
  });

  it('writes nothing into the repository', async () => {
    repo.commit('start', { 'a.js': 'ok()' });
    repo.write({ 'a.js': 'changed()' });
    const before = listing(join(repo.folder, '.git'));
    await engine.scan(engine.gitWork(repo.folder, false).id);
    expect(listing(join(repo.folder, '.git'))).toEqual(before);
  });
});

function listing(folder: string, prefix = ''): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? listing(join(folder, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name} ${statSync(join(folder, entry.name)).mtimeMs}`],
  );
}
