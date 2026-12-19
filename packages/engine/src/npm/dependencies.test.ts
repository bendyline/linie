import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { type ScanProgress, type StageCounts, noStages } from '@bendyline/linie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiPort, AiRequest } from '../ai/index.ts';
import { Engine } from '../index.ts';
import { FakeRegistry, type FakeVersion } from './fake-registry.ts';

const PLAIN: FakeVersion = { files: { 'index.js': 'module.exports = 1;' } };
const MODEL = {
  id: 'test:model',
  name: 'Test',
  installed: true,
  downloadBytes: null,
  fit: null,
  recommended: true,
  toolTurns: null,
};

/** Finds nothing, and remembers which files it was given. */
class FakeAi implements AiPort {
  parallel = 1;
  readonly paths: string[] = [];
  listModels = async () => [MODEL];
  prepareModel = async () => {};
  close = async () => {};
  complete = async ({ prompt }: AiRequest) => {
    this.paths.push(JSON.parse(/file is named ("[^"]*")/.exec(prompt)?.[1] ?? '""'));
    const text = JSON.stringify({
      purpose: 'A file.',
      untrustedInput: 'none',
      addressesReviewer: false,
      concerns: [],
    });
    return { text, truncated: false };
  };
}

let scratch: string;
let registry: FakeRegistry;
let ai: FakeAi;
let engine: Engine;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-deps-')));
  registry = new FakeRegistry();
  registry.set('plain', { '1.0.0': PLAIN, '2.0.0': { files: { 'index.js': 'two' } } });
  registry.set('@scope/tool', { '3.0.0': { files: { 'dist/index.js': 'three' } } });
  ai = new FakeAi();
  engine = new Engine({ home: join(scratch, 'home'), fetch: registry.fetch, ai });
});

afterEach(async () => {
  await engine.close();
  rmSync(scratch, { recursive: true, force: true });
});

function write(files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(scratch, path)), { recursive: true });
    writeFileSync(join(scratch, path), content);
  }
}

function project(name: string, ...ids: string[]): string {
  write({ [`${name}/main.js`]: name, [`${name}/package-lock.json`]: registry.lockfile(...ids) });
  return engine.corpusOrFolder(join(scratch, name)).id;
}

const stages = (change: Partial<StageCounts>) => ({ ...noStages(), ...change });
const downloads = () => registry.requests.filter((url) => url.includes('/-/'));
const dependencies = (id: string) => engine.result(id).dependencies;

describe('what a project depends on', () => {
  it('is known without a network, and is not checked unless asked', async () => {
    const id = project('app', 'plain@1.0.0', '@scope/tool@3.0.0');
    await engine.scan(id);
    expect(dependencies(id)).toEqual({
      corpusId: null,
      checkedAt: null,
      stages: stages({ pending: 2 }),
      packages: null,
      unread: [],
    });
    expect(registry.requests).toEqual([]);
    expect(engine.summaries()).toHaveLength(1);
  });

  it('is checked together with the project when asked, and belongs to it', async () => {
    registry.set('thief', { '1.0.0': { files: { 'index.js': 'eval(atob(x))' } } });
    const id = project('app', 'plain@1.0.0', 'thief@1.0.0');
    const scan = await engine.scan(id, { dependencies: true });
    expect(scan).toMatchObject({ corpusId: id, profile: 'light', state: 'done' });

    const found = dependencies(id);
    expect(found?.stages).toEqual(stages({ analyzed: 2 }));
    expect(found?.packages?.map(({ name, verdict }) => [name, verdict])).toEqual([
      ['thief', 'attention'],
      ['plain', 'ok'],
    ]);
    // The findings of the project stay its own.
    expect(engine.result(id).findings).toEqual([]);
    const own = engine.corpus(found?.corpusId ?? '');
    expect(own).toMatchObject({ name: 'app dependencies', source: { kind: 'dependencies' } });
    expect(engine.result(own.id).findings).toHaveLength(1);

    engine.remove(id);
    expect(engine.store.listCorpora()).toEqual([]);
  });

  it('says how far each package is while it works', async () => {
    const id = project('app', 'plain@1.0.0', 'gone@9.9.9');
    const seen: ScanProgress[] = [];
    await engine.scan(id, { dependencies: true, onProgress: (progress) => seen.push(progress) });
    const own = seen.filter(({ part }) => part === undefined);
    const others = seen.filter(({ part }) => part === 'dependencies');
    expect(seen).toEqual([...own, ...others]);
    expect(own.every(({ packages }) => packages === undefined)).toBe(true);
    expect(others[0]).toMatchObject({ stage: 'downloading', total: 2 });
    expect(others.at(-1)?.packages).toEqual(stages({ analyzed: 1, failed: 1 }));
    expect(dependencies(id)?.stages).toEqual(others.at(-1)?.packages);
  });

  it('counts each package once, from all lockfiles that install something', async () => {
    write({
      'app/package-lock.json': registry.lockfile('plain@1.0.0'),
      'app/site/package-lock.json': registry.lockfile('plain@1.0.0', '@scope/tool@3.0.0'),
      'app/test/fixtures/package-lock.json': registry.lockfile('plain@2.0.0'),
    });
    const { id } = engine.corpusOrFolder(join(scratch, 'app'));
    await engine.scan(id);
    expect(dependencies(id)).toMatchObject({ stages: stages({ pending: 2 }), unread: [] });
  });

  it('names every list that it cannot use', async () => {
    const other = registry.lockfile('plain@1.0.0').replace(/sha512-[^"]+/, 'sha512-other');
    write({
      'app/package-lock.json': registry.lockfile('plain@1.0.0'),
      'app/old/package-lock.json': '{"lockfileVersion":1}',
      'app/site/package-lock.json': other,
      'app/tools/uv.lock': 'version = 1',
    });
    const { id } = engine.corpusOrFolder(join(scratch, 'app'));
    await engine.scan(id, { dependencies: true });
    const unread = dependencies(id)?.unread.map(({ path, why }) => [path, why.slice(0, 33)]);
    expect(unread).toEqual([
      ['old/package-lock.json', 'This lockfile is from npm 6 or ol'],
      ['site/package-lock.json', 'It gives another hash than an ear'],
      ['tools/uv.lock', 'Linie cannot check Python package'],
    ]);
    expect(dependencies(id)?.stages).toEqual(stages({ analyzed: 1 }));
  });

  it('is said to be unknown when there is no lockfile', async () => {
    write({ 'lib/package.json': '{"dependencies":{"plain":"^1.0.0"}}', 'none/a.js': '1' });
    const ids = ['lib', 'none'].map((name) => engine.corpusOrFolder(join(scratch, name)).id);
    for (const id of ids) await engine.scan(id, { dependencies: true });
    expect(ids.map((id) => dependencies(id)?.unread[0]?.path)).toEqual(['package.json', undefined]);
    expect(dependencies(ids[1] as string)).toBeNull();
    // Without a package there is nothing to keep track of.
    expect(engine.store.listCorpora()).toHaveLength(2);
    expect(registry.requests).toEqual([]);
  });

  it('keeps a package from another place in view, however odd its version', async () => {
    const lock = [
      'lockfileVersion: 9',
      'packages:',
      '  forked@https://codeload.github.com/a/b/tar.gz/c@d:',
      '    resolution: {tarball: https://codeload.github.com/a/b/tar.gz/c@d}',
    ].join('\n');
    write({ 'app/pnpm-lock.yaml': lock });
    const { id } = engine.corpusOrFolder(join(scratch, 'app'));
    await engine.scan(id);
    expect(dependencies(id)?.stages).toEqual(stages({ failed: 1 }));
    await engine.scan(id, { dependencies: true });
    expect(dependencies(id)?.stages).toEqual(stages({ failed: 1 }));
    expect(dependencies(id)?.packages).toMatchObject([
      {
        name: 'forked',
        version: 'https://codeload.github.com/a/b/tar.gz/c@d',
        verdict: 'unknown',
      },
    ]);
  });

  it('is out of date once a lockfile changes, until the next check', async () => {
    const id = project('app', 'plain@1.0.0');
    await engine.scan(id);
    expect(engine.haveDependenciesChanged(id)).toBe(false);
    await engine.scan(id, { dependencies: true });
    write({ 'app/main.js': 'changed' });
    await engine.scan(id);
    expect(engine.haveDependenciesChanged(id)).toBe(false);

    project('app', 'plain@1.0.0', '@scope/tool@3.0.0');
    await engine.scan(id);
    expect(engine.haveDependenciesChanged(id)).toBe(true);
    expect(dependencies(id)?.stages).toEqual(stages({ analyzed: 1, pending: 1 }));
    expect(dependencies(id)?.packages).toHaveLength(1);

    // A failed attempt counts, or a computer without a network would try for ever.
    registry.broken = 'querybatch';
    const own = dependencies(id)?.corpusId ?? '';
    await expect(engine.scan(own)).rejects.toThrow('api.osv.dev');
    expect(engine.haveDependenciesChanged(id)).toBe(false);
  });
});

describe('what Linie learns about a package', () => {
  it('counts for every project that installs it', async () => {
    await engine.scan(project('first', 'plain@1.0.0'), { dependencies: true });
    expect(downloads()).toHaveLength(1);

    const second = project('second', 'plain@1.0.0', '@scope/tool@3.0.0');
    await engine.scan(second);
    expect(dependencies(second)).toMatchObject({
      corpusId: null,
      stages: stages({ analyzed: 1, pending: 1 }),
    });
    await engine.scan(second, { dependencies: true });
    expect(downloads()).toHaveLength(2);
  });

  it('outlives the project, without the files themselves', async () => {
    const first = project('first', 'plain@1.0.0');
    await engine.scan(first, { profile: 'full', model: MODEL.id });
    const hash = engine.store
      .listFiles(engine.result(dependencies(first)?.corpusId ?? '').snapshot.root)
      .next().value?.hash as string;
    expect(engine.store.getContent(hash)).not.toBeNull();
    engine.remove(first);
    expect(engine.store.getContent(hash)).toBeNull();

    ai.paths.length = 0;
    const second = project('second', 'plain@1.0.0');
    await engine.scan(second);
    expect(dependencies(second)?.stages).toEqual(stages({ reviewed: 1 }));
    // Its files are fetched again, for who wants to look at them. The model need not read them.
    await engine.scan(second, { profile: 'full', model: MODEL.id });
    expect(downloads()).toHaveLength(2);
    expect(engine.store.getContent(hash)).not.toBeNull();
    expect(ai.paths).toEqual(['main.js']);
  });
});

describe('a full scan', () => {
  it('has the model read the project first, then the packages', async () => {
    const id = project('app', 'plain@1.0.0', '@scope/tool@3.0.0');
    const steps: string[] = [];
    await engine.scan(id, {
      profile: 'full',
      model: MODEL.id,
      onProgress: ({ stage, part }) => {
        const step = `${part ?? 'project'} ${stage}`;
        if (steps.at(-1) !== step) steps.push(step);
      },
    });
    // The quick checks of everything come before the first question to a model.
    expect(steps.indexOf('dependencies checking')).toBeLessThan(steps.indexOf('project reviewing'));
    expect(ai.paths[0]).toBe('main.js');
    expect(ai.paths.slice(1).sort()).toEqual([
      '@scope/tool@3.0.0/dist/index.js',
      '@scope/tool@3.0.0/package.json',
      'plain@1.0.0/index.js',
      'plain@1.0.0/package.json',
    ]);
    expect(dependencies(id)?.stages).toEqual(stages({ reviewed: 2 }));
  });

  it('leaves the packages alone when only the project is wanted', async () => {
    const id = project('app', 'plain@1.0.0');
    await engine.scan(id, { profile: 'project', model: MODEL.id });
    expect(ai.paths).toEqual(['main.js']);
    expect(registry.requests).toEqual([]);
    expect(dependencies(id)?.corpusId).toBeNull();
  });

  it('still reviews the project when the packages cannot be fetched, and says so', async () => {
    registry.broken = 'querybatch';
    const id = project('app', 'plain@1.0.0');
    const scan = engine.scan(id, { profile: 'full', model: MODEL.id });
    await expect(scan).rejects.toThrow('api.osv.dev answered 404');
    expect(ai.paths).toEqual(['main.js']);
  });
});
