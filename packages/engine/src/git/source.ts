import { createHash } from 'node:crypto';
import type { GitBranch } from '@bendyline/linie';
import { GIT_TEXT_CHARS, LinieError } from '@bendyline/linie';
import type { GitLocation } from './locate.ts';

export interface GitFile {
  path: string;
  id: string;
  kind: 'file' | 'link' | 'submodule';
}

export interface GitChange {
  path: string;
  from?: GitFile;
  to?: GitFile;
}

/** What a commit says about itself. Author and subject were written by whoever made it. */
export interface CommitObject {
  id: string;
  tree: string;
  parents: string[];
  author: string;
  /** When it was committed, in seconds since 1970. */
  time: number;
  /** When it was written, in seconds since 1970. */
  authored: number;
  subject: string;
  /** All of it, up to a limit. Only the wording check reads this, and no model ever does. */
  message: string;
}

/** Longer ones are no longer written by people. */
export const MESSAGE_CHARS = 10_000;

export interface GitRemote {
  name: string;
  url: string;
}

/**
 * Reads a repository: Linie's own reader, or the `git` program where the user allowed it and
 * that reader cannot. Everything it returns came from a repository that may be hostile.
 */
export interface GitSource {
  readonly location: GitLocation;
  /** `sha1`, or `sha256` in repositories that name objects that way. */
  readonly hash: 'sha1' | 'sha256';
  readonly readBy: 'linie' | 'git';
  /** The branch checked out, or null when a commit is checked out directly. */
  branch(): string | null;
  /** The commit a branch, tag or full commit id stands for. */
  resolve(name: string): string;
  /** Null when the name stands for nothing. */
  tryResolve(name: string): string | null;
  /** Local branches first. */
  branches(limit: number): GitBranch[];
  remotes(): GitRemote[];
  /** The branch a remote checks out, such as `origin/main`, or null. */
  remoteHead(remote: string): string | null;
  /** The newest commit that two share, where their work parted. */
  mergeBase(a: string, b: string): string | null;
  /** Commits that `to` has and `from` has not, oldest first. */
  commits(from: string | null, to: string, limit: number): CommitObject[];
  commit(id: string): CommitObject;
  /** Files that differ between two commits. */
  changes(from: string, to: string): Iterable<GitChange>;
  /** Every file of a commit. */
  files(commit: string): Iterable<GitFile>;
  /** The file at a path in a commit, or null when it has none there. */
  fileAt(commit: string, path: string): GitFile | null;
  readFile(id: string): Buffer;
  /** Read many files at once, where that is faster than one by one. */
  prefetch?(ids: readonly string[]): void;
  close(): void;
}

/** Linie's reader cannot read this repository, though git might. */
export class UnsupportedRepositoryError extends LinieError {}

const MAX_PARENTS = 64;

export function parseCommit(id: string, data: Buffer): CommitObject {
  const text = data.toString('utf8');
  const end = text.indexOf('\n\n');
  const header = end === -1 ? text : text.slice(0, end);
  const tree = /^tree ([0-9a-f]{40,64})$/m.exec(header)?.[1];
  if (!tree) throw new LinieError(`Commit ${id} is damaged`);
  const author = whoAndWhen(header, 'author');
  const committer = whoAndWhen(header, 'committer');
  const message = end === -1 ? '' : text.slice(end + 2);
  return {
    id,
    tree,
    parents: [...header.matchAll(/^parent ([0-9a-f]{40,64})$/gm)]
      .slice(0, MAX_PARENTS)
      .map((match) => match[1] as string),
    author: (author?.name ?? '').trim().slice(0, GIT_TEXT_CHARS),
    time: committer?.time ?? author?.time ?? 0,
    authored: author?.time ?? committer?.time ?? 0,
    subject: subjectOf(message),
    message: message.slice(0, MESSAGE_CHARS),
  };
}

/**
 * Reads a line such as `author Ada <ada@example.com> 1700000000 +0000`, or null when it is damaged.
 *
 * The line can be as long as a whole object. One pattern for all of it would try every ` <` as the
 * start of the address and read on from each, which takes hours for a line of some megabytes. So
 * this reads it from the end, where the time is, and passes over each part once.
 */
function whoAndWhen(header: string, field: 'author' | 'committer') {
  const start = `\n${header}`.indexOf(`\n${field} `);
  if (start === -1) return null;
  const end = header.indexOf('\n', start);
  const line = header.slice(start + field.length + 1, end === -1 ? undefined : end);
  const when = /> (\d+) [+-]\d{4}$/.exec(line);
  if (!when) return null;
  const address = line.lastIndexOf(' <', when.index);
  if (address === -1 || line.slice(address, when.index).includes('>')) return null;
  return { name: line.slice(0, address), time: Number(when[1]) };
}

/** The first line of what a commit says. */
export function subjectOf(message: string): string {
  return (message.split('\n', 1)[0] ?? '').trim().slice(0, GIT_TEXT_CHARS);
}

/** The id git gives a file with this content. */
export function blobId(content: Buffer, hash: GitSource['hash']): string {
  return createHash(hash).update(`blob ${content.length}\0`).update(content).digest('hex');
}

/** A branch, tag or commit as people type them. Anything else is refused before git sees it. */
export function isGitName(name: string): boolean {
  return (
    /^[\w./@+-]{1,250}$/.test(name) &&
    !name.startsWith('-') &&
    !name.includes('..') &&
    !name.endsWith('.lock')
  );
}
