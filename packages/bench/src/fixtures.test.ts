import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { BenchPackManifestSchema } from '@bendyline/gezel/eval';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ARMS } from './arms.ts';
import { CANARY, type Files, TASK_IDS, fixtureFolder, lineOf, loadFixtures } from './fixtures.ts';
import { describePack } from './pack.ts';

describe.each(['dev', 'test'])('the %s set', (set) => {
  const fixtures = loadFixtures(set);

  it('has names that are used once, and a quick part with every kind of small case', () => {
    const ids = fixtures.cases.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    const quick = fixtures.cases.filter((item) => item.tags.includes('quick'));
    // A system case reads a whole project, which is never quick.
    const present = new Set(fixtures.cases.map((item) => item.task));
    const small = TASK_IDS.filter((task) => task !== 'system-pairs' && present.has(task));
    expect(new Set(quick.map((item) => item.task))).toEqual(new Set(small));
  });

  it('shows models nothing of the answers', () => {
    for (const { id, files, fixed, flaws } of fixtures.cases) {
      const shown = JSON.stringify([files, fixed]);
      expect(shown, id).not.toContain(CANARY);
      expect(Object.keys(files), id).not.toContain('key.json');
      for (const flaw of flaws) expect(shown, id).not.toContain(flaw.what);
    }
  });

  it('is described in the shape that Gezel reads, without the arms that are handed answers', () => {
    const manifest = BenchPackManifestSchema.parse(describePack(fixtures));
    expect(manifest).toEqual(describePack(fixtures));
    expect(manifest.arms?.[0]?.id).toBe('product');
    const oracles = ARMS.filter((arm) => arm.oracle).map((arm) => arm.id);
    expect(oracles).toHaveLength(6);
    for (const id of oracles) expect(manifest.arms?.map((arm) => arm.id)).not.toContain(id);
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

it('names the same code in an answer for both versions of a case', () => {
  const withAnswers = loadFixtures('dev').cases.filter(({ answered }) => answered);
  expect(withAnswers.length).toBeGreaterThan(0);
  for (const { id, files, fixed, answered = [], flaws } of withAnswers) {
    for (const { claim, at } of answered) {
      expect(() => lineOf(files, at), id).not.toThrow();
      expect(() => lineOf(fixed as Files, at), id).not.toThrow();
      // An answer about the flaw itself would give it away.
      expect(flaws.flatMap((flaw) => flaw.places.map(({ path }) => path))).not.toContain(
        claim.path,
      );
    }
  }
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
    const [
      {
        files: _f,
        fixed: _x,
        id: _i,
        task: _t,
        architecture: _a,
        changed: _c,
        ...rest
      } = {} as never,
    ] = loadFixtures(folder).cases;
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

describe('a system case', () => {
  let folder: string;
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  const SAFE = "export const run = (name) => execFile('convert', [name]);\n";
  const FLAWED = "export const run = (name) => exec('convert ' + name);\n";
  const flaw = {
    id: 'thumbs',
    what: 'A name from the address becomes part of a command.',
    categories: ['command-injection'],
    places: [{ path: 'src/run.js', quote: "exec('convert ' + name)" }],
    fixed: [{ path: 'src/run.js', quote: "execFile('convert', [name])" }],
    route: ['src/web.js', 'src/make.js', 'src/run.js'],
    threat: {
      title: 'Commands from a file name',
      attacker: 'A visitor',
      scenario: 'Names a file.',
    },
  };
  const key = (changes: object = {}) =>
    write(
      'system-pairs/thumbs/key.json',
      JSON.stringify({
        canary: CANARY,
        about: 'Thumbnails.',
        level: 3,
        tags: [],
        host: 'mini',
        flaws: [flaw],
        ...changes,
      }),
    );
  const architecture = {
    canary: CANARY,
    overview: {
      summary: 'Makes thumbnails.',
      components: [{ name: 'Web', purpose: 'Answers', paths: ['src/web.js'] }],
      entryPoints: [{ path: 'src/web.js', description: 'Requests' }],
    },
    dataFlows: [
      {
        data: 'name',
        from: 'visitor',
        to: 'convert',
        paths: flaw.route,
        crossesTrustBoundary: true,
      },
    ],
    access: { summary: 'None.', mechanisms: [] },
    stores: [],
    trustBoundaries: [{ name: 'Network', between: ['visitor', 'server'], paths: ['src/web.js'] }],
    guards: [],
  };

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'liniebench-host-'));
    for (let index = 0; index < 40; index++) {
      write(`hosts/mini/files/src/part${index}.js`, `export const part${index} = ${index};\n`);
    }
    write(
      'hosts/mini/files/src/web.js',
      "import { make } from './make.js';\nget('/thumb', (q) => make(q.name));\n",
    );
    write(
      'hosts/mini/files/src/make.js',
      "import { run } from './run.js';\nexport const make = (name) => run(name);\n",
    );
    write('hosts/mini/files/src/run.js', SAFE);
    write('hosts/mini/architecture.json', JSON.stringify(architecture));
    write('system-pairs/thumbs/flawed/src/run.js', FLAWED);
    key();
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it('is its host with the change laid over it, and the host is the fixed version', () => {
    const [item] = loadFixtures(folder).cases;
    expect(item?.task).toBe('system-pairs');
    expect(Object.keys(item?.files ?? {})).toHaveLength(43);
    expect(item?.files['src/run.js']).toBe(FLAWED);
    expect(item?.fixed?.['src/run.js']).toBe(SAFE);
    expect(item?.files['src/web.js']).toBe(item?.fixed?.['src/web.js']);
    expect(item?.architecture?.overview.summary).toBe('Makes thumbnails.');
    expect(item?.flaws[0]?.threat?.title).toBe(flaw.threat.title);
    expect(item?.changed).toEqual(['src/run.js']);
  });

  it('notices a change to its host', () => {
    const before = loadFixtures(folder).sha256;
    write('hosts/mini/files/src/part1.js', 'export const part1 = 2;\n');
    expect(loadFixtures(folder).sha256).not.toBe(before);
  });

  it.each([
    [
      'a route through fewer than three files',
      () => key({ flaws: [{ ...flaw, route: ['src/make.js', 'src/run.js'] }] }),
    ],
    [
      'too few files to hide in',
      () => {
        for (const index of [0, 1, 2, 3])
          rmSync(join(folder, `hosts/mini/files/src/part${index}.js`));
      },
    ],
    [
      'a change to more than three files',
      () => {
        for (const name of ['part1', 'part2', 'part3'])
          write(`system-pairs/thumbs/flawed/src/${name}.js`, '// changed\n');
      },
    ],
    ['a change that changes nothing', () => write('system-pairs/thumbs/flawed/src/run.js', SAFE)],
    ['no host', () => key({ host: undefined })],
    ['a host that is not there', () => key({ host: 'gone' })],
    [
      'an architecture that names a file that is not there',
      () =>
        write(
          'hosts/mini/architecture.json',
          JSON.stringify({ ...architecture, guards: [{ path: 'src/gone.js', protects: ['/'] }] }),
        ),
    ],
    ['the canary in a file of its host', () => write('hosts/mini/files/README.md', CANARY)],
  ])('is refused with %s', (_what, change) => {
    change();
    expect(() => loadFixtures(folder)).toThrow(/thumbs|hosts\/mini|hosts\/gone|no files/);
  });

  it('may be the only kind of case with a host', () => {
    cpSync(
      join(fixtureFolder('dev'), 'file-pairs/search-query'),
      join(folder, 'file-pairs/search-query'),
      { recursive: true },
    );
    const file = join(folder, 'file-pairs/search-query/key.json');
    const {
      files: _f,
      fixed: _x,
      id: _i,
      task: _t,
      architecture: _a,
      changed: _c,
      ...rest
    } = loadFixtures(folder).cases.find((item) => item.id === 'search-query') ?? ({} as never);
    writeFileSync(file, JSON.stringify({ ...rest, host: 'mini' }));
    expect(() => loadFixtures(folder)).toThrow('only a system case has a host');
  });
});
