import { createHash, hash } from 'node:crypto';
import {
  constants,
  closeSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  readlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import type { Omission } from '@bendyline/linie';

/** For each file: how it looked on disk, and the hash and size of what was read. */
export type FolderCache = Record<string, [signature: string, hash: string, size: number]>;

export interface FolderRequest {
  /** Absolute path of the scanned root. */
  root: string;
  /** Folder to read, relative to the root, with `/`. Empty for the root itself. */
  path: string;
  ignore: readonly string[];
  /** Linie's data directory, relative to the root. It matches only when it is inside. */
  linieData: string;
  cache: FolderCache;
}

export type ReadEntry =
  | { kind: 'file'; name: string; hash: string; size: number }
  | { kind: 'link'; name: string; hash: string; target: string };

export interface FolderReading {
  entries: ReadEntry[];
  folders: string[];
  omissions: Omission[];
  /** The new cache, or null when the old one is still right. */
  cache: FolderCache | null;
}

const CHUNK_BYTES = 1024 * 1024;
const chunk = Buffer.allocUnsafeSlow(CHUNK_BYTES);

/** The coarsest file timestamps in common use are two seconds apart (FAT). */
const TIMESTAMP_SLACK_MS = 2000;

/**
 * Parts of a repository's folder that can make git run commands, there or in the worktrees and
 * submodules it keeps. `commondir` names the folder that git takes the rest from. What else is there
 * is git's own storage.
 */
const GIT_KEPT = new Set([
  'commondir',
  'config',
  'config.worktree',
  'hooks',
  'modules',
  'worktrees',
]);

/** Read one folder: hash its files, unless the cache proves they did not change. */
export function readFolder(request: FolderRequest): FolderReading {
  const { path: folder, cache } = request;
  const reading: FolderReading = { entries: [], folders: [], omissions: [], cache: null };
  const omit = (path: string, reason: Omission['reason'], detail?: string) =>
    reading.omissions.push({ path, reason, ...(detail === undefined ? {} : { detail }) });

  let names: string[];
  try {
    names = readdirSync(join(request.root, folder));
  } catch (error) {
    omit(folder || '.', 'unreadable', errorCode(error));
    return reading;
  }

  const part = partOfGit(request.root, folder);
  if (part === 'repository') names = names.filter((name) => GIT_KEPT.has(name.toLowerCase()));
  // Git puts these in every new repository, and never runs them.
  if (part === 'hooks') names = names.filter((name) => !name.toLowerCase().endsWith('.sample'));
  // One entry stands for all that is left out below.
  if (/(^|\/)\.git$/i.test(folder)) omit(folder, 'git-internals');

  const nextCache: FolderCache = {};
  let cacheChanged = false;

  for (const name of names) {
    const path = folder ? `${folder}/${name}` : name;
    if (path === request.linieData) {
      omit(path, 'linie-data');
      continue;
    }
    if (request.ignore.some((rule) => rule === (rule.includes('/') ? path : name))) {
      omit(path, 'ignored');
      continue;
    }

    const absolute = join(request.root, path);
    const readAt = Date.now();
    try {
      const stat = lstatSync(absolute, { bigint: true });
      if (stat.isDirectory()) {
        reading.folders.push(name);
      } else if (stat.isSymbolicLink()) {
        // Windows reports the same link with backslashes.
        const raw = readlinkSync(absolute);
        const target = process.platform === 'win32' ? raw.replaceAll('\\', '/') : raw;
        reading.entries.push({ kind: 'link', name, target, hash: hash('sha256', target) });
      } else if (stat.isFile()) {
        // Git takes no settings from a folder that is no repository.
        if (part === 'names') continue;
        const signature = `${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.ino}`;
        const cached = Object.hasOwn(cache, name) ? cache[name] : undefined;
        const known = cached?.[0] === signature;
        const content = known ? { hash: cached[1], size: cached[2] } : hashFile(absolute);
        reading.entries.push({ kind: 'file', name, ...content });
        if (!known) cacheChanged = true;

        // A file changed this recently could change again without its times
        // moving, so it is not cached and the next scan reads it again.
        const changedAt = stat.mtimeNs > stat.ctimeNs ? stat.mtimeNs : stat.ctimeNs;
        if (known || readAt - Number(changedAt / 1_000_000n) > TIMESTAMP_SLACK_MS) {
          // A plain assignment would lose a file named `__proto__`.
          Object.defineProperty(nextCache, name, {
            value: [signature, content.hash, content.size],
            enumerable: true,
          });
        }
      } else {
        omit(path, 'special');
      }
    } catch (error) {
      omit(path, 'unreadable', errorCode(error));
    }
  }

  if (cacheChanged || Object.keys(nextCache).length !== Object.keys(cache).length) {
    reading.cache = nextCache;
  }
  return reading;
}

/**
 * What a folder in `.git` is: a repository, its hooks, or a folder that holds repositories. The name
 * alone does not say, as a submodule can be named `hooks` or `vendor/lib`. Null for any other folder.
 */
function partOfGit(root: string, folder: string): 'repository' | 'hooks' | 'names' | null {
  const names = folder.split('/');
  const start = names.findIndex((name) => name.toLowerCase() === '.git');
  if (start === -1) return null;
  let part: 'repository' | 'names' = 'repository';
  for (let at = start + 1; at < names.length; at++) {
    const name = (names[at] as string).toLowerCase();
    if (part === 'repository' && name === 'hooks') return 'hooks';
    const holdsOthers: boolean =
      part === 'repository' && (name === 'modules' || name === 'worktrees');
    const path = join(root, ...names.slice(0, at + 1));
    part = !holdsOthers && isRepository(path) ? 'repository' : 'names';
  }
  return part;
}

/** Git takes a folder without this file for no repository. It can be a link that leads nowhere. */
function isRepository(folder: string): boolean {
  try {
    return lstatSync(join(folder, 'HEAD'), { throwIfNoEntry: false }) !== undefined;
  } catch {
    // It is there, but cannot be read.
    return true;
  }
}

/** Open for reading, without following a link or waiting on a pipe that took the file's place. */
function openFile(path: string): number {
  return openSync(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
}

function hashFile(path: string): { hash: string; size: number } {
  const file = openFile(path);
  try {
    let size = readSync(file, chunk, 0, CHUNK_BYTES, null);
    if (size < CHUNK_BYTES) return { hash: hash('sha256', chunk.subarray(0, size)), size };

    const digest = createHash('sha256').update(chunk);
    for (;;) {
      const read = readSync(file, chunk, 0, CHUNK_BYTES, null);
      if (read === 0) return { hash: digest.digest('hex'), size };
      digest.update(chunk.subarray(0, read));
      size += read;
    }
  } finally {
    closeSync(file);
  }
}

/** A file's content, or null when it is no longer the content with this hash. */
export function readContent(path: string, expectedHash: string): Buffer | null {
  const file = openFile(path);
  try {
    const content = readFileSync(file);
    return hash('sha256', content) === expectedHash ? content : null;
  } finally {
    closeSync(file);
  }
}

function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException).code ?? String(error);
}
