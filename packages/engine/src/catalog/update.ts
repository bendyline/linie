import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type KnowledgeTrustAnchor,
  extractGezkVerified,
  readGezkManifest,
  verifyManifestSignature,
} from '@bendyline/gezel-knowledge';
import { LinieError } from '@bendyline/linie';
import { z } from 'zod';
import type { Downloader } from '../net/downloader.ts';
import { Catalog } from './catalog.ts';
import { SECURITY_REFERENCE, VERSION, compareVersions } from './copies.ts';

/**
 * The public keys that Bendyline signs catalogs with. There is none yet, and
 * without one Linie offers no updates. To start, or to change a key, see
 * docs/security-reference.md.
 */
export const CATALOG_KEYS: readonly KnowledgeTrustAnchor[] = [];

const REPOSITORY = 'bendyline/knowledge';
const WHY = 'Update the security reference';
const MAX_LIST_BYTES = 20_000_000;
const MAX_ARCHIVE_BYTES = 400_000_000;

const ReleasesSchema = z.array(
  z.object({
    tag_name: z.string(),
    draft: z.boolean(),
    prerelease: z.boolean(),
    assets: z.array(z.object({ name: z.string(), size: z.number().int().min(0) })),
  }),
);

export interface CatalogRelease {
  version: string;
  bytes: number;
}

const archiveName = (version: string) => `${SECURITY_REFERENCE.id}-${version}.gezk`;

/** The newest release of the security reference, or null when there is none newer than `current`. */
export async function findUpdate(
  downloader: Downloader,
  current: string | null,
): Promise<CatalogRelease | null> {
  const url = `https://api.github.com/repos/${REPOSITORY}/releases?per_page=100`;
  const answer = await downloader.getJson(url, { why: WHY, maxBytes: MAX_LIST_BYTES });
  const prefix = `${SECURITY_REFERENCE.id}-v`;
  const releases = ReleasesSchema.parse(answer).flatMap((release) => {
    const version = release.tag_name.slice(prefix.length);
    if (release.draft || release.prerelease) return [];
    if (!release.tag_name.startsWith(prefix) || !VERSION.test(version)) return [];
    const archive = release.assets.find(({ name }) => name === archiveName(version));
    return archive ? [{ version, bytes: archive.size }] : [];
  });
  const newest = releases.sort((a, b) => compareVersions(b.version, a.version))[0];
  if (!newest || (current !== null && compareVersions(newest.version, current) <= 0)) return null;
  return newest;
}

export interface InstallOptions {
  keys: readonly KnowledgeTrustAnchor[];
  signal?: AbortSignal | undefined;
  onProgress?(done: number, total: number): void;
}

/**
 * Downloads a release into a folder of its own in `downloads`. Whoever controls
 * the server, or the way to it, could send something else. So nothing in the
 * file is used before its signature is checked, and its name only appears once
 * everything in it is.
 */
export async function installUpdate(
  downloader: Downloader,
  { version, bytes }: CatalogRelease,
  downloads: string,
  { keys, signal, onProgress }: InstallOptions,
): Promise<void> {
  await mkdir(downloads, { recursive: true, mode: 0o700 });
  const archive = join(downloads, 'update.gezk');
  const unpacked = join(downloads, 'update');
  const clean = () =>
    Promise.all([archive, unpacked].map((path) => rm(path, { recursive: true, force: true })));
  await clean();
  try {
    const tag = `${SECURITY_REFERENCE.id}-v${version}`;
    await downloader.getFile(
      `https://github.com/${REPOSITORY}/releases/download/${tag}/${archiveName(version)}`,
      archive,
      {
        why: WHY,
        maxBytes: MAX_ARCHIVE_BYTES,
        signal,
        onProgress: (done) => onProgress?.(done, bytes),
      },
    );
    const manifest = await readGezkManifest(archive);
    const signature = verifyManifestSignature(manifest, keys);
    if (!signature.ok) {
      throw new LinieError(
        `This update is not from Bendyline, so Linie did not use it (${signature.reason}).`,
      );
    }
    const { id, publisher } = manifest;
    if (
      id !== SECURITY_REFERENCE.id ||
      publisher.id !== SECURITY_REFERENCE.publisher ||
      manifest.version !== version
    ) {
      throw new LinieError('This update is something else than it says, so Linie did not use it.');
    }
    // The signature covers the hash of every file, and this compares them.
    await extractGezkVerified(archive, unpacked);
    new Catalog(unpacked).close();
    signal?.throwIfAborted();
    const folder = join(downloads, version);
    await rm(folder, { recursive: true, force: true });
    await rename(unpacked, folder);
  } finally {
    await clean();
  }
}
