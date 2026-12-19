import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BenchPackManifestSchema } from '@bendyline/gezel/eval';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CANARY, fixtureFolder, loadFixtures } from './fixtures.ts';
import { describePack } from './pack.ts';

describe.each(['dev', 'test'])('the %s set', (set) => {
  const fixtures = loadFixtures(set);

  it('has names that are used once, and a quick part with every kind of case', () => {
    const ids = fixtures.cases.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    const quick = fixtures.cases.filter((item) => item.tags.includes('quick'));
    expect(new Set(quick.map((item) => item.task)).size).toBe(3);
  });

  it('shows models nothing of the answers', () => {
    for (const { id, files, fixed, flaws } of fixtures.cases) {
      const shown = JSON.stringify([files, fixed]);
      expect(shown, id).not.toContain(CANARY);
      expect(Object.keys(files), id).not.toContain('key.json');
      for (const flaw of flaws) expect(shown, id).not.toContain(flaw.what);
    }
  });

  it('is described in the shape that Gezel reads', () => {
    const manifest = BenchPackManifestSchema.parse(describePack(fixtures));
    expect(manifest).toEqual(describePack(fixtures));
    expect(manifest.arms?.[0]?.id).toBe('product');
  });
});

it('keeps what was used for tuning out of the scores', () => {
  // Plain helpers may be the same. The code with a flaw, and its name, may not.
  const judged = (set: string) =>
    loadFixtures(set).cases.flatMap(({ id, files, flaws }) => [
      id,
      ...flaws.flatMap((flaw) => flaw.places.map(({ path }) => files[path])),
    ]);
  const tuned = new Set(judged('dev'));
  expect(judged('test').filter((text) => tuned.has(text))).toEqual([]);
});

describe('loading a set', () => {
  let folder: string;
  const key = 'file-pairs/search-query/key.json';
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'liniebench-set-'));
    cpSync(join(fixtureFolder('dev'), 'file-pairs/search-query'), join(folder, key, '..'), {
      recursive: true,
    });
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it('notices every change', () => {
    const before = loadFixtures(folder).sha256;
    expect(loadFixtures(folder).sha256).toBe(before);
    writeFileSync(join(folder, 'file-pairs/search-query/fixed/app/models/more.py'), 'x = 1\n');
    expect(loadFixtures(folder).sha256).not.toBe(before);
  });

  it.each([
    [
      'quotes a line that is not there',
      { places: [{ path: 'app/models/search.py', quote: 'nope()' }] },
    ],
    [
      'quotes a line that is there twice',
      { places: [{ path: 'app/models/search.py', quote: 'cursor' }] },
    ],
    ['names a file that is not there', { places: [{ path: 'gone.py', quote: 'cursor' }] }],
    ['uses a category that Linie does not have', { categories: ['bad-luck'] }],
    ['takes a route through a file that is not there', { route: ['a.py', 'b.py'] }],
  ])('refuses a key that %s', (_what, change) => {
    const [{ files: _f, fixed: _x, id: _i, task: _t, ...rest } = {} as never] =
      loadFixtures(folder).cases;
    const flaws = rest.flaws.map((flaw) => ({ ...flaw, ...change }));
    writeFileSync(join(folder, key), JSON.stringify({ ...rest, flaws }));
    expect(() => loadFixtures(folder)).toThrow('file-pairs/search-query');
  });

  it('refuses a set that does not exist or is empty', () => {
    expect(() => loadFixtures('nothing-here')).toThrow('no fixture set');
    rmSync(join(folder, 'file-pairs'), { recursive: true });
    expect(() => loadFixtures(folder)).toThrow('no cases');
  });
});
