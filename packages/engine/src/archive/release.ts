import { hash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { type Corpus, LinieError, type Omission, type Snapshot } from '@bendyline/linie';
import type { ContentStore } from '@bendyline/linie-store';
import { type Notes, NotesSchema } from '../notes.ts';
import type { ArchiveContent } from './entry.ts';
import { openArchive } from './open-archive.ts';
import { ODDITY_RULES, checkRelease } from './release-checks.ts';

/** Change it when a release would be read or judged differently. */
const VERSION = 'v1';

/**
 * Record what is inside a release file. When an earlier release is given, it
 * becomes the snapshot before, so that Linie can say what changed.
 */
export function snapshotRelease(store: ContentStore, corpus: Corpus): Snapshot {
  const { source } = corpus;
  if (source.kind !== 'release') throw new Error('Not a release');
  const before = source.previous === null ? null : openRelease(store, source.previous);
  const now = openRelease(store, source.path);

  const latest = store.latestSnapshot(corpus.id);
  const parent = latest?.parentId ? store.getSnapshot(latest.parentId) : null;
  if (latest?.root === now.tree && (!before || parent?.root === before.tree)) return latest;
  if (before) store.recordTree(corpus.id, before.tree, omissions(before.notes));
  return store.recordTree(corpus.id, now.tree, omissions(now.notes), { always: before !== null })
    .snapshot;
}

function omissions(notes: Notes): Omission[] {
  return notes.closed.map((path) => ({ path, reason: 'not-opened' }));
}

function openRelease(store: ContentStore, path: string): { tree: string; notes: Notes } {
  let content: Buffer;
  try {
    content = readFileSync(path);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    const tooLarge = code === 'ERR_FS_FILE_TOO_LARGE';
    throw new LinieError(
      tooLarge ? `${path} is larger than the 2 GB Linie can read` : `Cannot open ${path} (${code})`,
    );
  }
  const id = `release:${VERSION}:${hash('sha256', content)}`;
  const known = store.getArtifact(id);
  const knownNotes = NotesSchema.safeParse(known?.notes).data;
  if (known && knownNotes) return { tree: known.tree, notes: knownNotes };

  const { files, oddities } = unpack(basename(path), content);
  const notes: Notes = {
    findings: [
      ...oddities.map(({ kind, path: where }) => ({
        path: where,
        finding: { ...ODDITY_RULES[kind], line: 1, evidence: where },
      })),
      ...checkRelease(files),
    ],
    closed: oddities
      .filter(({ kind }) => kind === 'cannot-unpack' || kind === 'encrypted')
      .map((oddity) => oddity.path),
    askedForHidden: null,
  };
  return { tree: store.putArtifact(id, files, notes).tree, notes };
}

/** A program or an unknown format is a release of one file, which stays closed. */
function unpack(name: string, content: Buffer): ArchiveContent {
  const asOneFile: ArchiveContent = {
    files: [{ path: name, content, mode: null }],
    oddities: [{ kind: 'cannot-unpack', path: name }],
  };
  try {
    return openArchive(name, content);
  } catch (error) {
    if (error instanceof LinieError && /does not know|cannot look inside/.test(error.message)) {
      return asOneFile;
    }
    throw error;
  }
}
