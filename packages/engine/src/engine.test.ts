import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Engine } from './index.ts';

let root: string;
let engine: Engine;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'linie-engine-')));
  mkdirSync(join(root, 'app'));
  writeFileSync(join(root, 'app', 'index.js'), 'one');
  engine = new Engine({ home: join(root, 'home') });
});

afterEach(async () => {
  await engine.close();
  rmSync(root, { recursive: true, force: true });
});

it('keeps the choices in a settings file from before a setting existed', () => {
  writeFileSync(join(root, 'home', 'settings.json'), '{"model":"m","reviewWhen":"overnight"}');
  expect(engine.settings).toEqual({
    model: 'm',
    modelName: null,
    reviewWhen: 'overnight',
    recheckDaily: true,
  });
});

describe('addFolder', () => {
  it('names the corpus after the folder', () => {
    const corpus = engine.addFolder(join(root, 'app'));
    expect(corpus).toMatchObject({
      name: 'app',
      source: { kind: 'folder', path: join(root, 'app') },
      settings: { ignore: ['node_modules'] },
    });
    expect(engine.corpus('app')).toEqual(corpus);
    expect(engine.corpus(corpus.id)).toEqual(corpus);
  });

  it('gives a second folder with the same name its own name', () => {
    mkdirSync(join(root, 'other', 'app'), { recursive: true });
    engine.addFolder(join(root, 'app'));
    expect(engine.addFolder(join(root, 'other', 'app')).name).toBe('app-2');
  });

  it.each([
    ['a missing folder', 'missing', 'ENOENT'],
    ['a file', 'app/index.js', 'is not a folder'],
    ["Linie's own data", 'home', 'its own data directory'],
  ])('refuses %s', (_name, path, message) => {
    expect(() => engine.addFolder(join(root, path))).toThrow(message);
  });

  it('refuses the same folder twice', () => {
    engine.addFolder(join(root, 'app'));
    expect(() => engine.addFolder(join(root, 'app'), { name: 'again' })).toThrow('already added');
  });
});

describe('diff', () => {
  it('compares the latest snapshot with the one before it', async () => {
    engine.addFolder(join(root, 'app'));
    expect(() => engine.diff('app')).toThrow('not been scanned yet');
    await engine.snapshot('app');
    expect(() => engine.diff('app')).toThrow('no earlier snapshot');

    writeFileSync(join(root, 'app', 'index.js'), 'two');
    await engine.snapshot('app');
    expect(engine.diff('app').changes).toMatchObject([{ type: 'modified', path: 'index.js' }]);
  });

  it('refuses a snapshot of another corpus', async () => {
    mkdirSync(join(root, 'other'));
    engine.addFolder(join(root, 'app'));
    engine.addFolder(join(root, 'other'));
    const { snapshot } = await engine.snapshot('other');
    await engine.snapshot('app');
    expect(() => engine.diff('app', snapshot.id)).toThrow(`no snapshot ${snapshot.id}`);
  });
});

describe('subpath exports', () => {
  it('resolve', async () => {
    await expect(
      Promise.all([
        import('@bendyline/linie-engine/analyzers'),
        import('@bendyline/linie-engine/ai'),
        import('@bendyline/linie-engine/report'),
      ]),
    ).resolves.toHaveLength(3);
  });
});
