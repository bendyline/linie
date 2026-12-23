import {
  type Corpus,
  LinieError,
  type Omission,
  OmissionSchema,
  type Snapshot,
} from '@bendyline/linie';
import type { ContentStore } from '@bendyline/linie-store';
import { z } from 'zod';
import { type CommitMessage, MAX_MESSAGES } from '../wording/messages.ts';
import type { GitFile, GitSource } from './source.ts';

import { MAX_CHANGED_FILES, MAX_COMPARED_BYTES } from './limits.ts';

export { MAX_CHANGED_FILES } from './limits.ts';

export interface StoredFile {
  path: string;
  content: Buffer;
}

/** Two states of the files that a change touches. */
export interface Sides {
  before: StoredFile[];
  after: StoredFile[];
  omissions: Omission[];
}

const NotesSchema = z.object({ omissions: z.array(OmissionSchema) });

/** Opens the repository a folder is in, by whatever means the user allowed. */
export type OpenGit = (folder: string) => GitSource;

/**
 * Record two states of the files that a change touches. The first becomes the earlier snapshot,
 * so everything Linie can say about changes applies: which findings the change adds, and which it
 * fixes. `key` names exactly these two states; when Linie kept them before, nothing is read again.
 */
export async function recordBeforeAfter(
  store: ContentStore,
  corpus: Corpus,
  key: string,
  read: () => Sides | Promise<Sides>,
): Promise<Snapshot> {
  const kept = [store.getArtifact(`${key}:before`), store.getArtifact(`${key}:after`)] as const;
  const notes = NotesSchema.safeParse(kept[1]?.notes);
  let trees: { before: string; after: string };
  let omissions: Omission[];
  if (kept[0] && kept[1] && notes.success) {
    trees = { before: kept[0].tree, after: kept[1].tree };
    omissions = notes.data.omissions;
  } else {
    const sides = await read();
    omissions = sides.omissions;
    trees = {
      before: store.putArtifact(`${key}:before`, sides.before, null).tree,
      after: store.putArtifact(`${key}:after`, sides.after, { omissions }).tree,
    };
  }
  const latest = store.latestSnapshot(corpus.id);
  const parent = latest?.parentId ? store.getSnapshot(latest.parentId) : null;
  if (latest?.root === trees.after && parent?.root === trees.before) return latest;
  store.recordTree(corpus.id, trees.before, []);
  return store.recordTree(corpus.id, trees.after, omissions, { always: true }).snapshot;
}

/**
 * Record the files that differ between two branches, as they were and as they are. Only what the
 * branch did counts: it is compared with where it parted from the base.
 */
export async function snapshotGitRange(
  store: ContentStore,
  corpus: Corpus,
  open: OpenGit,
): Promise<Snapshot> {
  const { source } = corpus;
  if (source.kind !== 'git-range') throw new Error('Not a git range');
  const repository = open(source.path);
  try {
    const head = repository.resolve(source.head);
    const base = repository.resolve(source.base);
    // What main gained since the branch began is not the branch's doing.
    const parted = repository.mergeBase(base, head);
    if (!parted) throw new LinieError(`${source.base} and ${source.head} share no history`);
    return await recordBeforeAfter(store, corpus, `git:${source.path}:${parted}:${head}`, () =>
      readChanges(repository, parted, head),
    );
  } finally {
    repository.close();
  }
}

/** What the commits of a branch say, since it parted from the base. Oldest first. */
export function rangeMessages(corpus: Corpus, open: OpenGit): CommitMessage[] {
  const { source } = corpus;
  if (source.kind !== 'git-range') return [];
  const repository = open(source.path);
  try {
    const head = repository.resolve(source.head);
    const parted = repository.mergeBase(repository.resolve(source.base), head);
    return parted ? repository.commits(parted, head, MAX_MESSAGES) : [];
  } finally {
    repository.close();
  }
}

/** The files that differ between two commits, as they were and as they are. */
export function readChanges(repository: GitSource, from: string, to: string): Sides {
  const before: GitFile[] = [];
  const after: GitFile[] = [];
  const omissions: Omission[] = [];
  for (const { path, from: was, to: is } of repository.changes(from, to)) {
    if (was?.kind === 'file') before.push(was);
    if (is?.kind === 'file') after.push(is);
    if (is && is.kind !== 'file') omissions.push(special(path, is.kind));
    if (after.length + before.length > 2 * MAX_CHANGED_FILES) {
      throw new LinieError('The two differ in too many files. Scan the folder instead.');
    }
  }
  repository.prefetch?.([...before, ...after].map((file) => file.id));
  const count = sizeLimit();
  const read = (files: GitFile[]) =>
    files.map((file) => ({ path: file.path, content: count(repository.readFile(file.id)) }));
  return { before: read(before), after: read(after), omissions };
}

export function special(path: string, kind: 'link' | 'submodule'): Omission {
  return { path, reason: 'special', detail: kind === 'link' ? 'a link' : 'a submodule' };
}

/** Counts what a comparison holds, and stops it at the limit. */
export function sizeLimit(): (content: Buffer) => Buffer {
  let bytes = 0;
  return (content) => {
    bytes += content.length;
    if (bytes > MAX_COMPARED_BYTES) {
      throw new LinieError(
        'The files that differ are too large together. Scan the folder instead.',
      );
    }
    return content;
  };
}
