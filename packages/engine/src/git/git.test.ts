import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Engine } from '../index.ts';
import { GitRepository, applyDelta } from './repository.ts';

let scratch: string;
let folder: string;
let clock: number;

/** These repositories are made here, so running git in them is safe. */
function git(...args: string[]): string {
  clock += 60;
  const date = `${clock} +0000`;
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: join(scratch, 'none'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  };
  const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];
  return execFileSync('git', [...identity, ...args], { cwd: folder, env, encoding: 'utf8' }).trim();
}

function commit(message: string, files: Record<string, string | null>): string {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) {
      git('rm', '-q', path);
      continue;
    }
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
  git('add', '-A');
  git('commit', '-q', '-m', message);
  return git('rev-parse', 'HEAD');
}

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-git-')));
  folder = join(scratch, 'repo');
  mkdirSync(folder);
  clock = 1_700_000_000;
  git('init', '-q', '-b', 'main');
});

afterEach(() => rmSync(scratch, { recursive: true, force: true }));

const long = (note: string) => `${'line of text\n'.repeat(500)}${note}\n`;

describe('GitRepository', () => {
  it.each([
    ['loose objects', []],
    ['packs with deltas', ['gc', '-q', '--aggressive', '--prune=now']],
  ])('reads the same as git from %s', (_name, pack) => {
    commit('one', { 'a.txt': long('1'), 'b/c.txt': 'c', 'gone.txt': 'x', 'größe.txt': 'ü' });
    const first = git('rev-parse', 'HEAD');
    commit('two', { 'a.txt': long('2'), 'b/d.txt': 'd', 'gone.txt': null, empty: '' });
    commit('three', { 'a.txt': long('3') });
    if (pack.length > 0) git(...pack);

    const repository = new GitRepository(folder);
    const head = repository.resolve('main');
    expect(head).toBe(git('rev-parse', 'HEAD'));
    const changes = [...repository.changes(first, head)];
    expect(
      changes.map(({ path, from, to }) => `${path} ${from ? 'was' : ''}${to ? 'is' : ''}`),
    ).toEqual(['a.txt wasis', 'b/d.txt is', 'empty is', 'gone.txt was']);
    const a = changes[0];
    expect(repository.readFile(a?.from?.id ?? '').toString()).toBe(long('1'));
    expect(repository.readFile(a?.to?.id ?? '').toString()).toBe(long('3'));
    repository.close();
  });

  it('finds branches, tags and commits, also after git packed them', () => {
    const id = commit('one', { a: '1' });
    git('tag', '-a', 'v1', '-m', 'first');
    git('branch', 'feature/x');
    const names = ['HEAD', 'main', 'feature/x', 'v1', 'refs/heads/main', id];
    const all = () => {
      const repository = new GitRepository(folder);
      const ids = names.map((name) => repository.resolve(name));
      expect(() => repository.resolve('nope')).toThrow('no branch, tag or commit');
      expect(() => repository.resolve('../../x')).toThrow('no branch, tag or commit');
      repository.close();
      return ids;
    };
    expect(new Set(all())).toEqual(new Set([id]));
    git('pack-refs', '--all');
    expect(new Set(all())).toEqual(new Set([id]));
  });

  it('works in a linked worktree', () => {
    const id = commit('one', { a: '1' });
    git('worktree', 'add', '-q', '-b', 'side', join(scratch, 'side'));
    const repository = new GitRepository(join(scratch, 'side'));
    expect(repository.resolve('HEAD')).toBe(id);
    repository.close();
  });

  it('refuses damaged data instead of trusting it', () => {
    expect(() => applyDelta(Buffer.from('abc'), Buffer.from([9, 3, 3]))).toThrow('damaged');
    expect(() => applyDelta(Buffer.from('abc'), Buffer.from([3, 9, 1, 65]))).toThrow('damaged');
    expect(() => applyDelta(Buffer.from('abc'), Buffer.from([3, 1, 0]))).toThrow('damaged');
    expect(() => new GitRepository(scratch)).toThrow('not in a git repository');
  });
});

describe('comparing a branch', () => {
  it('reports what the branch brings and fixes, and nothing that main did', async () => {
    commit('start', { 'old.js': 'eval(one)', 'same.js': 'eval(two)', 'fix.js': 'eval(three)' });
    git('checkout', '-q', '-b', 'feature');
    commit('work', {
      'new.js': 'eval(atob(x))',
      'fix.js': 'safe()',
      'old.js': '// note\neval(one)',
    });
    git('checkout', '-q', 'main');
    commit('meanwhile', { 'main.js': 'eval(atob(y))' });

    const engine = new Engine({ home: join(scratch, 'home') });
    const corpus = engine.gitRange(folder, 'main', 'feature');
    await engine.scan(corpus.id);
    const { findings, changes } = engine.result(corpus.id);
    const added = findings.filter((finding) => changes?.added.includes(finding.fingerprint));
    expect(added.map((finding) => finding.path)).toEqual(['new.js']);
    expect(changes?.resolved.map((finding) => finding.path)).toEqual(['fix.js']);
    expect(engine.diff(corpus.id).changes.map((change) => change.path)).toEqual([
      'fix.js',
      'new.js',
      'old.js',
    ]);

    // Nothing new on the branch, nothing new in the history.
    await engine.scan(corpus.id);
    expect(engine.store.listSnapshots(corpus.id)).toHaveLength(2);
    await engine.close();
  });
});
