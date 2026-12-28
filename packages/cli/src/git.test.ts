import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_SETTINGS } from '@bendyline/linie';
import { FakeGitHub } from '@bendyline/linie-engine';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProgram } from './index.ts';

let scratch: string;
let project: string;
let github: FakeGitHub;
let gh: string;

/** This repository is made here, so running git in it is safe. */
function git(...args: string[]): void {
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: join(scratch, 'none'),
    GIT_CONFIG_NOSYSTEM: '1',
  };
  const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];
  execFileSync('git', [...identity, ...args], { cwd: project, env });
}

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-cli-git-')));
  project = join(scratch, 'project');
  mkdirSync(project);
  git('init', '-q', '-b', 'main');
  writeFileSync(join(project, 'a.js'), 'ok()');
  git('add', '-A');
  git('commit', '-q', '-m', 'start');
  git('remote', 'add', 'origin', 'git@github.com:octo/app.git');
  gh = join(scratch, 'gh');
  writeFileSync(gh, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  github = new FakeGitHub();
  github.add('octo', 'app', {
    number: 3,
    title: 'Add a thing',
    author: 'someone',
    head: 'thing',
    base: 'main',
    parted: { 'a.js': 'ok()' },
    commits: [{ files: { 'a.js': 'ok()', 'b.js': 'eval(atob(x))' } }],
  });
});

afterEach(() => rmSync(scratch, { recursive: true, force: true }));

async function linie(...args: string[]): Promise<string> {
  let output = '';
  const program = createProgram({
    home: join(scratch, 'home'),
    run: github.run,
    findProgram: (name) => (name === 'gh' ? gh : null),
    write: (text) => {
      output += text;
    },
  });
  await program.parseAsync(args, { from: 'user' });
  return output;
}

describe('linie and git', () => {
  it('compares work that is not committed', async () => {
    writeFileSync(join(project, 'a.js'), 'eval(atob(y))');
    const output = await linie('compare', project, '--uncommitted');
    expect(output).toContain('1 changed file in work not committed, compared with the last commit');
    expect(output).toContain('New findings:');
    expect(await linie('compare', project, '--staged')).toContain('0 changed files');
  });

  it('compares the branch checked out with main', async () => {
    git('checkout', '-q', '-b', 'feature');
    writeFileSync(join(project, 'b.js'), 'eval(atob(z))');
    git('add', '-A');
    git('commit', '-q', '-m', 'work');
    expect(await linie('compare', project)).toContain(
      '1 changed file in feature, compared with main',
    );
  });

  it('fails on another copy of a line that was there before', async () => {
    writeFileSync(join(project, 'a.js'), 'const name = "1";\neval(name);\n');
    git('commit', '-q', '-a', '-m', 'one');
    git('checkout', '-q', '-b', 'feature');
    writeFileSync(
      join(project, 'a.js'),
      'const name = "1";\neval(name);\nrun((name) => {\n  eval(name);\n});\n',
    );
    git('commit', '-q', '-a', '-m', 'two');
    const output = await linie('compare', project, '--fail-on', 'low');
    expect(output).toContain('  a.js:4\n');
    expect(output).not.toContain('a.js:2');
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
  });

  it('fails on new wording when asked to, in files and commit messages', async () => {
    git('checkout', '-q', '-b', 'feature');
    writeFileSync(join(project, 'b.js'), 'ok(2)');
    git('add', '-A');
    git('commit', '-q', '-m', 'work', '-m', 'What a dumb idea.');
    const output = await linie('compare', project);
    expect(output).toContain('New wording to look at:');
    expect(output).toMatch(/commit [0-9a-f]{10}, work {2}id /);
    expect(process.exitCode ?? 0).toBe(0);
    await linie('compare', project, '--fail-on-wording');
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    await linie('compare', project, '--uncommitted', '--fail-on-wording');
    expect(process.exitCode).toBe(0);

    const settings = join(scratch, 'home', 'settings.json');
    writeFileSync(settings, JSON.stringify({ ...DEFAULT_SETTINGS, checkWording: false }));
    await expect(linie('compare', project, '--fail-on-wording')).rejects.toThrow('is off');
  });

  it('reads pull requests only once gh is connected', async () => {
    await expect(linie('pr', project)).rejects.toThrow('linie github connect');
    expect(await linie('github', 'status')).toBe('Linie does not run gh\n');
    expect(await linie('github', 'connect')).toContain('gh is signed in to github.com as octocat');
    expect(await linie('pr', project)).toContain('3  Add a thing  (thing into main, by someone)');
    const checked = await linie('pr', project, '3', '--fail-on', 'medium');
    expect(checked).toContain('1 changed file in pull request 3');
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    await linie('github', 'disconnect');
    expect(await linie('github', 'status')).toBe('Linie does not run gh\n');
  });
});
