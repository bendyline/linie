import { type Commit, LinieError } from '@bendyline/linie';
import { decode } from '../analyzers/analyze-content.ts';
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

/** Whether a file's text has a line that reads like this one, ignoring the space around it. */
export function hasLine(content: Buffer | null, line: string): boolean {
  const text = content ? decode(content) : null;
  return text?.split('\n').some((item) => item.trim() === line) ?? false;
}

/** The commit in a repository's range that brought a line into a file, or null. */
export async function commitBehind(
  repository: GitSource,
  range: { from: string; to: string },
  path: string,
  line: string,
): Promise<Commit | null> {
  if (line.length < 3) throw new LinieError('The line of this finding is too short to look for');
  const commits = repository.commits(range.from, range.to, MAX_SEARCHED_COMMITS);
  const found = await firstHolding(commits, (commit) => {
    const file = repository.fileAt(commit.id, path);
    return file?.kind === 'file' && hasLine(repository.readFile(file.id), line);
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
