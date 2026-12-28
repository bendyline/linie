import type { Commit } from '@bendyline/linie';
import { keptLines, linesOf } from '../kept-lines.ts';
import type { CommitObject, GitSource } from './source.ts';

/** Commits that a search for where a line came from may read. */
export const MAX_SEARCHED_COMMITS = 1_000;

/**
 * The first of some commits, oldest first, whose version of a file holds a line. A line that a
 * change brought stays from that commit on, so halving the range each time finds it in a few
 * reads. Null when even the newest does not hold it.
 */
export async function firstHolding<Item>(
  items: readonly Item[],
  holds: (item: Item) => boolean | Promise<boolean>,
): Promise<Item | null> {
  let low = 0;
  let high = items.length - 1;
  if (high < 0 || !(await holds(items[high] as Item))) return null;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (await holds(items[middle] as Item)) high = middle;
    else low = middle + 1;
  }
  return items[low] as Item;
}

/**
 * Tells whether an earlier version of a file already had a line of the present one. Another that
 * reads the same is not it, or Linie would name the wrong commit. Null when there is no such line.
 */
export function lineIn(
  content: Buffer | null,
  line: number,
): ((earlier: Buffer | null) => boolean) | null {
  const now = linesOf(content);
  if (!now?.[line - 1]) return null;
  return (earlier) => keptLines(linesOf(earlier) ?? [], now).has(line);
}

/** The commit in a repository's range that brought a line into a file, or null. */
export async function commitBehind(
  repository: GitSource,
  range: { from: string; to: string },
  path: string,
  hadLine: (earlier: Buffer | null) => boolean,
): Promise<Commit | null> {
  const commits = repository.commits(range.from, range.to, MAX_SEARCHED_COMMITS);
  const found = await firstHolding(commits, (commit) => {
    const file = repository.fileAt(commit.id, path);
    return file?.kind === 'file' && hadLine(repository.readFile(file.id));
  });
  return found && toCommit(found);
}

export function toCommit(commit: CommitObject): Commit {
  return {
    id: commit.id,
    author: commit.author,
    time: commit.authored * 1000,
    subject: commit.subject,
  };
}
