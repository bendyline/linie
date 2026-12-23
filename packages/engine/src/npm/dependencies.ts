import { type Corpus, LinieError, type Snapshot, type UnreadList } from '@bendyline/linie';
import type { ContentStore, SnapshotFile } from '@bendyline/linie-store';
import { decode } from '../analyzers/analyze-content.ts';
import { placeOf } from '../analyzers/file-kind.ts';
import { contentOf, contentRequest } from '../content.ts';
import { LOCKFILE_NAMES, type LockedPackage, packageId, parseLockfile } from './lockfile.ts';
import { sameIntegrity } from './registry.ts';

/** What the lockfiles of a project say to install. */
export interface PackageLists {
  packages: LockedPackage[];
  unread: UnreadList[];
}

/** The largest lockfiles of real projects have a few megabytes. */
const MAX_LOCKFILE_BYTES = 64 * 1024 * 1024;

/** Lists of dependencies that Linie knows by name and cannot check yet. */
const OTHER_LISTS: readonly [RegExp, string][] = [
  [/^(?:uv|poetry|pdm|pylock)\.(?:lock|toml)$|^Pipfile\.lock$|^requirements.*\.txt$/, 'Python'],
  [/^Cargo\.lock$/, 'Rust'],
  [/^go\.sum$/, 'Go'],
  [/^Gemfile\.lock$/, 'Ruby'],
  [/^composer\.lock$/, 'PHP'],
  [/^packages\.lock\.json$/, '.NET'],
  [/^gradle\.lockfile$/, 'Java'],
  [/^Package\.resolved$/, 'Swift'],
  [/^pubspec\.lock$/, 'Dart'],
  [/^mix\.lock$/, 'Elixir'],
];
const OTHER_JAVASCRIPT = /^(?:bun\.lockb?|deno\.lock)$/;

/**
 * Every package that the lockfiles in a folder install, each once. It reads what the snapshot
 * recorded and needs no network. Lockfiles in tests and examples do not count: nothing installs them.
 */
export function readPackageLists(
  store: ContentStore,
  folder: Corpus,
  snapshot: Snapshot,
): PackageLists {
  const unread: UnreadList[] = [];
  const packages = new Map<string, LockedPackage>();
  const manifests: SnapshotFile[] = [];
  let hasLockfile = false;

  for (const file of store.listFiles(snapshot.root)) {
    const name = file.path.slice(file.path.lastIndexOf('/') + 1);
    if (file.kind !== 'file' || placeOf(file.path) !== 'source') continue;
    if (name === 'package.json') manifests.push(file);

    if (!LOCKFILE_NAMES.includes(name as (typeof LOCKFILE_NAMES)[number])) {
      const language = OTHER_LISTS.find(([pattern]) => pattern.test(name))?.[1];
      if (language) {
        unread.push({ path: file.path, why: `Linie cannot check ${language} packages yet` });
      } else if (OTHER_JAVASCRIPT.test(name)) {
        hasLockfile = true;
        unread.push({ path: file.path, why: 'Linie cannot read this kind of lockfile yet' });
      }
      continue;
    }

    hasLockfile = true;
    try {
      const others = addPackages(packages, parseLockfile(name, readText(store, folder, file)));
      if (others > 0) unread.push({ path: file.path, why: otherHashes(others) });
    } catch (error) {
      if (!(error instanceof LinieError)) throw error;
      unread.push({ path: file.path, why: error.message.replace(/\.$/, '') });
    }
  }

  // Workspaces have a manifest in every folder, and one lockfile for all.
  const first = manifests.sort((a, b) => a.path.length - b.path.length)[0];
  if (!hasLockfile && first && namesPackages(store, folder, first)) {
    unread.push({
      path: first.path,
      why: 'There is no lockfile, so Linie cannot know the exact versions',
    });
  }
  const byName = (a: LockedPackage, b: LockedPackage) => (a.name < b.name ? -1 : 1);
  return { packages: [...packages.values()].sort(byName), unread };
}

/** Add what is new, and count the packages that another lockfile expects other content of. */
function addPackages(all: Map<string, LockedPackage>, more: readonly LockedPackage[]): number {
  let others = 0;
  for (const item of more) {
    const id = packageId(item);
    const known = all.get(id);
    if (!known || (known.integrity === null && known.elsewhere === null)) all.set(id, item);
    else if (item.integrity && known.integrity && !sameIntegrity(item.integrity, known.integrity)) {
      others += 1;
    }
  }
  return others;
}

function otherHashes(amount: number): string {
  return `It gives another hash than an earlier lockfile for ${amount} of its packages, and Linie checks only the first. To check this one on its own, add it as a lockfile`;
}

function readText(store: ContentStore, folder: Corpus, file: SnapshotFile): string {
  if ((store.fileFacts(file.hash)?.bytes ?? 0) > MAX_LOCKFILE_BYTES) {
    throw new LinieError('It is too large for a lockfile');
  }
  const content = contentOf(contentRequest(store, folder, file));
  const text = content && decode(content);
  if (!text) throw new LinieError('It changed or is gone since Linie last checked the project');
  return text;
}

function namesPackages(store: ContentStore, folder: Corpus, file: SnapshotFile): boolean {
  try {
    const manifest: unknown = JSON.parse(readText(store, folder, file));
    if (typeof manifest !== 'object' || manifest === null) return false;
    return ['dependencies', 'devDependencies', 'optionalDependencies'].some(
      (field) => Object.keys(Reflect.get(manifest, field) ?? {}).length > 0,
    );
  } catch {
    return false;
  }
}
