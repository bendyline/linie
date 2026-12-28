import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ScanProgress } from '@bendyline/linie';
import { cuss } from 'cuss';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type TestRepository, makeRepository } from '../git/test-repository.ts';
import { Engine } from '../index.ts';
import { exportReport } from '../report/index.ts';
import { chunk, exif, jpeg, png, segment } from './test-pictures.ts';
import { wordKind } from './words.ts';

const strong = Object.keys(cuss).find(
  (word) => /^[a-z]{6,}$/.test(word) && wordKind(word) === 'strong',
) as string;
const user = { userName: 'hverbeke', computerName: 'Verbeke-Laptop' };

let scratch: string;
let engine: Engine;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-wording-')));
  engine = new Engine({ home: join(scratch, 'home'), user });
});

afterEach(async () => {
  await engine.close();
  rmSync(scratch, { recursive: true, force: true });
});

function write(files: Record<string, string>, folder = 'app'): void {
  for (const [path, content] of Object.entries(files)) {
    const file = join(scratch, folder, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

async function scanned(files: Record<string, string>, folder = 'app'): Promise<void> {
  write(files, folder);
  engine.corpusOrFolder(join(scratch, folder));
  await engine.scan(folder);
}

/** What is still open, as "kind term path". */
const open = (name = 'app') =>
  engine
    .wording(name)
    .remarks.filter(({ allowed }) => !allowed)
    .map(({ kind, term, where }) => `${kind} ${term} ${'path' in where ? where.path : ''}`);

const idOf = (term: string, name = 'app') =>
  engine.wording(name).remarks.find((remark) => remark.term === term)?.id ?? '';

describe('what the wording check says about a project', () => {
  it('puts data about people first, then what most people get to see', async () => {
    await scanned({
      'src/app.test.ts': '// SSN: 536-27-4918\n// dumb',
      'src/view.tsx': 'return <p>What a stupid idea</p>;',
      'src/api.ts': '// crappy, ask greta.olsen@fjordbank.no',
      'README.md': 'Runs on Verbeke-Laptop.',
    });
    expect(open()).toEqual([
      'number …4918 src/app.test.ts',
      'mild stupid src/view.tsx',
      'identity Verbeke-Laptop README.md',
      'contact greta.olsen@fjordbank.no src/api.ts',
      'mild crappy src/api.ts',
      'mild dumb src/app.test.ts',
    ]);
  });

  it('accounts for every file, and leaves out what others wrote or tools built', async () => {
    await scanned({
      'a.ts': '// dumb',
      'vendor/b.ts': '// dumb',
      // Nobody else gets to see it.
      '.git/config': '[remote "origin"]\n\turl = https://git.internal.corp/dumb.git',
      'dist/c.js': '// dumb',
      'pnpm-lock.yaml': '# dumb',
      'public/app.js': `/* dumb */${'f(1);'.repeat(2_000)}`,
      'logo.png': '\0\0',
      'big.txt': 'dumb '.repeat(1024 * 1024),
    });
    expect(open()).toEqual(['mild dumb a.ts']);
    expect(engine.wording('app').coverage).toEqual({
      files: 8,
      checked: 1,
      thirdParty: 1,
      generated: 4,
      pictures: 0,
      notText: 1,
      tooLarge: 1,
      failed: 0,
      pending: 0,
    });
  });

  it('counts contact details where people put them for others', async () => {
    const line = 'Greta Olsen <greta.olsen@fjordbank.no>';
    await scanned({ LICENSE: line, 'package.json': `{"author": "${line}"}`, 'a.md': line });
    expect(open()).toEqual(['contact greta.olsen@fjordbank.no a.md']);
    expect(engine.wording('app').publicContacts).toBe(2);
  });

  it('tells what the files of pictures say, and that nobody looked at the pictures', async () => {
    const photo = jpeg(
      segment(0xe1, 'Exif\0\0', exif({ artist: 'Greta Olsen', latitude: [59, 54, 30] })),
    );
    const place = exif({ latitude: [59, 54, 30], longitude: [10, 45, 0] });
    write({ 'a.ts': 'f(1);' });
    writeFileSync(join(scratch, 'app', 'photo.jpg'), photo);
    writeFileSync(join(scratch, 'app', 'map.png'), png(chunk('eXIf', place)));
    writeFileSync(join(scratch, 'app', 'plain.png'), png());
    await scanned({});
    const { remarks, coverage } = engine.wording('app');
    expect(remarks.map(({ kind, term, quote }) => [kind, term, quote])).toEqual([
      ['picture', null, 'Position: 59.91, 10.75'],
      ['picture', 'Greta Olsen', 'Person: Greta Olsen'],
    ]);
    expect(coverage).toMatchObject({ files: 4, checked: 1, pictures: 3, notText: 0 });
  });

  it('reads no English into translations', async () => {
    await scanned({ 'locales/sv.json': '{"a": "Dumb crap"}', 'locales/en.json': '{"a": "crap"}' });
    expect(open()).toEqual(['mild crap locales/en.json']);
  });

  it('shows files as pending until they are checked, and nothing new when it is off', async () => {
    write({ 'a.ts': '// dumb' });
    engine.addFolder(join(scratch, 'app'));
    engine.settings = { ...engine.settings, checkWording: false };
    await engine.scan('app');
    expect(engine.wording('app')).toMatchObject({ remarks: [], coverage: { pending: 1 } });
    engine.settings = { ...engine.settings, checkWording: true };
    await engine.scan('app');
    expect(engine.wording('app').coverage).toMatchObject({ checked: 1, pending: 0 });
  });
});

describe('what it checks again', () => {
  /** How many files a scan checked, by step. */
  async function checked(): Promise<Record<string, number>> {
    const first: Record<string, number> = {};
    await engine.scan('app', {
      onProgress: ({ stage, done, total }: ScanProgress) => {
        first[stage] ??= (total ?? 0) - done;
      },
    });
    return { checking: first.checking ?? 0, wording: first.wording ?? 0 };
  }

  it('is nothing in a second scan, and only the wording after the list of names changed', async () => {
    write({ 'a.ts': '// for Project Osprey', 'b.ts': '1' });
    engine.addFolder(join(scratch, 'app'));
    expect(await checked()).toEqual({ checking: 2, wording: 2 });
    expect(await checked()).toEqual({ checking: 0, wording: 0 });
    engine.settings = { ...engine.settings, privateNames: ['Project Osprey'] };
    expect(await checked()).toEqual({ checking: 0, wording: 2 });
    expect(open()).toEqual(['internal Project Osprey a.ts']);
  });

  it('is everything after its results were discarded, while decisions stay', async () => {
    await scanned({ 'a.ts': '// dumb' });
    engine.allowWording('app', idOf('dumb'), 'project');
    engine.discardResults('app');
    expect(engine.wording('app').coverage.pending).toBe(1);
    await engine.scan('app');
    expect(engine.wording('app').remarks).toMatchObject([{ allowed: { scope: 'project' } }]);
  });
});

describe('OK', () => {
  it('goes by the text, so it holds after a rename and not for another text', async () => {
    await scanned({ 'a.ts': '// a dumb terminal\n// dumb idea' });
    engine.allowWording('app', idOf('dumb'), 'text');
    expect(open()).toEqual(['mild dumb a.ts']);
    renameSync(join(scratch, 'app', 'a.ts'), join(scratch, 'app', 'b.ts'));
    await engine.scan('app');
    expect(engine.wording('app').remarks.map(({ quote, allowed }) => [quote, !!allowed])).toEqual([
      ['// a dumb terminal', true],
      ['// dumb idea', false],
    ]);
  });

  it('holds for a word in one project, or everywhere', async () => {
    await scanned({ 'a.ts': '// dumb\n// so dumb\n// crap' });
    await scanned({ 'a.ts': '// dumb\n// crap' }, 'other');
    engine.allowWording('app', idOf('dumb'), 'project');
    expect([open('app'), open('other')]).toEqual([
      ['mild crap a.ts'],
      ['mild dumb a.ts', 'mild crap a.ts'],
    ]);
    engine.allowWording('app', idOf('crap'), 'everywhere');
    expect([open('app'), open('other')]).toEqual([[], ['mild dumb a.ts']]);
  });

  it('can be taken back', async () => {
    await scanned({ 'a.ts': '// dumb' });
    engine.allowWording('app', idOf('dumb'), 'project');
    // Twice is the same as once.
    engine.allowWording('app', idOf('dumb'), 'project');
    const { allowances } = engine.wording('app');
    expect(allowances).toMatchObject([{ scope: 'project', term: 'dumb', text: null }]);
    engine.disallowWording('app', allowances[0]?.id ?? 0);
    expect(open()).toEqual(['mild dumb a.ts']);
    expect(() => engine.disallowWording('app', 99)).toThrow('Nothing is remembered');
  });

  it('is never for all data about people, and never for a place that is not there', async () => {
    await scanned({ 'a.ts': '// SSN: 536-27-4918\n// we do not care about security' });
    const [number, admission] = engine.wording('app').remarks;
    expect(() => engine.allowWording('app', number?.id ?? '', 'everywhere')).toThrow('everywhere');
    expect(() => engine.allowWording('app', admission?.id ?? '', 'project')).toThrow('whole text');
    expect(() => engine.allowWording('app', 'nope', 'text')).toThrow('no remark nope');
  });
});

it('changes nothing about security: no result, report or count knows of it', async () => {
  // The note is not next to the finding, because a finding is known by the lines around it too.
  const clean =
    'export const run = (input) => eval(input);\na();\nb();\nc();\n// a note, for later\n';
  const rude = clean.replace('a note', `${strong} greta.olsen@fjordbank.no dumb`);
  await scanned({ 'a.js': clean });
  await scanned({ 'a.js': rude }, 'rude');
  expect(open('rude')).toHaveLength(3);
  const facts = (name: string) => {
    const { findings, coverage, review, scanners } = engine.result(name);
    const plain = findings.map(({ file: _file, ...finding }) => finding);
    return { plain, coverage, review, scanners };
  };
  expect(facts('rude')).toEqual(facts('app'));
  const summary = (name: string) => engine.summaries().find(({ corpus }) => corpus.name === name);
  expect(summary('rude')?.open).toEqual(summary('app')?.open);
  for (const format of ['md', 'html', 'json', 'sarif'] as const) {
    const report = await exportReport(engine.result('rude'), format, {
      linieVersion: '1.0.0',
      now: Date.now(),
    });
    expect(String(report)).not.toMatch(new RegExp(`greta|dumb|${strong}`, 'i'));
  }
});

it('says nothing about packages, which others wrote', async () => {
  await scanned({ 'package-lock.json': '{"lockfileVersion": 3, "packages": {}}', 'a.ts': '1' });
  const corpus = engine.addNpmProject(join(scratch, 'app'));
  await engine.scan(corpus.id);
  const { remarks, coverage } = engine.wording(corpus.id);
  expect(remarks).toEqual([]);
  expect(coverage.checked).toBe(0);
});

describe('what a branch brings', () => {
  let repo: TestRepository;

  beforeEach(() => {
    repo = makeRepository();
    repo.commit('start, which was dumb', { 'a.ts': '// dumb\nf(1);' });
    repo.git('checkout', '-q', '-b', 'feature');
  });

  afterEach(() => repo.remove());

  /** What is new, as "term place". */
  function added(name: string): string[] {
    const wording = engine.wording(name);
    return wording.remarks
      .filter(({ id, allowed }) => wording.added?.includes(id) && !allowed)
      .map(({ term, where }) => `${term} ${'path' in where ? where.path : where.subject}`)
      .sort();
  }

  it('is the wording of its files and of its commit messages', async () => {
    repo.commit('one', { 'a.ts': '// dumb\nf(2);', 'b.ts': '// crappy' });
    repo.commit('two\n\nThis dumb thing again.', { 'c.ts': 'f(3);' });
    const { id } = engine.gitRange(repo.folder, 'main', 'feature');
    await engine.scan(id);
    // What a.ts said before is not new, and does not hide the same word in a message.
    expect(added(id)).toEqual(['crappy b.ts', 'dumb two']);
    expect(engine.wording(id).commits).toBe(2);

    const inMessage = engine.wording(id).remarks.find(({ where }) => 'commit' in where);
    engine.allowWording(id, inMessage?.id ?? '', 'text');
    expect(added(id)).toEqual(['crappy b.ts']);
  });

  it('has no commits when it is not committed, and none kept after results are discarded', async () => {
    repo.commit('dumb work', { 'b.ts': 'f(2);' });
    const range = engine.gitRange(repo.folder, 'main', 'feature');
    await engine.scan(range.id);
    expect(added(range.id)).toEqual(['dumb dumb work']);
    engine.discardResults(range.id);
    expect(engine.wording(range.id)).toMatchObject({ commits: null, remarks: [] });

    writeFileSync(join(repo.folder, 'b.ts'), '// crappy');
    const work = engine.gitWork(repo.folder, false);
    await engine.scan(work.id);
    expect(added(work.id)).toEqual(['crappy b.ts']);
    expect(engine.wording(work.id).commits).toBeNull();
  });

  it('never shows an account number or a secret that a message holds', async () => {
    const card = '4539 1488 0343 6467';
    repo.commit(`paid with ${card}`, { 'b.ts': 'f(2);' });
    const { id } = engine.gitRange(repo.folder, 'main', 'feature');
    await engine.scan(id);
    const { remarks } = engine.wording(id);
    expect(remarks.map(({ kind }) => kind)).toEqual(['number']);
    expect(JSON.stringify(remarks)).not.toContain(card);
  });
});
