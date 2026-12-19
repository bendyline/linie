import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { Catalog } from './catalog.ts';

/** What identifies the security reference, wherever a copy of it comes from. */
export const SECURITY_REFERENCE = { id: 'bendyline-security-reference', publisher: 'bendyline' };

/** Three numbers, so that versions can be compared, and nothing that could be a path. */
export const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;

const ManifestSchema = z.object({
  id: z.literal(SECURITY_REFERENCE.id),
  version: z.string().regex(VERSION),
  publisher: z.object({ id: z.literal(SECURITY_REFERENCE.publisher) }),
  counts: z.object({ documents: z.number().int().min(0) }),
});

export interface CatalogCopy {
  catalog: Catalog;
  version: string;
  documents: number;
  /** It was downloaded, and did not come with the app. */
  isUpdate: boolean;
}

/**
 * Opens the newest copy of the security reference that works: the one that came
 * with the app, or one that was downloaded since. Downloads that are older are
 * of no use any more, so they go. Null when there is no copy at all.
 */
export function newestCopy(packed: string, downloads: string): CatalogCopy | null {
  const names = existsSync(downloads) ? readdirSync(downloads) : [];
  const folders = [
    // First, so that it wins over a download of the same version.
    { folder: packed, isUpdate: false },
    ...names
      .filter((name) => VERSION.test(name))
      .map((name) => ({ folder: join(downloads, name), isUpdate: true })),
  ];
  const copies = folders
    .flatMap((place) => {
      const manifest = readManifest(place.folder);
      return manifest ? [{ ...place, ...manifest }] : [];
    })
    .sort((a, b) => compareVersions(b.version, a.version));

  for (const [index, { folder, isUpdate, version, documents }] of copies.entries()) {
    try {
      const catalog = new Catalog(folder);
      for (const old of copies.slice(index + 1)) if (old.isUpdate) remove(old.folder);
      return { catalog, version, documents, isUpdate };
    } catch (error) {
      // Damaged. The next one is older, and better than nothing.
      console.error(error);
    }
  }
  return null;
}

function readManifest(folder: string): { version: string; documents: number } | null {
  try {
    const text = readFileSync(join(folder, 'manifest.json'), 'utf8');
    const { version, counts } = ManifestSchema.parse(JSON.parse(text));
    return { version, documents: counts.documents };
  } catch {
    return null;
  }
}

/** Only frees space, so a file that is still in use can wait until the next start. */
function remove(folder: string): void {
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch (error) {
    console.error(error);
  }
}

/** Below zero when `a` is older. */
export function compareVersions(a: string, b: string): number {
  const [left, right] = [a.split('.').map(Number), b.split('.').map(Number)];
  return (
    left.map((part, index) => part - (right[index] ?? 0)).find((difference) => difference) ?? 0
  );
}
