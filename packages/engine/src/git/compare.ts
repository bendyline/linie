import { type Corpus, LinieError, type Omission, type Snapshot } from '@bendyline/linie';
import type { ContentStore } from '@bendyline/linie-store';
import { type GitFile, GitRepository } from './repository.ts';

const MAX_CHANGED_FILES = 20_000;

/**
 * Record the files that differ between two branches, as they were and as they
 * are. The first becomes the earlier snapshot, so everything Linie can say
 * about changes applies: which findings the branch adds, and which it fixes.
 */
export function snapshotGitRange(store: ContentStore, corpus: Corpus): Snapshot {
  const { source } = corpus;
  if (source.kind !== 'git-range') throw new Error('Not a git range');
  const repository = new GitRepository(source.path);
  try {
    const head = repository.resolve(source.head);
    const base = repository.resolve(source.base);
    // What main gained since the branch began is not the branch's doing.
    const parted = repository.mergeBase(base, head);
    if (!parted) throw new LinieError(`${source.base} and ${source.head} share no history`);

    const before: GitFile[] = [];
    const after: GitFile[] = [];
    const omissions: Omission[] = [];
    for (const { path, from, to } of repository.changes(parted, head)) {
      if (from?.kind === 'file') before.push(from);
      if (to?.kind === 'file') after.push(to);
      if (to && to.kind !== 'file') {
        const detail = to.kind === 'link' ? 'a link' : 'a submodule';
        omissions.push({ path, reason: 'special', detail });
      }
      if (after.length > MAX_CHANGED_FILES) {
        throw new LinieError('The two differ in too many files. Scan the folder instead.');
      }
    }
    const record = (id: string, files: GitFile[]) =>
      store.putArtifact(
        `git:${source.path}:${parted}:${head}:${id}`,
        files.map((file) => ({ path: file.path, content: repository.readFile(file.id) })),
        null,
      ).tree;
    const trees = { before: record('before', before), after: record('after', after) };

    const latest = store.latestSnapshot(corpus.id);
    const parent = latest?.parentId ? store.getSnapshot(latest.parentId) : null;
    if (latest?.root === trees.after && parent?.root === trees.before) return latest;
    store.recordTree(corpus.id, trees.before, []);
    return store.recordTree(corpus.id, trees.after, omissions, { always: true }).snapshot;
  } finally {
    repository.close();
  }
}
