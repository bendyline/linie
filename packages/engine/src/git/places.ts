import { statSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { type Corpus, FileFindingSchema, type Snapshot, holdsPackages } from '@bendyline/linie';
import type { ContentStore, SnapshotFile } from '@bendyline/linie-store';
import { z } from 'zod';
import { MAX_TEXT_BYTES, decode } from '../analyzers/analyze-content.ts';
import { type FoundInPlace, checkGitPlaces } from '../analyzers/git-places.ts';
import { BUILT_IN_VERSION } from '../analyzers/version.ts';
import { contentOf, contentRequest } from '../content.ts';

/** The analyzer that follows git to settings and hooks outside `.git`, kept for a snapshot's root. */
export const GIT_PLACES = 'git-places';

const PlacesSchema = z.strictObject({
  findings: z.array(
    z.strictObject({ path: z.string(), file: z.string(), finding: FileFindingSchema }),
  ),
});

function placesKey(root: string) {
  return { subject: root, analyzer: GIT_PLACES, version: BUILT_IN_VERSION, settings: '' };
}

/**
 * Check what git would read and run in some snapshots from places that single files do not show.
 * It is quick, so every scan does it again: what a snapshot leaves out can change on its own.
 */
export async function checkPlaces(
  store: ContentStore,
  corpus: Corpus,
  snapshots: readonly Snapshot[],
  signal?: AbortSignal,
): Promise<void> {
  const { source } = corpus;
  // Nobody works with git in a package or on a website.
  if (holdsPackages(source) || source.kind === 'website') return;
  for (const { root, omissions } of snapshots) {
    const findings = await checkGitPlaces({
      files: [...store.listFiles(root)],
      folder: source.kind === 'folder' ? source.path : null,
      omitted: omissions.map(({ path }) => path),
      targetOf: ({ hash }) => store.getLinkTarget(hash) ?? '',
      read: async (file) => {
        // This does not run in a thread of its own, so others get a turn.
        await setImmediate();
        signal?.throwIfAborted();
        return readText(store, corpus, file);
      },
    });
    store.putResults([{ key: placesKey(root), value: { findings } }]);
  }
}

/** What was found in a snapshot, or null when no version of this check looked at it. */
export function placesIn(store: ContentStore, root: string): FoundInPlace[] | null {
  const key = placesKey(root);
  const result = store.getResult(key) ?? store.getLatestResult(key);
  return PlacesSchema.safeParse(result).data?.findings ?? null;
}

/** A file as text, also when it holds bytes that are none, as git does not mind them. */
function readText(store: ContentStore, corpus: Corpus, file: SnapshotFile): string | null {
  try {
    const request = contentRequest(store, corpus, file);
    if ('path' in request && statSync(request.path).size > MAX_TEXT_BYTES) return null;
    const content = contentOf(request);
    if (!content || content.length > MAX_TEXT_BYTES) return null;
    return decode(content) ?? content.toString('latin1');
  } catch {
    // It changed or vanished since the snapshot. The next scan reads it again.
    return null;
  }
}
