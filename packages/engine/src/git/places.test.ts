import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Engine } from '../index.ts';
import { type TestRepository, makeRepository } from './test-repository.ts';

// Nothing here ever runs these. Git is only used to make the repositories.
const RUNS = '[core]\n\tfsmonitor = ./run.sh\n';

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

const projects = new Map<string, string>();

async function scan(folder: string) {
  const id = projects.get(folder) ?? engine.addFolder(folder).id;
  projects.set(folder, id);
  await engine.scan(id);
  return engine.result(id);
}

const git = ({ findings }: { findings: { rule: string; path: string }[] }) =>
  findings
    .filter(({ rule }) => rule.startsWith('autorun/git-'))
    .map(({ rule, path }) => `${rule} ${path}`);

/** A repository in a folder with another name, with files that keep its empty folders in a clone. */
function embed(path: string, settings = ''): void {
  repo.git('init', '-q', '--bare', '-b', 'main', path);
  appendFileSync(join(repo.folder, path, 'config'), settings);
  repo.write({ [`${path}/objects/keep`]: '', [`${path}/refs/keep`]: '' });
}

describe('places that git reads beside `.git`', () => {
  it('finds a program in a file that the settings include', async () => {
    repo.commit('start', { 'git.inc': RUNS });
    expect(git(await scan(repo.folder))).toEqual([]);
    repo.git('config', 'include.path', '../git.inc');
    const result = await scan(repo.folder);
    expect(git(result)).toEqual(['autorun/git-config git.inc']);
    expect(result.findings[0]).toMatchObject({ line: 2, evidence: 'fsmonitor = ./run.sh' });
  });

  it('finds a program where a `.git` file leads', async () => {
    embed('assets/repo', RUNS);
    repo.write({ 'lib/.git': 'gitdir: ../assets/repo\n' });
    expect(git(await scan(join(repo.folder, 'lib')))).toEqual(['autorun/git-elsewhere .git']);
    expect(git(await scan(repo.folder))).toEqual(['autorun/git-config assets/repo/config']);
  });

  it('finds a program in a repository that came with a clone', async () => {
    embed('assets/repo', RUNS);
    repo.commit('start', { 'assets/repo/hooks/post-checkout': '#!/bin/sh\n./run.sh\n' });
    const clone = join(repo.scratch, 'clone');
    repo.git('clone', '-q', repo.folder, clone);
    const found = [
      'autorun/git-config assets/repo/config',
      'autorun/git-hook assets/repo/hooks/post-checkout',
    ];
    expect(git(await scan(clone))).toEqual(found);
  });

  it('accepts submodules, worktrees and harmless repositories', async () => {
    embed('test/fixtures/repo.git');
    repo.commit('start', { 'a.js': 'ok()' });
    const library = makeRepository();
    try {
      library.commit('lib', { 'lib.js': 'x' });
      const from = ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', library.folder];
      repo.git(...from, 'vendor/lib');
    } finally {
      library.remove();
    }
    repo.git('worktree', 'add', '-q', '-b', 'inside', join(repo.folder, 'trees', 'inside'));
    repo.git('worktree', 'add', '-q', '-b', 'side', join(repo.scratch, 'side'));
    for (const folder of [
      repo.folder,
      join(repo.folder, 'vendor/lib'),
      join(repo.scratch, 'side'),
    ]) {
      expect(git(await scan(folder))).toEqual([]);
    }
  });

  it('tells what is new since the last scan, and what is gone', async () => {
    embed('repo');
    await scan(repo.folder);
    const config = join(repo.folder, 'repo/config');
    writeFileSync(config, RUNS);
    const { findings, changes } = await scan(repo.folder);
    expect(git({ findings })).toEqual(['autorun/git-config repo/config']);
    expect(changes?.added).toEqual([findings[0]?.fingerprint]);
    writeFileSync(config, '');
    const after = await scan(repo.folder);
    expect(git(after)).toEqual([]);
    expect(git({ findings: after.changes?.resolved ?? [] })).toEqual([
      'autorun/git-config repo/config',
    ]);
  });

  it('starts over when the results are discarded', async () => {
    embed('repo', RUNS);
    await scan(repo.folder);
    const id = projects.get(repo.folder) as string;
    engine.discardResults(id);
    expect(git(engine.result(id))).toEqual([]);
    await engine.scan(id);
    expect(git(engine.result(id))).toEqual(['autorun/git-config repo/config']);
  });

  it('finds one that a branch adds', async () => {
    repo.commit('start', { 'a.js': 'ok()' });
    repo.git('checkout', '-q', '-b', 'feature');
    embed('repo', RUNS);
    repo.commit('work', {});
    const part = engine.gitRange(engine.addFolder(repo.folder).id);
    await engine.scan(part.id);
    const { findings, changes } = engine.result(part.id);
    expect(git({ findings })).toEqual(['autorun/git-config repo/config']);
    expect(changes?.added).toContain(findings[0]?.fingerprint);
  });
});
