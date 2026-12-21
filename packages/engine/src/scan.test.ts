import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ScanProgress } from '@bendyline/linie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Engine } from './index.ts';

let scratch: string;
let folder: string;
let engine: Engine;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-scan-')));
  folder = join(scratch, 'app');
  mkdirSync(folder);
  engine = new Engine({ home: join(scratch, 'home') });
  engine.addFolder(folder);
});

afterEach(async () => {
  await engine.close();
  rmSync(scratch, { recursive: true, force: true });
});

function write(files: Record<string, string | Uint8Array>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
}

/** How many files a scan had to check. */
async function checked(): Promise<number> {
  return (await engine.scan('app')).total;
}

const found = () => engine.result('app').findings.map(({ rule, path }) => `${rule} ${path}`);

describe('scan', () => {
  it('accounts for every file', async () => {
    write({
      'a.js': 'eval(input)',
      'b.bin': new Uint8Array([0, 1, 2]),
      'big.txt': 'x'.repeat(5 * 1024 * 1024),
      'copy/a.js': 'eval(input)',
    });
    const scan = await engine.scan('app');
    expect(scan).toMatchObject({ state: 'done', done: 3, total: 3, profile: 'light' });
    const { coverage, findings } = engine.result('app');
    expect(coverage).toEqual({
      files: 4,
      analyzed: 2,
      documents: 0,
      partlyRead: 0,
      binary: 1,
      tooLarge: 1,
      failed: 0,
      pending: 0,
    });
    expect(findings.map((finding) => finding.path)).toEqual(['a.js', 'copy/a.js']);
    expect(new Set(findings.map((finding) => finding.fingerprint)).size).toBe(2);
  });

  it('checks only what changed', async () => {
    write(Object.fromEntries(Array.from({ length: 30 }, (_, n) => [`f${n}.js`, `a(${n})`])));
    expect(await checked()).toBe(30);
    expect(await checked()).toBe(0);
    write({ 'f7.js': 'eval(input)' });
    expect(await checked()).toBe(1);
    renameSync(join(folder, 'f8.js'), join(folder, 'g8.js'));
    expect(await checked()).toBe(0);
  });

  it('tells how far it is with all files, not only with the changed ones', async () => {
    const seen: string[] = [];
    const onProgress = ({ stage, done, total }: ScanProgress) => {
      if (stage === 'checking') seen.push(`${done} of ${total}`);
    };
    write({ 'a.js': '1', 'b.js': '2', 'c.js': '3' });
    await engine.scan('app', { onProgress });
    expect(seen).toEqual(['0 of 3', '1 of 3', '2 of 3', '3 of 3']);
    write({ 'b.js': '4' });
    await engine.scan('app', { onProgress });
    expect(seen.slice(4)).toEqual(['2 of 3', '3 of 3']);
  });

  it('shows files as pending, not clean, until they are checked', async () => {
    write({ 'a.js': 'eval(input)' });
    await engine.snapshot('app');
    expect(engine.result('app')).toMatchObject({ coverage: { pending: 1 }, findings: [] });
  });

  it('stops when asked, and then continues without repeating work', async () => {
    const files = 1500;
    write(Object.fromEntries(Array.from({ length: files }, (_, n) => [`f${n}.js`, `a(${n})`])));
    const stop = new AbortController();
    const onProgress = ({ stage, done }: ScanProgress) => {
      if (stage === 'checking' && done >= 500) stop.abort();
    };
    await expect(engine.scan('app', { signal: stop.signal, onProgress })).rejects.toThrow('abort');
    expect(engine.store.latestScan(engine.corpus('app').id)?.state).toBe('stopped');

    const { pending } = engine.result('app').coverage;
    expect(pending).toBeGreaterThan(0);
    expect(pending).toBeLessThanOrEqual(files - 500);
    expect(await checked()).toBe(pending);
    expect(engine.result('app').coverage).toMatchObject({ analyzed: files, pending: 0 });
  });

  it('refuses to run twice at once on the same corpus', async () => {
    write({ 'a.js': '1' });
    const other = new Engine({ home: join(scratch, 'home') });
    const [first, second] = await Promise.allSettled([engine.scan('app'), other.scan('app')]);
    await other.close();
    expect(first.status).toBe('fulfilled');
    expect(second).toMatchObject({
      reason: { message: 'A scan of this corpus is already running' },
    });
  });
});

describe('result', () => {
  it('puts the worst first, and tests last', async () => {
    write({
      'test/a.js': 'eval(atob(x))',
      'b.js': 'eval(input)',
      'c.js': 'eval(atob(x))',
    });
    await engine.scan('app');
    expect(found()).toEqual([
      'code/run-decoded-text c.js',
      'weakness/dynamic-code b.js',
      'code/run-decoded-text test/a.js',
    ]);
  });

  it('says which findings arrived and left with the changed code', async () => {
    write({ 'a.js': 'eval(one)', 'b.js': 'eval(two)', 'old.js': 'eval(three)' });
    await engine.scan('app');
    expect(engine.result('app').changes).toBeNull();

    write({ 'a.js': '// moved down\n\neval(one)\neval(four)', 'b.js': 'safe(two)' });
    renameSync(join(folder, 'old.js'), join(folder, 'new.js'));
    await engine.scan('app');
    const { findings, changes } = engine.result('app');
    const added = findings.filter((finding) => changes?.added.includes(finding.fingerprint));
    expect(added.map((finding) => finding.evidence)).toEqual(['eval(four)']);
    expect(changes?.resolved.map((finding) => finding.path)).toEqual(['b.js']);
  });
});

describe('triage', () => {
  it('remembers a decision while the code around it moves', async () => {
    write({ 'a.js': 'eval(input)' });
    await engine.scan('app');
    const [finding] = engine.result('app').findings;
    const fingerprint = finding?.fingerprint ?? '';
    engine.triage('app', fingerprint, { state: 'accepted', note: 'Input is a constant' });

    write({ 'a.js': '\n\n\neval(input)' });
    await engine.scan('app');
    expect(engine.result('app').findings).toMatchObject([
      { line: 4, triage: { state: 'accepted', note: 'Input is a constant' } },
    ]);
    engine.triage('app', fingerprint, null);
    expect(engine.result('app').findings[0]?.triage).toBeNull();
  });

  it('refuses a finding that does not exist', async () => {
    await engine.scan('app');
    expect(() => engine.triage('app', 'nope', null)).toThrow('no finding nope');
  });
});
