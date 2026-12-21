import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { delimiter, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Engine } from '@bendyline/linie-engine';
import { _electron, expect, test } from '@playwright/test';
import { gitVersion, makeRepository } from '../../engine/src/git/test-repository.ts';
import type { FakePullRequest } from '../../engine/src/github/fake-github.ts';

const START = { 'src/app.js': 'export const a = 1;\n' };
const PULL: FakePullRequest = {
  number: 1,
  title: 'Fix things',
  author: 'someone',
  head: 'fix',
  base: 'main',
  parted: START,
  commits: [{ files: { ...START, 'src/pr.js': 'eval(atob(input));\n' }, message: 'add pr' }],
};

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

test.skip(process.platform === 'win32', 'The stand-in for gh is a shell script.');
test.skip(gitVersion() === null, 'Making the repository takes git.');

test('compares a branch and checks a pull request from the Git tab', async () => {
  const repository = makeRepository();
  const { scratch, folder } = repository;
  const home = join(scratch, 'home');
  repository.commit('start', START);
  repository.git('checkout', '-q', '-b', 'topic');
  repository.commit('risky', { 'src/run.js': 'eval(atob(input));\n' });
  repository.git('remote', 'add', 'origin', 'https://github.com/o/r.git');

  // A gh that answers as GitHub would, from the fake that the engine's tests use. Each start
  // leaves a line, so the test sees where it started and what it was asked.
  const bin = join(scratch, 'bin');
  const log = join(scratch, 'gh.log');
  const script = join(scratch, 'fake-gh.mjs');
  const fake = resolve(import.meta.dirname, '../../engine/src/github/fake-github.ts');
  await mkdir(bin);
  await writeFile(
    script,
    [
      "import { appendFileSync } from 'node:fs';",
      `import { FakeGitHub } from ${JSON.stringify(pathToFileURL(fake).href)};`,
      'const github = new FakeGitHub();',
      `github.add('o', 'r', ${JSON.stringify(PULL)});`,
      'const args = process.argv.slice(2);',
      `appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, cwd: process.cwd() }) + '\\n');`,
      "const result = await github.run({ program: 'gh', args, env: {}, cwd: process.cwd(), timeoutMs: 0, maxOutputBytes: 0 });",
      'process.stdout.write(result.stdout);',
      'process.stderr.write(result.stderr);',
      'process.exitCode = result.code ?? 1;',
    ].join('\n'),
  );
  const gh = join(bin, 'gh');
  await writeFile(gh, `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(script)} "$@"\n`);
  await chmod(gh, 0o755);
  const calls = async () =>
    (await readFile(log, 'utf8').catch(() => ''))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { args: string[]; cwd: string });

  const engine = new Engine({ home });
  await engine.scan(engine.addFolder(folder).id);
  await engine.close();

  const app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron') as string,
    args: [resolve(import.meta.dirname, '..'), `--user-data-dir=${join(scratch, 'profile')}`],
    env: {
      ...(process.env as Record<string, string>),
      LINIE_HOME: home,
      PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
    },
  });
  try {
    const page = await app.firstWindow();
    const picture = async (name: string) => {
      const pictures = process.env.LINIE_SCREENSHOTS;
      if (pictures) await page.screenshot({ path: join(pictures, `git-${name}.png`) });
    };
    await app.evaluate(({ dialog }, fakeGh) => {
      const asked: string[] = [];
      Object.assign(globalThis, { asked });
      Object.assign(dialog, {
        showMessageBox: async (
          _window: unknown,
          { message, detail }: { message: string; detail?: string },
        ) => {
          asked.push(message);
          // Never the real gh of whoever runs this. The first time, the user does not want it.
          const yes = (detail ?? '').startsWith(fakeGh) && asked.length > 1;
          return { response: yes ? 0 : 1 };
        },
      });
    }, gh);
    const asked = () => app.evaluate(() => Reflect.get(globalThis, 'asked') as string[]);
    const saved = async () =>
      JSON.parse(await readFile(join(home, 'settings.json'), 'utf8').catch(() => '{}'));
    const sidebar = page.getByRole('navigation', { name: 'What Linie checks' });
    const tabs = page.getByRole('navigation', { name: 'Views' });
    const main = page.getByRole('main');
    const git = main.getByRole('region', { name: 'Git' });

    await sidebar.getByRole('button', { name: /^repo/ }).click();
    await tabs.getByRole('button', { name: 'Git' }).click();
    await expect(git).toContainText('topic is checked out, at commit');
    await expect(git.getByRole('button', { name: 'Connect GitHub…' })).toBeVisible();
    await picture('tab');

    // The branch becomes a part of the project, and is checked at once.
    await git.getByRole('button', { name: 'Compare with main' }).click();
    await expect(page.getByRole('heading', { name: 'repo topic' })).toBeVisible();
    await expect(sidebar.getByRole('listitem').locator('strong')).toHaveText([
      'repo',
      'topic compared with main',
    ]);
    const part = sidebar.getByRole('button', { name: 'repo topic' });
    await expect(part).toContainText(/\d+ findings?,/, { timeout: 20_000 });
    await tabs.getByRole('button', { name: 'Findings' }).click();
    const finding = main.getByRole('article', { name: 'Selected finding' });
    await expect(finding).toContainText('Introduced in');
    await expect(finding).toContainText('risky');

    // Nothing runs gh until the user says so, and the page cannot say it for them.
    await sidebar.getByRole('listitem').first().getByRole('button').click();
    await tabs.getByRole('button', { name: 'Git' }).click();
    await git.getByRole('button', { name: 'Connect GitHub…' }).click();
    await expect.poll(asked).toEqual(['Let Linie use gh to read from GitHub?']);
    await expect(git.getByRole('button', { name: 'Connect GitHub…' })).toBeVisible();
    expect(await calls()).toEqual([]);
    expect((await saved()).github ?? null).toBeNull();
    const answer = await page.evaluate(
      (changes) =>
        Reflect.get(globalThis, 'linieHost')
          .changeSettings(changes)
          .then(
            () => 'changed',
            () => 'refused',
          ),
      { github: { path: gh, since: 1 } },
    );
    expect(answer).toBe('refused');
    expect(await calls()).toEqual([]);

    await git.getByRole('button', { name: 'Connect GitHub…' }).click();
    await expect(git).toContainText('1 open pull request of o/r, as octocat sees them.');
    await expect(git.getByRole('listitem').filter({ hasText: 'Fix things' })).toContainText(
      'fix into main, by someone',
    );
    expect((await saved()).github).toMatchObject({ path: gh });
    await picture('pull-requests');

    await git.getByRole('button', { name: 'Check pull request 1' }).click();
    await expect(page.getByRole('heading', { name: 'repo pull request 1' })).toBeVisible();
    await expect(sidebar.getByRole('button', { name: 'repo pull request 1' })).toContainText(
      /\d+ findings?,/,
      { timeout: 20_000 },
    );

    // Every request was a GET, from an empty folder of Linie's, and is in the network log.
    const made = await calls();
    expect(made.length).toBeGreaterThan(3);
    for (const { args, cwd } of made) {
      expect(args.slice(0, 5)).toEqual(['api', '--hostname', 'github.com', '--method', 'GET']);
      expect(cwd).toBe(join(home, 'programs', 'empty'));
    }
    const egress = await readFile(join(home, 'egress.log'), 'utf8');
    expect(egress.split('\n').filter((line) => line.includes('through gh'))).toHaveLength(
      made.length,
    );

    // The settings show what the user allowed, and end it.
    await page.getByRole('button', { name: 'Settings…' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings).toContainText(gh);
    await settings.getByRole('button', { name: 'Disconnect GitHub' }).click();
    await expect(settings.getByRole('button', { name: 'Disconnect GitHub' })).toHaveCount(0);
    expect((await saved()).github).toBeNull();
  } finally {
    await app.close();
    repository.remove();
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
