// A .gezk has to be unpacked to be read. Doing that here checks every file in it
// against its hash, and leaves nothing to unpack or write when Linie runs.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { extractGezkVerified, readGezkManifest } from '@bendyline/gezel-knowledge';

const desktop = resolve(import.meta.dirname, '..');
const target = join(desktop, 'dist/catalogs');

/**
 * The security reference is too large for this repository, and not published
 * yet. Until it is, a build takes the newest one that was built in a sibling
 * checkout. See docs/security-reference.md.
 */
function findReference() {
  if (process.env.LINIE_SECURITY_REFERENCE) return resolve(process.env.LINIE_SECURITY_REFERENCE);
  const id = 'bendyline-security-reference';
  const releases = resolve(desktop, '../../../knowledge/.work/releases', id);
  if (!existsSync(releases)) return null;
  const versions = readdirSync(releases).sort((a, b) =>
    b.localeCompare(a, 'en', { numeric: true }),
  );
  // The release record is written last, so without it a build is not complete.
  const version = versions.find((name) => existsSync(join(releases, name, 'release.json')));
  return version ? join(releases, version, `${id}-${version}.gezk`) : null;
}

/** Leaves what is already there, because a running Linie keeps its catalogs open. */
async function unpack(archive, folder) {
  const manifest = await readGezkManifest(archive);
  const unpacked = join(folder, 'manifest.json');
  if (existsSync(unpacked) && isDeepStrictEqual(JSON.parse(readFileSync(unpacked)), manifest)) {
    return manifest;
  }
  await rm(folder, { recursive: true, force: true });
  return extractGezkVerified(archive, folder);
}

await unpack(join(desktop, 'help/help.gezk'), join(target, 'help'));

const reference = findReference();
if (reference) {
  const { version } = await unpack(reference, join(target, 'security'));
  console.log(`Packed the security reference ${version} from ${reference}`);
} else {
  await rm(join(target, 'security'), { recursive: true, force: true });
  console.warn('This build has no security reference. See docs/security-reference.md.');
}
