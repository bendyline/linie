import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { type Corpus, LinieError, type Omission, type Snapshot } from '@bendyline/linie';
import type { ContentStore } from '@bendyline/linie-store';
import {
  MAX_CHANGED_FILES,
  type OpenGit,
  type Sides,
  type StoredFile,
  recordBeforeAfter,
  sizeLimit,
  special,
} from './compare.ts';
import { type IndexEntry, MODE, readIndex } from './index-file.ts';
import { type GitFile, type GitSource, blobId } from './source.ts';

const MAX_INDEX_BYTES = 500_000_000;
const MAX_FILE_BYTES = 100_000_000;

/**
 * Record what is not committed yet, as it was in the last commit and as it is now: every change to
 * the files that git tracks, or only what is staged. Files that git does not track are left to the
 * scan of the folder, because sorting them would mean obeying the project's `.gitignore`.
 */
export async function snapshotGitWork(
  store: ContentStore,
  corpus: Corpus,
  open: OpenGit,
): Promise<Snapshot> {
  const { source } = corpus;
  if (source.kind !== 'git-work') throw new Error('Not work in a repository');
  const repository = open(source.path);
  try {
    const head = repository.tryResolve('HEAD');
    const committed = new Map<string, GitFile>();
    for (const file of head ? repository.files(head) : []) committed.set(file.path, file);
    const { entries, written } = readIndexOf(repository);
    const sides = source.staged
      ? stagedSides(repository, committed, entries)
      : workSides(repository, committed, entries, written);
    const key = `git-work:${source.path}:${source.staged}:${head}:${fingerprint(sides)}`;
    return await recordBeforeAfter(store, corpus, key, () => sides);
  } finally {
    repository.close();
  }
}

function readIndexOf(repository: GitSource): { entries: IndexEntry[]; written: number } {
  const path = join(repository.location.folder, 'index');
  let file: number;
  try {
    file = openSync(path, 'r');
  } catch {
    // A repository where nothing was ever added has no index.
    return { entries: [], written: 0 };
  }
  try {
    const stat = fstatSync(file);
    if (stat.size > MAX_INDEX_BYTES) throw new LinieError('The git index is too large');
    const data = Buffer.alloc(stat.size);
    readSync(file, data, 0, data.length, 0);
    const entries = readIndex(data, repository.hash === 'sha256' ? 32 : 20);
    return { entries, written: Math.floor(stat.mtimeMs / 1000) };
  } finally {
    closeSync(file);
  }
}

/** What `git diff --cached` shows: the index compared with the last commit. */
function stagedSides(
  repository: GitSource,
  committed: Map<string, GitFile>,
  entries: readonly IndexEntry[],
): Sides {
  const builder = new SidesBuilder(repository);
  const staged = new Set<string>();
  for (const entry of entries) {
    staged.add(entry.path);
    const was = committed.get(entry.path);
    if (entry.stage !== 0) {
      builder.omit({ path: entry.path, reason: 'conflict' });
      continue;
    }
    if (entry.intentToAdd) {
      staged.delete(entry.path);
      continue;
    }
    if (was?.id === entry.id && was.kind === kindOf(entry.mode)) continue;
    builder.change(entry.path, was, { id: entry.id }, entry.mode);
  }
  for (const [path, was] of committed) if (!staged.has(path)) builder.change(path, was, null);
  return builder.sides();
}

/** What `git diff HEAD` shows: the files git tracks, as they are on disk, compared with the last commit. */
function workSides(
  repository: GitSource,
  committed: Map<string, GitFile>,
  entries: readonly IndexEntry[],
  written: number,
): Sides {
  const builder = new SidesBuilder(repository);
  const tracked = new Set<string>();
  const { workTree } = repository.location;
  for (const entry of entries) {
    if (tracked.has(entry.path)) continue;
    tracked.add(entry.path);
    const was = committed.get(entry.path);
    if (entry.skipWorktree) {
      if (was?.id !== entry.id) builder.change(entry.path, was, { id: entry.id }, entry.mode);
      continue;
    }
    const kind = kindOf(entry.mode);
    if (kind !== 'file') {
      if (was?.id !== entry.id) builder.omit(special(entry.path, kind));
      continue;
    }
    const path = join(workTree, entry.path);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat?.isFile()) {
      if (stat?.isSymbolicLink()) builder.omit(special(entry.path, 'link'));
      else if (was) builder.change(entry.path, was, null);
      continue;
    }
    // As git does: a file that looks as it did when it was staged is what was staged.
    const seconds = Math.floor(stat.mtimeMs / 1000);
    const looksStaged =
      entry.stage === 0 &&
      !entry.intentToAdd &&
      entry.size === stat.size % 2 ** 32 &&
      entry.mtimeSeconds === seconds % 2 ** 32 &&
      seconds < written;
    if (looksStaged && was?.id === entry.id && was.kind === 'file') continue;
    if (stat.size > MAX_FILE_BYTES) {
      builder.omit({ path: entry.path, reason: 'unreadable', detail: 'larger than 100 MB' });
      continue;
    }
    const content = readFileSync(path);
    if (was?.kind === 'file' && sameFile(repository, was, content)) continue;
    builder.change(entry.path, was, { content }, entry.mode);
  }
  for (const [path, was] of committed) if (!tracked.has(path)) builder.change(path, was, null);
  return builder.sides();
}

/** Whether a file on disk is what was committed, as git would see it after its usual conversions. */
function sameFile(repository: GitSource, committed: GitFile, content: Buffer): boolean {
  if (blobId(content, repository.hash) === committed.id) return true;
  const stored = repository.readFile(committed.id);
  // Git LFS commits a pointer and checks out the file it points to.
  const pointer =
    /^version https:\/\/git-lfs\.github\.com\/spec\/v1\noid sha256:([0-9a-f]{64})\n/.exec(
      stored.subarray(0, 300).toString('latin1'),
    );
  if (pointer) return createHash('sha256').update(content).digest('hex') === pointer[1];
  // Windows checks out text with CRLF line endings, and git commits it with LF.
  const crlf = Buffer.from('\r\n');
  return (
    content.includes(crlf) &&
    content.toString('latin1').replaceAll('\r\n', '\n') === stored.toString('latin1')
  );
}

function kindOf(mode: number): GitFile['kind'] {
  if (mode === MODE.link) return 'link';
  if (mode === MODE.submodule) return 'submodule';
  return 'file';
}

/** Where the new version of a file comes from: git's objects, or the disk. */
type After = { id: string } | { content: Buffer };

/** Collects what changed, and reads the files at the end, all at once where git reads them. */
class SidesBuilder {
  readonly #repository: GitSource;
  readonly #changes: { path: string; was: string | null; after: After | null }[] = [];
  readonly #omissions: Omission[] = [];

  constructor(repository: GitSource) {
    this.#repository = repository;
  }

  change(path: string, was: GitFile | undefined, after: After | null, mode?: number): void {
    if (this.#changes.length > MAX_CHANGED_FILES) {
      throw new LinieError('Too many files differ from the last commit. Scan the folder instead.');
    }
    const kind = mode === undefined ? 'file' : kindOf(mode);
    if (after && kind !== 'file') this.omit(special(path, kind));
    this.#changes.push({
      path,
      was: was?.kind === 'file' ? was.id : null,
      after: kind === 'file' ? after : null,
    });
  }

  omit(omission: Omission): void {
    if (!this.#omissions.some((item) => item.path === omission.path))
      this.#omissions.push(omission);
  }

  sides(): Sides {
    const ids = this.#changes.flatMap(({ was, after }) => [
      ...(was ? [was] : []),
      ...(after && 'id' in after ? [after.id] : []),
    ]);
    this.#repository.prefetch?.(ids);
    const count = sizeLimit();
    const before: StoredFile[] = [];
    const after: StoredFile[] = [];
    for (const change of this.#changes) {
      if (change.was)
        before.push({ path: change.path, content: count(this.#repository.readFile(change.was)) });
      if (change.after) {
        const content =
          'id' in change.after ? this.#repository.readFile(change.after.id) : change.after.content;
        after.push({ path: change.path, content: count(content) });
      }
    }
    return { before, after, omissions: this.#omissions };
  }
}

/** Names exactly these two states, so that the same work is not stored twice. */
function fingerprint({ before, after, omissions }: Sides): string {
  const hash = createHash('sha256');
  for (const [side, files] of [
    ['before', before],
    ['after', after],
  ] as const) {
    for (const file of files) {
      hash.update(`${side}\0${file.path}\0`);
      hash.update(createHash('sha256').update(file.content).digest());
    }
  }
  hash.update(JSON.stringify(omissions));
  return hash.digest('hex');
}
