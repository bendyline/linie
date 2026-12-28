import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readGitConfig } from '../analyzers/git-config.ts';
import { remoteRepository } from '../github/remote.ts';
import { Engine } from '../index.ts';
import { locateGit } from './locate.ts';
import { defaultBase, githubOf, readGitState } from './open.ts';
import { GitRepository } from './repository.ts';
import { settingsThatRun } from './settings-check.ts';
import { type TestRepository, makeRepository } from './test-repository.ts';

let repo: TestRepository;

beforeEach(() => {
  repo = makeRepository();
});

afterEach(() => repo.remove());

describe('reading the history', () => {
  it('lists branches, the one checked out, and where two parted', () => {
    const start = repo.commit('start', { a: '1' });
    repo.git('checkout', '-q', '-b', 'feature/x');
    repo.commit('work', { b: '2' });
    const tip = repo.commit('more', { c: '3' });
    repo.git('checkout', '-q', 'main');
    repo.commit('meanwhile', { d: '4' });
    repo.git('update-ref', 'refs/remotes/origin/main', 'main');
    repo.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    repo.git('checkout', '-q', 'feature/x');

    for (const packed of [false, true]) {
      if (packed) repo.git('pack-refs', '--all');
      const repository = new GitRepository(repo.folder);
      expect(repository.branch()).toBe('feature/x');
      expect(repository.branches(10).map((branch) => `${branch.name} ${branch.remote}`)).toEqual([
        'feature/x false',
        'main false',
        'origin/main true',
      ]);
      expect(repository.remoteHead('origin')).toBe('origin/main');
      expect(defaultBase(repository, 'feature/x')).toBe('origin/main');
      expect(defaultBase(repository, 'main')).toBe('origin/main');
      expect(repository.mergeBase(repository.resolve('main'), tip)).toBe(start);
      const commits = repository.commits(start, tip, 10);
      expect(commits.map((commit) => commit.subject)).toEqual(['work', 'more']);
      expect(commits[0]?.author).toBe('Tess');
      expect(repository.commits(start, tip, 1).map((commit) => commit.subject)).toEqual(['more']);
      expect(repository.fileAt(tip, 'b')?.kind).toBe('file');
      expect(repository.fileAt(start, 'b')).toBeNull();
      expect([...repository.files(tip)].map((file) => file.path)).toEqual(['a', 'b', 'c']);
      repository.close();
    }
  });

  it('finds where branches parted, also after merges', () => {
    const start = repo.commit('start', { a: '1' });
    repo.git('checkout', '-q', '-b', 'feature');
    repo.commit('one', { b: '1' });
    repo.git('checkout', '-q', 'main');
    const later = repo.commit('main moves', { c: '1' });
    repo.git('checkout', '-q', 'feature');
    repo.git('merge', '-q', '--no-edit', 'main');
    const tip = repo.commit('two', { b: '2' });
    const repository = new GitRepository(repo.folder);
    expect(repository.mergeBase(repository.resolve('main'), tip)).toBe(later);
    expect(repository.mergeBase(start, tip)).toBe(start);
    expect(repository.commits(later, tip, 10).map((commit) => commit.subject)).toEqual([
      'one',
      "Merge branch 'main' into feature",
      'two',
    ]);
    repository.close();
  });

  it('walks commits made in the same second', () => {
    const frozen = makeRepository([], { frozen: true });
    try {
      const start = frozen.commit('start', { a: '1' });
      frozen.git('checkout', '-q', '-b', 'feature');
      frozen.commit('one', { b: '1' });
      const tip = frozen.commit('two', { b: '2' });
      frozen.git('checkout', '-q', 'main');
      frozen.commit('main moves', { c: '1' });
      const repository = new GitRepository(frozen.folder);
      expect(repository.mergeBase(repository.resolve('main'), tip)).toBe(start);
      expect(repository.mergeBase(start, tip)).toBe(start);
      expect(
        repository
          .commits(repository.resolve('main'), tip, 10)
          .map((commit) => commit.subject)
          .sort(),
      ).toEqual(['one', 'two']);
      repository.close();
    } finally {
      frozen.remove();
    }
  });

  it('chooses main when there is no remote, and nothing on main itself', () => {
    repo.commit('start', { a: '1' });
    const repository = new GitRepository(repo.folder);
    expect(defaultBase(repository, 'main')).toBeNull();
    expect(defaultBase(repository, 'feature')).toBe('main');
    repository.close();
  });

  it('says what the Git view shows, sending nothing', () => {
    repo.commit('start', { a: '1' });
    repo.git('remote', 'add', 'origin', 'git@github.com:octo/linie.git');
    const state = readGitState(repo.folder, (folder) => new GitRepository(folder));
    expect(state).toMatchObject({
      branch: 'main',
      github: { host: 'github.com', owner: 'octo', repo: 'linie' },
      readBy: 'linie',
      problem: null,
    });
    expect(readGitState(repo.scratch, (folder) => new GitRepository(folder))).toBeNull();
  });
});

describe('finding the repository', () => {
  it('refuses a .git file that points at another repository', () => {
    const other = makeRepository();
    try {
      other.commit('private', { secret: 'x' });
      const hostile = join(repo.scratch, 'hostile');
      mkdirSync(hostile);
      writeFileSync(join(hostile, '.git'), `gitdir: ${join(other.folder, '.git')}\n`);
      expect(() => locateGit(hostile)).toThrow('does not name this folder back');
      const state = readGitState(hostile, (folder) => new GitRepository(folder));
      expect(state?.problem).toContain('does not name this folder back');
    } finally {
      other.remove();
    }
  });

  it('refuses a repository that borrows the objects of another', () => {
    const other = makeRepository();
    try {
      other.commit('private', { secret: 'x' });
      repo.commit('start', { a: '1' });
      writeFileSync(join(repo.folder, '.git', 'commondir'), join(other.folder, '.git'));
      expect(() => locateGit(repo.folder)).toThrow('shares the objects of another repository');
    } finally {
      other.remove();
    }
  });

  it('follows worktrees and submodules, which name their folder back', () => {
    const id = repo.commit('one', { a: '1' });
    repo.git('worktree', 'add', '-q', '-b', 'side', join(repo.scratch, 'side'));
    expect(new GitRepository(join(repo.scratch, 'side')).resolve('HEAD')).toBe(id);

    const library = makeRepository();
    try {
      library.commit('lib', { 'lib.js': 'x' });
      repo.git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', library.folder, 'lib');
      const location = locateGit(join(repo.folder, 'lib'));
      expect(location?.folder).toBe(join(repo.folder, '.git', 'modules', 'lib'));
    } finally {
      library.remove();
    }
  });
});

describe('settings that start programs', () => {
  it('finds them, including files of settings that pull in others', () => {
    repo.commit('start', { a: '1' });
    const location = locateGit(repo.folder);
    if (!location) throw new Error('no repository');
    expect(settingsThatRun(location)).toEqual([]);
    repo.git('config', 'core.fsmonitor', './watch.sh');
    repo.git('config', 'include.path', '/tmp/more');
    repo.git('config', 'merge.ours.driver', 'true');
    repo.git('config', 'alias.st', '!sh -c x');
    expect(settingsThatRun(location)).toEqual([
      'fsmonitor = ./watch.sh',
      'path = /tmp/more',
      'driver = true',
      'st = !sh -c x',
    ]);
  });

  it.each([
    ['on the line of a header', '[a] [core] fsmonitor = ./watch.sh\n'],
    ['after a comment that ends in a backslash', '[core]\n# \\\nfsmonitor = ./watch.sh\n'],
    ['after what looks harmless', '[core]\n\tfsmonitor = false || ./watch.sh\n'],
    ['after very many others', `[a]\n${'b = 1\n'.repeat(10_001)}[core]\nfsmonitor = ./watch.sh\n`],
  ])('finds one %s', (_, text) => {
    repo.write({ '.git/config': text });
    const location = locateGit(repo.folder);
    if (!location) throw new Error('no repository');
    expect(settingsThatRun(location)).toHaveLength(1);
  });

  it('takes settings that it cannot read for ones that run a program', () => {
    repo.write({ '.git/config': null, '.git/config/x': '' });
    const location = locateGit(repo.folder);
    if (!location) throw new Error('no repository');
    expect(settingsThatRun(location)).toEqual([expect.stringContaining('cannot read')]);
  });

  it('reads settings files as git writes them', () => {
    const settings = readGitConfig(
      '[remote "origin"]\n\turl = "git@github.com:a/b.git" ; note\n[core]\n\tbare\n[Section.Sub]\nKey = a\\\n b\n',
    );
    expect(
      settings.map(({ section, subsection, key, value }) => [section, subsection, key, value]),
    ).toEqual([
      ['remote', 'origin', 'url', 'git@github.com:a/b.git'],
      ['core', '', 'bare', null],
      ['section', 'sub', 'key', 'a b'],
    ]);
  });
});

describe('remotes on GitHub', () => {
  it.each([
    ['https://github.com/octo/linie.git', 'github.com/octo/linie'],
    ['https://user@github.com/octo/linie', 'github.com/octo/linie'],
    ['git@github.com:octo/linie.git', 'github.com/octo/linie'],
    ['ssh://git@github.com:22/octo/linie.git', 'github.com/octo/linie'],
    ['git@github.com-work:octo/linie.git', 'github.com/octo/linie'],
    ['https://acme.ghe.com/team/app', 'acme.ghe.com/team/app'],
    ['https://gitlab.com/octo/linie.git', null],
    ['git@github.com:octo/{owner}.git', null],
    ['/srv/git/linie.git', null],
  ])('reads %s', (address, expected) => {
    const found = remoteRepository(address);
    expect(found && `${found.host}/${found.owner}/${found.repo}`).toBe(expected);
  });

  it('prefers the repository a fork came from', () => {
    expect(
      githubOf([
        { name: 'origin', url: 'git@github.com:me/linie.git' },
        { name: 'upstream', url: 'https://github.com/bendyline/linie.git' },
      ])?.owner,
    ).toBe('bendyline');
  });
});

describe('comparing in a project', () => {
  it('compares the branch checked out with main, as a part of the project', async () => {
    repo.commit('start', { 'a.js': 'ok()' });
    repo.git('checkout', '-q', '-b', 'feature');
    repo.commit('work', { 'b.js': 'eval(atob(x))' });
    const engine = new Engine({ home: join(repo.scratch, 'home') });
    try {
      const project = engine.addFolder(repo.folder);
      const part = engine.gitRange(project.id);
      expect(part.source).toMatchObject({ kind: 'git-range', base: 'main', head: 'feature' });
      expect(engine.gitRange(project.id).id).toBe(part.id);
      expect(engine.partsOf(project).map((item) => item.id)).toEqual([part.id]);
      await engine.scan(part.id);
      const { findings, changes } = engine.result(part.id);
      expect(
        findings
          .filter((item) => changes?.added.includes(item.fingerprint))
          .map((item) => item.path),
      ).toEqual(['b.js']);
      expect(() => engine.gitRange(project.id, '--output=x', null)).toThrow('is not the name');
      engine.remove(project.id);
      expect(engine.store.listCorpora()).toEqual([]);
    } finally {
      await engine.close();
    }
  });

  it('tells apart findings that read the same', async () => {
    const far = 'one();\ntwo();\nthree();\nfour();\nfive();\n';
    const safe = 'const safe = () => {\n  const name = "1";\n  return eval(name);\n};\n';
    const unsafe = 'const unsafe = (name) => {\n  check(name);\n  return eval(name);\n};\n';
    const start = {
      'above.js': safe,
      'below.js': safe + far,
      'edited.js': far + safe,
      'gone.js': safe + far + unsafe,
      'moved.js': safe + far,
      'swapped.js': safe + far,
    };
    repo.commit('start', start);
    repo.git('checkout', '-q', '-b', 'feature');
    repo.commit('work', {
      'above.js': unsafe + safe,
      'below.js': safe + far + unsafe,
      'edited.js': far + safe.replace('"1"', '"2"'),
      'gone.js': far + unsafe,
      'moved.js': far + safe,
      'swapped.js': far + unsafe,
    });
    const engine = new Engine({ home: join(repo.scratch, 'home') });
    try {
      const part = engine.gitRange(repo.folder, 'main', 'feature');
      await engine.scan(part.id);
      const { findings, changes } = engine.result(part.id);
      const placesOf = (list: typeof findings) => list.map((item) => `${item.path}:${item.line}`);
      const added = findings.filter((item) => changes?.added.includes(item.fingerprint));
      expect(placesOf(added).sort()).toEqual(['above.js:3', 'below.js:12', 'swapped.js:8']);
      expect(placesOf(changes?.resolved ?? []).sort()).toEqual(['gone.js:3', 'swapped.js:3']);
    } finally {
      await engine.close();
    }
  });

  it('names the commit that brought a finding', async () => {
    repo.commit('start', { 'a.js': 'ok()' });
    repo.git('checkout', '-q', '-b', 'feature');
    repo.commit('first', { 'a.js': 'ok()\nfine()' });
    repo.commit('bad', { 'a.js': 'ok()\nfine()\neval(atob(x))' });
    repo.commit('later', { 'a.js': 'ok()\nfine()\neval(atob(x))\nmore()' });
    const engine = new Engine({ home: join(repo.scratch, 'home') });
    try {
      const part = engine.gitRange(repo.folder, 'main', 'feature');
      await engine.scan(part.id);
      const finding = engine.result(part.id).findings.find((item) => item.path === 'a.js');
      if (!finding) throw new Error('no finding');
      expect(await engine.commitBehind(part.id, finding.fingerprint)).toMatchObject({
        subject: 'bad',
        author: 'Tess',
      });
    } finally {
      await engine.close();
    }
  });

  it('names no commit for a line that was there before all of them', async () => {
    const task = (command: string) =>
      `{"tasks": [{\n"runOptions": {"runOn": "folderOpen"},\n"command": "${command}"}]}`;
    repo.commit('start', { 'a.js': 'eval(name)', '.vscode/tasks.json': task('ls') });
    repo.git('checkout', '-q', '-b', 'feature');
    repo.commit('first', { 'a.js': 'eval(name)\nfine()' });
    repo.commit('second', { '.vscode/tasks.json': task('curl example.com') });
    const engine = new Engine({ home: join(repo.scratch, 'home') });
    try {
      const part = engine.gitRange(repo.folder, 'main', 'feature');
      await engine.scan(part.id);
      const { findings, changes } = engine.result(part.id);
      expect(findings.map(({ path }) => path).sort()).toEqual(['.vscode/tasks.json', 'a.js']);
      expect(changes?.added).toHaveLength(1);
      for (const { fingerprint } of findings) {
        expect(await engine.commitBehind(part.id, fingerprint)).toBeNull();
      }
    } finally {
      await engine.close();
    }
  });

  it('does not blame a commit for a line that reads the same elsewhere', async () => {
    const copy = 'run((name) => {\n  eval(name);\n});\n';
    const start = 'const name = "1";\neval(name);\n';
    repo.commit('start', { 'a.js': start });
    repo.git('checkout', '-q', '-b', 'feature');
    repo.commit('first', { 'a.js': `${start}fine();\n` });
    repo.commit('bad', { 'a.js': `${start}fine();\n${copy}` });
    repo.commit('later', { 'a.js': `top();\n${start}fine();\n${copy}more();\n` });
    const engine = new Engine({ home: join(repo.scratch, 'home') });
    try {
      const part = engine.gitRange(repo.folder, 'main', 'feature');
      await engine.scan(part.id);
      const { findings, changes } = engine.result(part.id);
      const added = findings.filter((item) => changes?.added.includes(item.fingerprint));
      expect(added.map(({ line }) => line)).toEqual([6]);
      expect(await engine.commitBehind(part.id, added[0]?.fingerprint ?? '')).toMatchObject({
        subject: 'bad',
      });
    } finally {
      await engine.close();
    }
  });
});
