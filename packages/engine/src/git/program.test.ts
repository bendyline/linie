import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Engine } from '../index.ts';
import { locateGit } from './locate.ts';
import { GitProgram } from './program.ts';
import { type TestRepository, gitVersion, makeRepository } from './test-repository.ts';

const version = gitVersion();
const atLeast = (major: number, minor: number) =>
  version !== null && (version[0] > major || (version[0] === major && version[1] >= minor));
const git = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();

let repo: TestRepository | null = null;

afterEach(() => repo?.remove());

function program(folder: string, checkSettings = true): GitProgram {
  const location = locateGit(folder);
  if (!location) throw new Error('no repository');
  return new GitProgram(location, {
    program: git,
    home: join(folder, '..', 'home'),
    checkSettings,
  });
}

describe.runIf(atLeast(2, 45))('git, where Linie cannot read a repository itself', () => {
  it.each([
    ['SHA-256 object names', ['--object-format=sha256'], 'sha256'],
    ['branches in a reftable', ['--ref-format=reftable'], 'sha1'],
  ])('compares a branch in a repository with %s, once allowed', async (_name, init, hash) => {
    repo = makeRepository(init);
    repo.commit('start', { 'a.js': 'ok()', 'old.js': 'eval(one)' });
    repo.git('checkout', '-q', '-b', 'feature');
    repo.commit('work', { 'b.js': 'eval(atob(x))', 'old.js': null });

    const engine = new Engine({ home: join(repo.scratch, 'home'), findProgram: () => git });
    try {
      expect(engine.result.bind(engine)).toBeDefined();
      const refused = engine.programs.gitState(repo.folder);
      expect(refused?.readBy).toBeNull();
      expect(refused?.problem).toContain('linie git allow');

      await engine.allowProgram('git', git);
      const state = engine.programs.gitState(repo.folder);
      expect(state).toMatchObject({
        readBy: 'git',
        branch: 'feature',
        base: 'main',
        problem: null,
      });
      expect(state?.branches.map((branch) => branch.name)).toEqual(['feature', 'main']);

      const part = engine.gitRange(repo.folder);
      await engine.scan(part.id);
      expect(engine.diff(part.id).changes.map((change) => `${change.type} ${change.path}`)).toEqual(
        ['added b.js', 'removed old.js'],
      );
      const source = engine.programs.openGit(repo.folder);
      expect(source.hash).toBe(hash);
      source.close();

      const work = engine.gitWork(repo.folder, false);
      repo.write({ 'a.js': 'changed()' });
      await engine.scan(work.id);
      expect(engine.diff(work.id).changes.map((change) => change.path)).toEqual(['a.js']);
    } finally {
      await engine.close();
    }
  });
});

describe('git and the settings of a repository', () => {
  it('does not run where a setting would start a program', () => {
    repo = makeRepository();
    repo.commit('start', { a: '1' });
    repo.git('config', 'core.fsmonitor', 'touch marker');
    expect(() => program(repo?.folder ?? '')).toThrow('a setting there would start a program');
  });

  it('starts none of them even when the check is off, and changes nothing', () => {
    repo = makeRepository();
    const id = repo.commit('start', { a: '1' });
    repo.commit('two', { a: '2' });
    const marker = join(repo.scratch, 'marker');
    const hook = join(repo.folder, '.git', 'hooks', 'post-checkout');
    writeFileSync(hook, `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 });
    for (const [key, value] of [
      ['core.fsmonitor', `touch ${marker}`],
      ['core.pager', `touch ${marker}`],
      ['diff.external', `touch ${marker}`],
      ['alias.rev-list', `!touch ${marker}`],
    ]) {
      repo.git('config', key as string, value as string);
    }
    const before = listing(join(repo.folder, '.git'));
    const source = program(repo.folder, false);
    expect([...source.changes(id, 'main')].map((change) => change.path)).toEqual(['a']);
    expect(source.commits(id, 'main', 10).map((commit) => commit.subject)).toEqual(['two']);
    expect(source.readFile(source.fileAt('main', 'a')?.id ?? '').toString()).toBe('2');
    expect(source.branch()).toBe('main');
    source.close();
    expect(existsSync(marker)).toBe(false);
    expect(listing(join(repo.folder, '.git'))).toEqual(before);
  });

  it('refuses names that git would take as options', () => {
    repo = makeRepository();
    repo.commit('start', { a: '1' });
    const source = program(repo.folder);
    expect(source.tryResolve('--output=/tmp/x')).toBeNull();
    expect(() => source.resolve('--all')).toThrow('no branch, tag or commit');
  });
});

describe('allowing git', () => {
  it('records nothing for a program at another path', async () => {
    repo = makeRepository();
    const engine = new Engine({ home: join(repo.scratch, 'home'), findProgram: () => git });
    try {
      await expect(engine.allowProgram('git', '/tmp/not-git')).rejects.toThrow('git is not at');
      expect(engine.settings.git).toBeNull();
      await engine.allowProgram('git', git);
      expect(engine.settings.git?.path).toBe(git);
      engine.forgetProgram('git');
      expect(engine.settings.git).toBeNull();
    } finally {
      await engine.close();
    }
  });
});

function listing(folder: string, prefix = ''): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? listing(join(folder, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name} ${statSync(join(folder, entry.name)).mtimeMs}`],
  );
}
