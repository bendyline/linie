import { describe, expect, it } from 'vitest';
import { inOrder, problemsIn, withVersion } from './npm-release.mjs';

describe('withVersion', () => {
  it('changes the version and nothing else', () => {
    const text =
      '{\n  "name": "a",\n  "version": "0.1.0",\n  "files": ["dist", "!x"],\n  "dependencies": { "b": "workspace:*" }\n}\n';
    expect(withVersion(text, '0.2.0')).toBe(text.replace('0.1.0', '0.2.0'));
  });

  it('fails without a version to replace', () => {
    expect(() => withVersion('{\n  "name": "a"\n}\n', '0.2.0')).toThrow('no version');
  });
});

describe('inOrder', () => {
  it('puts each package after those it depends on', () => {
    const cli = { name: 'cli', dependencies: { engine: 'workspace:*', commander: '1.0.0' } };
    const engine = { name: 'engine', dependencies: { core: 'workspace:*' } };
    const react = { name: 'react', peerDependencies: { core: 'workspace:*' } };
    const core = { name: 'core' };
    expect(inOrder([cli, engine, react, core])).toEqual([core, engine, cli, react]);
  });

  it('refuses a circle', () => {
    const a = { name: 'a', dependencies: { b: 'workspace:*' } };
    const b = { name: 'b', dependencies: { a: 'workspace:*' } };
    expect(() => inOrder([a, b])).toThrow('depends on itself');
  });
});

describe('problemsIn', () => {
  const versions = new Map([
    ['core', '0.1.0'],
    ['cli', '0.2.0'],
  ]);
  const manifest = {
    name: 'cli',
    version: '0.2.0',
    publishConfig: { access: 'public' },
    bin: { linie: './dist/bin.js' },
    exports: { '.': { '@bendyline/source': './src/index.ts', import: './dist/index.js' } },
    dependencies: { core: '0.1.0', zod: '4.0.0' },
  };
  const files = ['package.json', 'README.md', 'LICENSE', 'dist/bin.js', 'dist/index.js'];

  it('accepts a complete package, without the source that only the repository has', () => {
    expect(problemsIn(manifest, files, versions)).toEqual([]);
  });

  it('names what is missing and what should not ship', () => {
    const packed = ['package.json', 'LICENSE', 'dist/bin.js', 'dist/bin.js.map', 'dist/a.test.js'];
    expect(problemsIn(manifest, packed, versions)).toEqual([
      'lacks README.md',
      'lacks dist/index.js',
      'contains dist/bin.js.map',
      'contains dist/a.test.js',
    ]);
  });

  it('refuses dependencies that nobody could install', () => {
    for (const core of ['workspace:*', '0.0.9']) {
      const wrong = { ...manifest, dependencies: { core } };
      expect(problemsIn(wrong, files, versions)).toEqual([`depends on core ${core}, not 0.1.0`]);
    }
  });
});
