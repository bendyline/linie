import { relative, sep } from 'node:path';
import type { Omission } from '@bendyline/linie';
import { type TreeEntry, compareText } from '../tree.ts';
import { WorkerPool, workerUrl } from '../worker-pool.ts';
import type { FolderCache, FolderReading, FolderRequest, ReadEntry } from './read-folder.ts';

export interface WalkOptions {
  root: string;
  ignore: readonly string[];
  linieHome: string;
  signal?: AbortSignal | undefined;
  onProgress?: ((files: number) => void) | undefined;
  loadCache(path: string): FolderCache;
  saveCache(path: string, files: FolderCache): void;
  /** Store a folder's entries and return the tree's hash. */
  addTree(entries: TreeEntry[], read: ReadEntry[]): string;
}

export interface Walk {
  root: string;
  files: number;
  bytes: number;
  omissions: Omission[];
}

/** Read a folder and everything below it, hashing files on worker threads. */
export async function walkFolder(options: WalkOptions): Promise<Walk> {
  const { root } = options;
  const pool = new WorkerPool<FolderRequest, FolderReading>(workerUrl(import.meta.url, './worker'));
  const linieData = relative(root, options.linieHome).split(sep).join('/');
  const omissions: Omission[] = [];
  let files = 0;
  let bytes = 0;

  /** Returns the folder's tree hash, or null when there is nothing in it. */
  const visit = async (path: string): Promise<string | null> => {
    options.signal?.throwIfAborted();
    const cache = options.loadCache(path);
    const reading = await pool.run({ root, path, ignore: options.ignore, linieData, cache });
    options.signal?.throwIfAborted();

    if (reading.cache) options.saveCache(path, reading.cache);
    for (const omission of reading.omissions) omissions.push(omission);
    files += reading.entries.length;
    for (const entry of reading.entries) if (entry.kind === 'file') bytes += entry.size;
    options.onProgress?.(files);

    const entries = reading.entries.map(
      ({ kind, name, hash }): TreeEntry => ({ kind, name, hash }),
    );
    await Promise.all(
      reading.folders.map(async (name) => {
        const hash = await visit(path ? `${path}/${name}` : name);
        if (hash) entries.push({ kind: 'folder', name, hash });
      }),
    );
    return entries.length > 0 || path === '' ? options.addTree(entries, reading.entries) : null;
  };

  try {
    const hash = (await visit('')) as string;
    const rootFailure = omissions.find((omission) => omission.path === '.');
    if (rootFailure) throw new Error(`Cannot read ${root} (${rootFailure.detail})`);
    // Folders finish in any order, so sort to keep equal scans equal.
    omissions.sort((a, b) => compareText(a.path, b.path));
    return { root: hash, files, bytes, omissions };
  } finally {
    await pool.close();
  }
}
