// A .gezk has to be unpacked to be read. Doing that here checks every file in it
// against its hash, and leaves nothing to unpack or write when Linie runs.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { extractGezkVerified, readGezkManifest } from '@bendyline/gezel-knowledge';

const desktop = resolve(import.meta.dirname, '..');
const target = join(desktop, 'dist/catalogs');

/**
 * The published security reference that installers carry, as `{ url, sha256 }`. There is none yet.
 * It is too large for this repository. See docs/security-reference.md.
 */
const PUBLISHED = null;

/** Gets the published reference, unless an earlier build did. Only the exact file is good. */
async function getPublished({ url, sha256 }) {
  const isExact = (data) => createHash('sha256').update(data).digest('hex') === sha256;
  const file = join(desktop, 'dist/downloads', `security-reference-${sha256}.gezk`);
  if (existsSync(file) && isExact(await readFile(file))) return file;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (!isExact(data)) throw new Error(`${url} is not the expected file`);
  await mkdir(join(desktop, 'dist/downloads'), { recursive: true });
  await writeFile(file, data);
  return file;
}

async function findReference() {
  if (process.env.LINIE_SECURITY_REFERENCE) return resolve(process.env.LINIE_SECURITY_REFERENCE);
  if (PUBLISHED) return getPublished(PUBLISHED);
  // What is on the computer that makes a release must not change the release.
  if (process.env.LINIE_RELEASE === '1') return null;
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

const reference = await findReference();
if (reference) {
  const { version } = await unpack(reference, join(target, 'security'));
  console.log(`Packed the security reference ${version} from ${reference}`);
} else {
  await rm(join(target, 'security'), { recursive: true, force: true });
  console.warn('This build has no security reference. See docs/security-reference.md.');
}
