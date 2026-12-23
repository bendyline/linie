import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiPort, AiRequest } from '../ai/index.ts';
import { type TestRepository, makeRepository } from '../git/test-repository.ts';
import { Engine } from '../index.ts';
import { FakeGitHub } from './fake-github.ts';
import { readAnswer } from './gh.ts';

const MARK = 'ZZ-STRANGER-TEXT-ZZ';
const MODEL = {
  id: 'test:model',
  name: 'Test',
  installed: true,
  downloadBytes: null,
  fit: null,
  recommended: true,
  toolTurns: false,
};

/** A model that finds nothing, and keeps every question it was asked. */
class RecordingAi implements AiPort {
  parallel = 1;
  readonly questions: string[] = [];
  listModels = async () => [MODEL];
  prepareModel = async () => {};
  close = async () => {};
  complete = async ({ system, prompt }: AiRequest) => {
    this.questions.push(`${system}\n${prompt}`);
    const text = JSON.stringify({
      purpose: 'A file.',
      untrustedInput: 'none',
      addressesReviewer: false,
      concerns: [],
    });
    return { text, truncated: false };
  };
}

let repo: TestRepository;
let github: FakeGitHub;
let gh: string;
let engine: Engine;
let ai: RecordingAi;

beforeEach(() => {
  repo = makeRepository();
  repo.commit('start', { 'readme.md': 'hello' });
  repo.git('remote', 'add', 'origin', 'https://github.com/octo/app.git');
  gh = join(repo.scratch, 'bin', 'gh');
  mkdirSync(join(repo.scratch, 'bin'));
  writeFileSync(gh, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  github = new FakeGitHub();
  github.add('octo', 'app', {
    number: 7,
    title: `Fix things ${MARK}`,
    author: `someone-${MARK}`,
    head: `feature-${MARK}`,
    base: 'main',
    parted: { 'fix.js': 'eval(one)', 'same.js': 'ok()' },
    commits: [
      {
        files: { 'fix.js': 'eval(one)', 'same.js': 'ok()', 'a.js': 'fine()' },
        message: `first ${MARK}`,
      },
      {
        files: {
          'same.js': 'ok()',
          'a.js': 'fine()',
          'new.js': 'eval(atob(x))',
          '{branch}.txt': 'curly',
        },
        message: `second ${MARK}`,
      },
    ],
  });
  ai = new RecordingAi();
  engine = new Engine({
    home: join(repo.scratch, 'home'),
    run: github.run,
    findProgram: () => gh,
    ai,
  });
});

afterEach(async () => {
  await engine.close();
  repo.remove();
});

describe('pull requests through gh', () => {
  it('runs nothing before the user allowed gh', async () => {
    await expect(engine.pullRequests(repo.folder)).rejects.toThrow('may not use gh yet');
    const part = engine.pullRequest(repo.folder, 7);
    await expect(engine.scan(part.id)).rejects.toThrow('may not use gh yet');
    expect(github.requests).toEqual([]);
  });

  it('lists them, and checks one as a comparison', async () => {
    expect(await engine.allowProgram('gh', gh)).toBe('octocat');
    const project = engine.addFolder(repo.folder);
    const list = await engine.pullRequests(project.id);
    expect(list).toMatchObject({
      repository: { host: 'github.com', owner: 'octo', repo: 'app' },
      account: 'octocat',
      pullRequests: [{ number: 7, base: 'main', draft: false }],
    });

    const part = engine.pullRequest(project.id, 7);
    expect(part.name).toBe('repo pull request 7');
    expect(engine.partsOf(project).map((item) => item.id)).toEqual([part.id]);
    await engine.scan(part.id);
    expect(engine.diff(part.id).changes.map((change) => `${change.type} ${change.path}`)).toEqual([
      'added a.js',
      'removed fix.js',
      'added new.js',
      'added {branch}.txt',
    ]);
    const { findings, changes } = engine.result(part.id);
    expect(
      findings.filter((item) => changes?.added.includes(item.fingerprint)).map((item) => item.path),
    ).toEqual(['new.js']);
    expect(changes?.resolved.map((item) => item.path)).toEqual(['fix.js']);

    // Each request is a GET that Linie built, from an empty folder, and a line in the log.
    for (const request of github.requests) {
      expect(request.args.slice(0, 7)).toEqual([
        'api',
        '--hostname',
        'github.com',
        '--method',
        'GET',
        '--include',
        request.args[6],
      ]);
      expect(request.args[6]).not.toMatch(/[{}]/);
      expect(request.cwd).toBe(join(repo.scratch, 'home', 'programs', 'empty'));
      expect(request.program).toBe(gh);
    }
    const log = engine.downloader.history(100);
    expect(log).toHaveLength(github.requests.length);
    expect(log.every((entry) => entry.method === 'GET' && entry.why.endsWith('through gh'))).toBe(
      true,
    );
    expect(log.some((entry) => entry.url.includes('/contents/%7Bbranch%7D.txt?ref='))).toBe(true);

    // The same head again reads no file: the pull request, where it parted, and its commits.
    const before = github.requests.length;
    await engine.scan(part.id);
    expect(github.requests.length - before).toBe(3);
    expect(engine.store.listSnapshots(part.id)).toHaveLength(2);
  });

  it('names the commit that brought a finding', async () => {
    await engine.allowProgram('gh', gh);
    const part = engine.pullRequest(repo.folder, 7);
    await engine.scan(part.id);
    const finding = engine.result(part.id).findings.find((item) => item.path === 'new.js');
    expect(await engine.commitBehind(part.id, finding?.fingerprint ?? '')).toMatchObject({
      subject: `second ${MARK}`,
    });
  });

  it('checks the wording of its commit messages, and hands out no message', async () => {
    const author = 'someone';
    github.add('octo', 'app', {
      number: 8,
      title: 'More',
      author,
      head: 'more',
      base: 'main',
      parted: { 'a.js': 'ok()' },
      commits: [{ files: { 'a.js': 'better()' }, message: 'work\n\nThis was dumb.' }],
    });
    await engine.allowProgram('gh', gh);
    const part = engine.pullRequest(repo.folder, 8);
    await engine.scan(part.id);
    const { remarks, added, commits } = engine.wording(part.id);
    expect(commits).toBe(1);
    expect(remarks).toMatchObject([
      { kind: 'mild', term: 'dumb', line: 3, where: { subject: 'work' } },
    ]);
    expect(added).toEqual(remarks.map(({ id }) => id));
  });

  it('never puts what strangers wrote into a question to a model', async () => {
    await engine.allowProgram('gh', gh);
    const part = engine.pullRequest(repo.folder, 7);
    engine.settings = { ...engine.settings, reviewWording: true };
    await engine.scan(part.id, { profile: 'project', model: MODEL.id });
    const isAboutWording = (question: string) => question.includes('"agent-talk"');
    expect(new Set(ai.questions.map(isAboutWording))).toEqual(new Set([true, false]));
    expect(ai.questions.filter((question) => question.includes(MARK))).toEqual([]);
  });

  it('says when gh is not signed in, or no longer where it was allowed', async () => {
    await engine.allowProgram('gh', gh);
    github.signedIn = false;
    await expect(engine.pullRequests(repo.folder)).rejects.toThrow(
      'gh is not signed in to github.com',
    );
    rmSync(gh);
    const count = github.requests.length;
    await expect(engine.pullRequests(repo.folder)).rejects.toThrow('gh is no longer at');
    expect(github.requests).toHaveLength(count);
  });

  it('refuses a project without a remote on GitHub', () => {
    const other = realpathSync(mkdtempSync(join(tmpdir(), 'linie-plain-')));
    try {
      expect(() => engine.pullRequest(other, 1)).toThrow('has no remote on GitHub');
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });
});

describe('answers of gh', () => {
  it('reads the status, and the body after the headers', () => {
    const answer = readAnswer(
      Buffer.from('HTTP/2.0 404 Not Found\r\nA: b\r\n\r\n{"x":1}'),
      'gh: Not Found (HTTP 404)',
    );
    expect(answer.status).toBe(404);
    expect(answer.body.toString()).toBe('{"x":1}');
    expect(readAnswer(Buffer.alloc(0), 'error connecting to api.github.com\nmore').said).toBe(
      'error connecting to api.github.com',
    );
  });
});
