import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
    expect(engine.files('app')).toContainEqual({ path: 'src/server.js', status: 'pending' });
    await engine.scan('app');
    expect(engine.files('app')).toEqual([
      { path: 'logo.bin', status: 'binary' },
      { path: 'src/server.js', status: 'analyzed' },
    ]);
  });

  it('tells everything about one of them', async () => {
    await engine.scan('app');
    expect(engine.file('app', 'src/server.js')).toMatchObject({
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
    expect(engine.file('app', 'logo.bin')).toMatchObject({ text: null, textNote: 'binary' });

    write('app/src/server.js', 'eval(other);');
    write('app/new.js', '1');
    // Never shows content other than what was checked.
    expect(engine.file('app', 'src/server.js')).toMatchObject({ text: null, textNote: 'changed' });
    await engine.scan('app');
    expect(engine.file('app', 'src/server.js')).toMatchObject({
      change: 'modified',
      text: 'eval(other);',
    });
    expect(engine.file('app', 'new.js')?.change).toBe('added');
    expect(engine.file('app', 'logo.bin')?.change).toBeNull();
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
    const subject = engine.file('app', 'src/server.js')?.hash ?? '';
    const key = { subject, analyzer: 'ai-file-review', version: '1', settings: '' };
    engine.store.putResults([{ key, value: review }]);
    expect(engine.file('app', 'src/server.js')?.review).toEqual({
      status: 'reviewed',
      model: 'test:model',
      purpose: 'Serves pages.',
      untrustedInput: 'input',
      setAside: [{ rule: 'ai/injection', title: 'Maybe', line: 2, why: 'speculative' }],
    });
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
      expect(engine.file('app', path), path).toBeNull();
    }
  });

  it('shows files that exist only in what Linie stored', async () => {
    write('release.gz', gzipSync('eval(atob(x))'));
    const corpus = engine.release(join(scratch, 'release.gz'), null);
    await engine.scan(corpus.id);
    const [file] = engine.files(corpus.id);
    expect(engine.file(corpus.id, file?.path ?? '')?.text).toBe('eval(atob(x))');
  });
});
