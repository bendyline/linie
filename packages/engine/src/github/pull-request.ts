import {
  type Corpus,
  GIT_LIMITS,
  LinieError,
  type Omission,
  type Snapshot,
} from '@bendyline/linie';
import type { ContentStore } from '@bendyline/linie-store';
import { type StoredFile, recordBeforeAfter, sizeLimit, special } from '../git/compare.ts';
import { inLanes } from '../net/downloader.ts';
import type { GitHub, PulledFile } from './gh.ts';

const LANES = 4;

/**
 * Record the files that a pull request changes, as they were where its branch parted and as they
 * are now. They are fetched one by one into Linie's store: nothing is checked out, and nothing
 * reaches the project's folder.
 */
export async function snapshotPullRequest(
  store: ContentStore,
  corpus: Corpus,
  github: GitHub,
  signal?: AbortSignal,
): Promise<Snapshot> {
  const { source } = corpus;
  if (source.kind !== 'pull-request') throw new Error('Not a pull request');
  const repository = { host: source.host, owner: source.owner, repo: source.repo };
  const pull = await github.pullRequest(repository, source.number);
  const parted = await github.mergeBase(repository, pull.baseCommit, pull.headCommit);
  const key = `github:${source.host}/${source.owner}/${source.repo}:${parted}:${pull.headCommit}`;
  return recordBeforeAfter(store, corpus, key, async () => {
    if (pull.changedFiles > GIT_LIMITS.pullRequestFiles) {
      throw new LinieError(
        `Pull request ${source.number} changes ${pull.changedFiles} files. Fetch its branch and compare it on this computer instead.`,
      );
    }
    const files = (await github.changedFiles(repository, source.number, pull.changedFiles)).filter(
      (file) =>
        isPlainPath(file.filename) &&
        (!file.previous_filename || isPlainPath(file.previous_filename)),
    );
    const jobs = files.flatMap((file) => [
      ...(file.status === 'added'
        ? []
        : [
            {
              side: 'before' as const,
              path: file.previous_filename ?? file.filename,
              commit: parted,
            },
          ]),
      ...(file.status === 'removed'
        ? []
        : [{ side: 'after' as const, path: file.filename, commit: pull.headCommit }]),
    ]);
    const sides = { before: [] as StoredFile[], after: [] as StoredFile[] };
    const omissions: Omission[] = [];
    const count = sizeLimit();
    await inLanes(jobs, LANES, async (job) => {
      signal?.throwIfAborted();
      const found: PulledFile = await github.fileAt(repository, job.path, job.commit);
      if (found.kind === 'file')
        sides[job.side].push({ path: job.path, content: count(found.content) });
      else if (job.side === 'before' || found.kind === 'missing') return;
      else if (found.kind === 'too-large') {
        omissions.push({ path: job.path, reason: 'not-downloaded', detail: 'larger than 20 MB' });
      } else omissions.push(special(job.path, found.kind));
    });
    const byPath = (a: StoredFile, b: StoredFile) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
    return { before: sides.before.sort(byPath), after: sides.after.sort(byPath), omissions };
  });
}

/** Git allows no other paths, and the store must get none that leaves its folder. */
function isPlainPath(path: string): boolean {
  return path.split('/').every((name) => name !== '' && name !== '.' && name !== '..');
}
