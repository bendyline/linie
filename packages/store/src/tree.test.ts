import { hash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type TreeEntry, decodeTree, diffTrees, encodeTree, listTree } from './tree.ts';

type Folder = { [name: string]: string | Folder };

/** Builds trees in memory from nested objects whose strings are file contents. */
class Trees {
  readonly #trees = new Map<string, TreeEntry[]>();
  opened = 0;

  add(folder: Folder): string {
    const entries = Object.entries(folder).map(
      ([name, value]): TreeEntry =>
        typeof value === 'string'
          ? { name, kind: 'file', hash: hash('sha256', value) }
          : { name, kind: 'folder', hash: this.add(value) },
    );
    const tree = encodeTree(entries);
    this.#trees.set(tree.hash, decodeTree(tree.text));
    return tree.hash;
  }

  read = (treeHash: string): TreeEntry[] => {
    this.opened += 1;
    return this.#trees.get(treeHash) ?? [];
  };
}

function diff(before: Folder, after: Folder) {
  const trees = new Trees();
  return diffTrees(trees.read, trees.add(before), trees.add(after)).map((change) => {
    const { hash: _hash, ...rest } = change;
    return rest;
  });
}

describe('encodeTree', () => {
  it('ignores the order entries arrive in', () => {
    const trees = new Trees();
    expect(trees.add({ a: '1', b: '2', B: '3' })).toBe(trees.add({ B: '3', b: '2', a: '1' }));
  });

  it('keeps names that are hard to store', () => {
    const entries = ['__proto__', 'line\nbreak', 'quote"', 'half\ud800'].map(
      (name): TreeEntry => ({ name, kind: 'file', hash: hash('sha256', name) }),
    );
    expect(decodeTree(encodeTree(entries).text).map((entry) => entry.name)).toEqual([
      '__proto__',
      'half\ud800',
      'line\nbreak',
      'quote"',
    ]);
  });
});

describe('listTree', () => {
  it('lists files with full paths', () => {
    const trees = new Trees();
    const root = trees.add({ src: { lib: { 'a.ts': '1' } }, 'b.ts': '2' });
    expect([...listTree(trees.read, root)].map((file) => file.path)).toEqual([
      'b.ts',
      'src/lib/a.ts',
    ]);
  });
});

describe('diffTrees', () => {
  it('reports added, removed and modified files', () => {
    expect(diff({ a: '1', b: '2', c: '3' }, { a: '1', b: 'two', d: '4' })).toEqual([
      { type: 'modified', path: 'b', previousHash: hash('sha256', '2') },
      { type: 'removed', path: 'c' },
      { type: 'added', path: 'd' },
    ]);
  });

  it('pairs a moved file with the old path that has the same name', () => {
    expect(
      diff({ old: { 'a.ts': 'x', 'b.ts': 'x' } }, { new: { 'b.ts': 'x', 'a.ts': 'x' } }),
    ).toEqual([
      { type: 'renamed', path: 'new/a.ts', previousPath: 'old/a.ts' },
      { type: 'renamed', path: 'new/b.ts', previousPath: 'old/b.ts' },
    ]);
  });

  it('does not guess at renames of empty files', () => {
    expect(diff({ a: '' }, { b: '' })).toEqual([
      { type: 'removed', path: 'a' },
      { type: 'added', path: 'b' },
    ]);
  });

  it('handles a file that becomes a folder', () => {
    expect(diff({ x: '1' }, { x: { y: '2' } })).toEqual([
      { type: 'removed', path: 'x' },
      { type: 'added', path: 'x/y' },
    ]);
  });

  it('opens only the folders that changed', () => {
    const trees = new Trees();
    const big = Object.fromEntries(
      Array.from({ length: 50 }, (_, n) => [`folder${n}`, { file: String(n) }]),
    );
    const before = trees.add(big);
    const after = trees.add({ ...big, folder7: { file: 'changed' } });
    diffTrees(trees.read, before, after);
    // The two roots and the two versions of folder7.
    expect(trees.opened).toBe(4);
  });
});
