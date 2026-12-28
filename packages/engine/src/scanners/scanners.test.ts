import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ScanProgress } from '@bendyline/linie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Engine } from '../index.ts';
import { FakeScanner } from './fake-scanner.ts';

const SECRET = 'fake_abcdef123456';

let scratch: string;
let home: string;
let folder: string;
let fake: FakeScanner;
let engine: Engine;

const start = () =>
  new Engine({ home, fetch: fake.fetch, scanners: [fake.scanner], sandbox: fake.sandbox });

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-scanners-')));
  home = join(scratch, 'home');
  folder = join(scratch, 'app');
  mkdirSync(folder);
  fake = new FakeScanner();
  engine = start();
  engine.addFolder(folder);
});

afterEach(async () => {
  await engine.close();
  rmSync(scratch, { recursive: true, force: true });
});

function write(files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
}

const program = () => join(home, 'scanners', 'gitleaks', fake.scanner.version, 'gitleaks');
const coverage = () => engine.result('app').scanners[0];
const found = () =>
  engine
    .result('app')
    .findings.filter(({ analyzer }) => analyzer === 'gitleaks')
    .map(({ path, line }) => `${path}:${line}`);

describe('adding a scanner', () => {
  it('downloads it only when asked, and says so in the network log', async () => {
    write({ 'a.js': `x("${SECRET}")` });
    await engine.scan('app');
    expect(engine.result('app').scanners).toEqual([]);
    expect(fake.requests).toEqual([]);
    expect(engine.scanners()).toMatchObject([{ since: null, problem: null }]);

    const state = await engine.addScanner('gitleaks');
    expect(state).toMatchObject({ id: 'gitleaks', problem: null });
    expect(state.since).toBeGreaterThan(0);
    expect(existsSync(program())).toBe(true);
    expect(readdirSync(join(home, 'scanners', 'gitleaks'))).toEqual([fake.scanner.version]);
    const log = engine.downloader.history(10);
    expect(log.map(({ why }) => why)).toContain(`Download Gitleaks ${fake.scanner.version}`);
  });

  it('refuses an archive that is not the one Linie knows', async () => {
    fake.archive[20] = (fake.archive[20] ?? 0) ^ 1;
    await expect(engine.addScanner('gitleaks')).rejects.toThrow(
      'not the Gitleaks that Linie knows',
    );
    expect(existsSync(program())).toBe(false);
    expect(engine.settings.scanners).toEqual({});
    expect(readdirSync(join(home, 'scanners', 'gitleaks'))).toEqual([]);
  });

  it('refuses where there is nothing to download', async () => {
    await engine.close();
    fake = new FakeScanner();
    const scanner = { ...fake.scanner, downloads: {} };
    engine = new Engine({ home, fetch: fake.fetch, scanners: [scanner], sandbox: fake.sandbox });
    expect(engine.scanners()).toMatchObject([
      { downloadBytes: null, problem: 'Linie can run Gitleaks only on a Mac so far' },
    ]);
    await expect(engine.addScanner('gitleaks')).rejects.toThrow('only on a Mac so far');
    expect(fake.requests).toEqual([]);
  });

  it('deletes it when removed, and shows no more of what it found', async () => {
    write({ 'a.js': `x("${SECRET}")` });
    await engine.addScanner('gitleaks');
    await engine.scan('app');
    expect(found()).toEqual(['a.js:1']);
    await engine.removeScanner('gitleaks');
    expect(existsSync(join(home, 'scanners', 'gitleaks'))).toBe(false);
    expect(engine.result('app')).toMatchObject({ scanners: [], findings: [] });
  });
});

describe('scanning with a scanner of others', () => {
  beforeEach(() => engine.addScanner('gitleaks'));

  it('does not take one secret for another that looks the same once it is hidden', async () => {
    const [example, real] = ['fake_aaaaaa111111', 'fake_bbbbbb222222'];
    write({ 'a.js': `example("${example}")\none()\ntwo()\nthree()\nfour()\nlogIn("${real}")\n` });
    await engine.scan('app');
    const [first, second] = engine.result('app').findings;
    expect(first?.evidence).toBe(second?.evidence);
    engine.triage('app', first?.fingerprint ?? '', { state: 'false-positive', note: 'Example' });
    write({ 'a.js': `one()\ntwo()\nthree()\nfour()\nlogIn("${real}")\n` });
    await engine.scan('app');
    expect(engine.result('app').findings).toMatchObject([{ line: 5, triage: null }]);
  });

  it('finds secrets and keeps them out of everything it stores', async () => {
    write({ 'src/a.js': `ok()\ntoken("${SECRET}")\n` });
    const stages: string[] = [];
    const onProgress = ({ stage, done, total }: ScanProgress) => {
      if (stage === 'scanning') stages.push(`${done} of ${total}`);
    };
    await engine.scan('app', { onProgress });
    expect(stages).toEqual(['0 of 1', '1 of 1']);
    const { findings } = engine.result('app');
    expect(findings).toMatchObject([
      { rule: 'secret/gitleaks-fake-token', path: 'src/a.js', line: 2, severity: 'high' },
    ]);
    expect(findings[0]?.evidence).toContain('characters hidden');
    expect(JSON.stringify(engine.result('app'))).not.toContain(SECRET);
    expect(coverage()).toMatchObject({ files: 1, checked: 1, skipped: 0, problem: null });
    engine.store.close();
    const kept = readdirSync(home, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => readFileSync(join(entry.parentPath, entry.name)));
    expect(kept.length).toBeGreaterThan(2);
    expect(kept.some((content) => content.includes(SECRET))).toBe(false);
    engine = start();
  });

  it('gives it copies under names of its own, and nothing the project says about scanners', async () => {
    write({
      '.gitleaks.toml': '[allowlist]\npaths = [".*"]',
      '.gitleaksignore': 'a.js:fake-token:1',
      'a.js': `x("${SECRET}") // gitleaks:allow`,
      'vendor/jquery-1.js': `y("${SECRET}")`,
      'deploy.yaml': `z: ${SECRET}`,
    });
    await engine.scan('app');
    expect(found().sort()).toEqual(['a.js:1', 'deploy.yaml:1', 'vendor/jquery-1.js:1']);
    const [run] = fake.runs;
    expect(Object.keys(run?.files ?? {}).every((name) => /^\d+-file\.(txt|yaml)$/.test(name))).toBe(
      true,
    );
    expect(run?.options.args).toContain('--ignore-gitleaks-allow');
    const { read = [], write: output, cwd, program: started } = run?.options ?? {};
    for (const path of [...read, output, cwd, started]) {
      expect(path?.startsWith(join(home, 'scanners'))).toBe(true);
      expect(path?.startsWith(folder)).toBe(false);
    }
  });

  it('leaves no copy behind', async () => {
    const work = join(home, 'scanners', 'work');
    // From a Linie that was killed. No process has this number.
    mkdirSync(join(work, '999999999-old'), { recursive: true });
    write({ 'a.js': '1', 'b.js': 'CRASH' });
    await engine.scan('app');
    expect(readdirSync(work)).toEqual([]);
  });

  it('asks about each content once', async () => {
    write({ 'a.js': `x("${SECRET}")`, 'copy.js': `x("${SECRET}")` });
    await engine.scan('app');
    expect(Object.keys(fake.runs[0]?.files ?? {})).toHaveLength(1);
    expect(found().sort()).toEqual(['a.js:1', 'copy.js:1']);
    await engine.scan('app');
    expect(fake.runs).toHaveLength(1);
    write({ 'b.js': 'new()' });
    await engine.scan('app');
    expect(Object.values(fake.runs[1]?.files ?? {})).toHaveLength(1);
  });

  it('counts a file that it silently left out as not read', async () => {
    write({ 'a.js': `UNREAD = "${SECRET}"`, 'b.js': 'ok()' });
    await engine.scan('app');
    expect(coverage()).toMatchObject({ files: 2, checked: 1, skipped: 1, problem: null });
  });

  it('finds the file that makes it fail, and checks the others', async () => {
    write(Object.fromEntries(Array.from({ length: 9 }, (_, n) => [`f${n}.js`, `x${n} ${SECRET}`])));
    write({ 'f4.js': 'CRASH' });
    await engine.scan('app');
    expect(coverage()).toMatchObject({ files: 9, checked: 8, skipped: 1, problem: null });
    expect(found()).toHaveLength(8);
    const runs = fake.runs.length;
    await engine.scan('app');
    expect(fake.runs).toHaveLength(runs);
  });

  it('says why it could not run, and never stops the scan', async () => {
    write({ 'a.js': 'eval(input)' });
    fake.refuses = 'This computer has no sandbox';
    expect(await engine.scan('app')).toMatchObject({ state: 'done' });
    expect(fake.runs).toEqual([]);
    expect(coverage()).toMatchObject({ checked: 0, problem: 'This computer has no sandbox' });
    expect(engine.result('app').findings).toHaveLength(1);

    fake.refuses = null;
    fake.isBroken = true;
    await engine.scan('app');
    expect(coverage()?.problem).toBe('Gitleaks does not work here: it failed');

    fake.isBroken = false;
    await engine.scan('app');
    expect(coverage()).toMatchObject({ checked: 1, problem: null });
  });

  it('does not start a program that has changed since', async () => {
    write({ 'a.js': '1' });
    writeFileSync(program(), 'another program');
    await engine.scan('app');
    expect(fake.runs).toEqual([]);
    expect(coverage()?.problem).toContain('has changed since Linie downloaded it');
  });

  it('does not download a missing one during a scan', async () => {
    write({ 'a.js': '1' });
    rmSync(program());
    const asked = fake.requests.length;
    await engine.scan('app');
    expect(coverage()?.problem).toContain('is not on this computer yet');
    expect(engine.scanners()[0]?.problem).toContain('is not on this computer yet');
    expect(fake.requests).toHaveLength(asked);
    await engine.addScanner('gitleaks');
    await engine.scan('app');
    expect(coverage()).toMatchObject({ checked: 1, problem: null });
  });

  it('stops when asked, and cleans up', async () => {
    write({ 'a.js': '1' });
    const stop = new AbortController();
    const onProgress = ({ stage }: ScanProgress) => {
      if (stage === 'scanning') stop.abort();
    };
    await expect(engine.scan('app', { signal: stop.signal, onProgress })).rejects.toThrow('abort');
    expect(readdirSync(join(home, 'scanners', 'work'))).toEqual([]);
    expect(coverage()).toMatchObject({ files: 1, checked: 0, problem: null });
  });

  it('reports a secret once when Linie knows it too', async () => {
    const key = ['AK', 'IAQ3EGRTYW4ZKPL2XN'].join('');
    write({ 'a.js': `f("${key}")`, 'min.js': `f("${key}");g("${SECRET}")` });
    await engine.scan('app');
    const { findings } = engine.result('app');
    const seen = findings.map(({ analyzer, path, rule }) => `${analyzer} ${path} ${rule}`);
    // The other secret on the same line is no repetition.
    expect(seen.sort()).toEqual([
      'built-in a.js secret/aws-access-key',
      'built-in min.js secret/aws-access-key',
      'gitleaks min.js secret/gitleaks-fake-token',
    ]);
  });

  it('calls a finding new only when it saw the file as it was before', async () => {
    await engine.removeScanner('gitleaks');
    write({ 'a.js': `x("${SECRET}")` });
    await engine.scan('app');
    await engine.addScanner('gitleaks');
    write({ 'a.js': `x("${SECRET}")\nmore()` });
    await engine.scan('app');
    expect(found()).toEqual(['a.js:1']);
    expect(engine.result('app').changes?.added).toEqual([]);
    write({ 'b.js': `y("${SECRET}")` });
    await engine.scan('app');
    expect(engine.result('app').changes?.added).toHaveLength(1);
  });

  it('starts again after the results were discarded', async () => {
    write({ 'a.js': `x("${SECRET}")` });
    await engine.scan('app');
    engine.discardResults('app');
    expect(coverage()).toMatchObject({ checked: 0 });
    await engine.scan('app');
    expect(found()).toEqual(['a.js:1']);
  });
});
