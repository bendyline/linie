import { hash } from 'node:crypto';
import type { FileChange } from '@bendyline/linie';

export type EntryKind = 'file' | 'link' | 'folder';

export interface TreeEntry {
  name: string;
  kind: EntryKind;
  /** Content hash of a file, target hash of a link, or tree hash of a folder. */
  hash: string;
}

/** A file or link in a snapshot. Paths use `/` and are relative to the root. */
export interface SnapshotFile {
  path: string;
  kind: 'file' | 'link';
  hash: string;
}

export type ReadTree = (hash: string) => TreeEntry[];

// The prefix keeps a tree from ever having the same hash as a file.
const TREE_PREFIX = 'linie-tree-v1:';
const EMPTY_FILE = hash('sha256', '');

/** Compare by UTF-16 code unit, which no language setting can change. */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The stored form of a tree, and its hash. */
export function encodeTree(entries: readonly TreeEntry[]): { hash: string; text: string } {
  const sorted = [...entries].sort((a, b) => compareText(a.name, b.name));
  const text = JSON.stringify(sorted.map((entry) => [entry.kind, entry.hash, entry.name]));
  return { hash: hash('sha256', TREE_PREFIX + text), text };
}

export function decodeTree(text: string): TreeEntry[] {
  return (JSON.parse(text) as [EntryKind, string, string][]).map(([kind, entryHash, name]) => ({
    kind,
    hash: entryHash,
    name,
  }));
}

/** Every file and link below a tree. */
export function* listTree(readTree: ReadTree, root: string, parent = ''): Generator<SnapshotFile> {
  for (const entry of readTree(root)) {
    const path = parent + entry.name;
    if (entry.kind === 'folder') yield* listTree(readTree, entry.hash, `${path}/`);
    else yield { path, kind: entry.kind, hash: entry.hash };
  }
}

/** What changed between two trees. Folders with equal hashes are never opened. */
export function diffTrees(readTree: ReadTree, from: string, to: string): FileChange[] {
  const added: SnapshotFile[] = [];
  const removed: SnapshotFile[] = [];
  const changes: FileChange[] = [];

  const collect = (into: SnapshotFile[], entry: TreeEntry, path: string) => {
    if (entry.kind === 'folder') {
      for (const file of listTree(readTree, entry.hash, `${path}/`)) into.push(file);
    } else {
      into.push({ path, kind: entry.kind, hash: entry.hash });
    }
  };

  const compare = (fromHash: string, toHash: string, parent: string) => {
    if (fromHash === toHash) return;
    const before = new Map(readTree(fromHash).map((entry) => [entry.name, entry]));
    for (const entry of readTree(toHash)) {
      const path = parent + entry.name;
      const old = before.get(entry.name);
      before.delete(entry.name);
      if (!old) {
        collect(added, entry, path);
      } else if (old.kind === 'folder' && entry.kind === 'folder') {
        compare(old.hash, entry.hash, `${path}/`);
      } else if (old.kind === 'folder' || entry.kind === 'folder') {
        collect(removed, old, path);
        collect(added, entry, path);
      } else if (old.hash !== entry.hash || old.kind !== entry.kind) {
        changes.push({ type: 'modified', path, hash: entry.hash, previousHash: old.hash });
      }
    }
    for (const [name, old] of before) collect(removed, old, parent + name);
  };
  compare(from, to, '');

  for (const change of pairRenames(added, removed)) changes.push(change);
  return changes.sort((a, b) => compareText(a.path, b.path));
}

/** A file that vanished from one path and appeared at another was renamed. */
function pairRenames(added: SnapshotFile[], removed: SnapshotFile[]): FileChange[] {
  const keyOf = (file: SnapshotFile) => `${file.kind}:${file.hash}`;
  const candidates = Map.groupBy(removed, keyOf);

  const changes: FileChange[] = [];
  const matched = new Set<SnapshotFile>();
  for (const file of added) {
    // Empty files are all alike, so pairing them would be a guess.
    const options = file.hash === EMPTY_FILE ? [] : (candidates.get(keyOf(file)) ?? []);
    const sameName = options.findIndex((old) => baseName(old.path) === baseName(file.path));
    const [old] = options.splice(Math.max(sameName, 0), 1);
    if (old) {
      matched.add(old);
      changes.push({ type: 'renamed', path: file.path, previousPath: old.path, hash: file.hash });
    } else {
      changes.push({ type: 'added', path: file.path, hash: file.hash });
    }
  }
  for (const file of removed) {
    if (!matched.has(file)) changes.push({ type: 'removed', path: file.path, hash: file.hash });
  }
  return changes;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}
