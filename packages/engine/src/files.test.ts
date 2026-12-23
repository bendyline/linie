import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addInvestigationFindings } from './findings.ts';
import { Engine } from './index.ts';

let scratch: string;
let engine: Engine;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-files-')));
  engine = new Engine({ home: join(scratch, 'home') });
  write('app/src/server.js', "const http = require('http');\neval(input);\n");
  write('app/logo.bin', '\0\u0001');
  write('outside.txt', 'not yours');
  engine.addFolder(join(scratch, 'app'));
});
afterEach(async () => {
  await engine.close();
  rmSync(scratch, { recursive: true, force: true });
});

function write(path: string, content: string | Buffer) {
  mkdirSync(dirname(join(scratch, path)), { recursive: true });
  writeFileSync(join(scratch, path), content);
}

describe('files', () => {
  it('lists every file with how its checks went', async () => {
    await engine.snapshot('app');
    expect(engine.files('app')).toContainEqual({
      path: 'src/server.js',
      status: 'pending',
      review: 'unread',
    });
    await engine.scan('app');
    expect(engine.files('app')).toEqual([
      { path: 'logo.bin', status: 'binary', review: null },
      { path: 'src/server.js', status: 'analyzed', review: 'unread' },
    ]);
  });

  it('says which files a model read', async () => {
    write('app/src/copy.js', "const http = require('http');\neval(input);\n");
    write('app/src/minified.js', 'x');
    write('app/readme.md', '# App');
    await engine.scan('app');
    const review = async (path: string, value: object) => {
      const subject = (await engine.file('app', path))?.hash ?? '';
      const key = { subject, analyzer: 'ai-file-review', version: '1', settings: '' };
      engine.store.putResults([{ key, value }]);
    };
    await review('src/server.js', {
      status: 'reviewed',
      model: 'test:model',
      purpose: 'Serves pages.',
      untrustedInput: 'input',
      findings: [],
      setAside: [],
    });
    await review('src/minified.js', { status: 'skipped', reason: 'It is too long' });
    // Not a kind of file that a model reads, even if one did.
    await review('readme.md', { status: 'failed', reason: 'No answer' });
    const reviews = Object.fromEntries(engine.files('app').map((file) => [file.path, file.review]));
    expect(reviews).toEqual({
      'logo.bin': null,
      'readme.md': null,
      // The same content, so the same review.
      'src/copy.js': 'reviewed',
      'src/minified.js': 'skipped',
      'src/server.js': 'reviewed',
    });
  });

  it('tells everything about one of them', async () => {
    await engine.scan('app');
    expect(await engine.file('app', 'src/server.js')).toMatchObject({
      status: 'analyzed',
      kind: 'javascript',
      place: 'source',
      bytes: 43,
      lines: 3,
      capabilities: expect.arrayContaining(['network']),
      change: null,
      review: null,
      text: "const http = require('http');\neval(input);\n",
      textNote: null,
    });
    expect(await engine.file('app', 'logo.bin')).toMatchObject({ text: null, textNote: 'binary' });

    write('app/src/server.js', 'eval(other);');
    write('app/new.js', '1');
    // Never shows content other than what was checked.
    expect(await engine.file('app', 'src/server.js')).toMatchObject({
      text: null,
      textNote: 'changed',
    });
    await engine.scan('app');
    expect(await engine.file('app', 'src/server.js')).toMatchObject({
      change: 'modified',
      text: 'eval(other);',
    });
    expect((await engine.file('app', 'new.js'))?.change).toBe('added');
    expect((await engine.file('app', 'logo.bin'))?.change).toBeNull();
  });

  it('includes what a model said, with the concerns that did not hold up', async () => {
    await engine.scan('app');
    const finding = {
      rule: 'ai/injection',
      severity: 'high',
      confidence: 'low',
      title: 'Maybe',
      detail: '',
      cwe: null,
      line: 2,
      evidence: 'eval(input);',
    };
    const review = {
      status: 'reviewed',
      model: 'test:model',
      purpose: 'Serves pages.',
      untrustedInput: 'input',
      findings: [],
      setAside: [{ finding, why: 'speculative' }],
    };
    const subject = (await engine.file('app', 'src/server.js'))?.hash ?? '';
    const key = { subject, analyzer: 'ai-file-review', version: '1', settings: '' };
    engine.store.putResults([{ key, value: review }]);
    expect((await engine.file('app', 'src/server.js'))?.review).toEqual({
      status: 'reviewed',
      model: 'test:model',
      purpose: 'Serves pages.',
      untrustedInput: 'input',
      setAside: [{ rule: 'ai/injection', title: 'Maybe', line: 2, why: 'speculative' }],
    });
  });

  it('forgets what scans worked out, and keeps what people did', async () => {
    await engine.scan('app');
    const hash = (await engine.file('app', 'src/server.js'))?.hash ?? '';
    engine.store.putResults([
      {
        key: { subject: hash, analyzer: 'ai-file-review', version: '1', settings: '' },
        value: { status: 'skipped', reason: 'It is too long' },
      },
    ]);
    addInvestigationFindings(engine.store, [
      {
        path: 'src/server.js',
        file: hash,
        rule: 'ai/injection',
        severity: 'high',
        confidence: 'medium',
        title: 'Found in a conversation',
        detail: '',
        cwe: null,
        line: 2,
        evidence: 'eval(input);',
      },
    ]);
    const before = engine.result('app').findings;
    const dismissed = before.find(({ analyzer }) => analyzer === 'built-in');
    engine.triage('app', dismissed?.fingerprint ?? '', { state: 'false-positive', note: '' });

    engine.discardResults('app');
    expect(engine.files('app')).toEqual([
      { path: 'logo.bin', status: 'pending', review: null },
      { path: 'src/server.js', status: 'pending', review: 'unread' },
    ]);
    const titles = engine.result('app').findings.map(({ title }) => title);
    expect(titles).toEqual(['Found in a conversation']);

    // The next scan works it all out again, and the decision still holds.
    await engine.scan('app');
    const again = engine.result('app').findings;
    expect(again).toHaveLength(before.length);
    const decided = again.find(({ fingerprint }) => fingerprint === dismissed?.fingerprint);
    expect(decided?.triage?.state).toBe('false-positive');
  });

  it('opens nothing that is not in the snapshot', async () => {
    await engine.scan('app');
    for (const path of [
      '../outside.txt',
      'src/../../outside.txt',
      join(scratch, 'outside.txt'),
      'src',
      'src/',
      '/src/server.js',
      'src\\server.js',
      'src/server.js/x',
      '',
    ]) {
      expect(await engine.file('app', path), path).toBeNull();
    }
  });

  it('shows files that exist only in what Linie stored', async () => {
    write('release.gz', gzipSync('eval(atob(x))'));
    const corpus = engine.release(join(scratch, 'release.gz'), null);
    await engine.scan(corpus.id);
    const [file] = engine.files(corpus.id);
    expect((await engine.file(corpus.id, file?.path ?? ''))?.text).toBe('eval(atob(x))');
  });
});
