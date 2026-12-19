import { LinieError } from '@bendyline/linie';

/** A package that a lockfile says to install. */
export interface LockedPackage {
  name: string;
  version: string;
  /** Hash the lockfile expects, such as `sha512-…`, or null when it has none. */
  integrity: string | null;
  /** Why Linie cannot fetch it from the npm registry, or null when it can. */
  elsewhere: string | null;
}

export const LOCKFILE_NAMES = [
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
] as const;

/** Names the npm registry accepts. Anything else must never end up in an address. */
const PACKAGE_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-zA-Z0-9~_-][a-zA-Z0-9._~-]*$/;
const VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/;

/** Every distinct package in a lockfile from npm, pnpm or Yarn 1. */
export function parseLockfile(fileName: string, text: string): LockedPackage[] {
  const packages = fileName.endsWith('.json')
    ? parseNpm(text)
    : fileName.endsWith('.yaml')
      ? parsePnpm(text)
      : parseYarn(text);
  const distinct = new Map<string, LockedPackage>();
  for (const item of packages) {
    const id = packageId(item);
    if (!distinct.has(id)) distinct.set(id, checkNames(item));
  }
  return [...distinct.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function checkNames(item: LockedPackage): LockedPackage {
  if (item.elsewhere || (isPackageName(item.name) && VERSION.test(item.version))) return item;
  return { ...item, elsewhere: 'it has a name or version that npm does not allow' };
}

/**
 * Names one version of a package, and the folder that holds it. From other places than npm, a
 * version can be an address. Its slashes would make folders of their own.
 */
export function packageId({ name, version }: Pick<LockedPackage, 'name' | 'version'>): string {
  const flat = (text: string) => text.replaceAll('/', '%2f');
  return `${isPackageName(name) ? name : flat(name)}@${flat(version)}`;
}

export function isPackageName(name: string): boolean {
  return name.length <= 214 && PACKAGE_NAME.test(name);
}

function parseNpm(text: string): LockedPackage[] {
  let lock: { packages?: unknown; lockfileVersion?: unknown };
  try {
    lock = JSON.parse(text);
  } catch {
    throw new LinieError('The lockfile is not valid JSON');
  }
  if (typeof lock?.packages !== 'object' || lock.packages === null) {
    throw new LinieError(
      'This lockfile is from npm 6 or older. Run "npm install --package-lock-only" with a newer npm first.',
    );
  }
  const packages: LockedPackage[] = [];
  for (const [path, value] of Object.entries(lock.packages as Record<string, unknown>)) {
    const entry = value as Record<string, unknown>;
    const at = path.lastIndexOf('node_modules/');
    // Workspaces are the project's own code, and bundled packages come inside their parent.
    if (at === -1 || entry.link === true || entry.inBundle === true) continue;
    const folder = path.slice(at + 'node_modules/'.length);
    packages.push({
      // An alias is installed in a folder with another name.
      name: typeof entry.name === 'string' ? entry.name : folder,
      version: String(entry.version ?? ''),
      integrity: typeof entry.integrity === 'string' ? entry.integrity : null,
      elsewhere: whyElsewhere(entry.resolved),
    });
  }
  return packages;
}

/** pnpm writes lockfiles in one fixed layout, so this reads lines instead of all of YAML. */
function parsePnpm(text: string): LockedPackage[] {
  const packages: LockedPackage[] = [];
  let inPackages = false;
  let current: LockedPackage | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      inPackages = line === 'packages:';
      current = null;
      continue;
    }
    if (!inPackages) continue;

    const key = /^ {2}(?:'([^']+)'|([^\s'].*)):\s*$/.exec(line);
    if (key) {
      // Version 6 writes `/name@1.0.0(peer@2.0.0)`, later ones `name@1.0.0`.
      const id = (key[1] ?? key[2] ?? '').replace(/^\//, '').replace(/\(.*$/, '');
      // The version can be an address with an `@` of its own, so split at the first one.
      const at = id.indexOf('@', 1);
      current = {
        name: id.slice(0, at),
        version: id.slice(at + 1),
        integrity: null,
        elsewhere: null,
      };
      packages.push(current);
      continue;
    }
    const resolution = /^ {4}resolution: \{(.*)\}\s*$/.exec(line)?.[1];
    if (current && resolution) {
      current.integrity = /\bintegrity: ([^,}\s]+)/.exec(resolution)?.[1] ?? null;
      const tarball = /\btarball: ([^,}\s]+)/.exec(resolution)?.[1];
      if (/\b(?:type: git|repo:|directory:)/.test(resolution)) {
        current.elsewhere = 'it comes from a git repository or a folder';
      } else if (tarball) {
        current.elsewhere = whyElsewhere(tarball);
      }
    }
  }
  return packages;
}

function parseYarn(text: string): LockedPackage[] {
  if (/^__metadata:/m.test(text)) {
    throw new LinieError('Linie cannot read lockfiles from Yarn 2 or newer yet');
  }
  const packages: LockedPackage[] = [];
  for (const block of text.split(/\r?\n(?=\S)/)) {
    const key = /^"?([^",\s][^",]*)"?(?:,|:)/.exec(block)?.[1];
    const version = /^ {2}version "([^"]+)"/m.exec(block)?.[1];
    if (!key || !version) continue;
    const alias = /@npm:(.+)$/.exec(key)?.[1];
    const spec = alias ?? key;
    const at = spec.lastIndexOf('@');
    packages.push({
      name: at > 0 ? spec.slice(0, at) : spec,
      version,
      integrity: /^ {2}integrity (\S+)/m.exec(block)?.[1] ?? null,
      elsewhere: whyElsewhere(/^ {2}resolved "([^"]+)"/m.exec(block)?.[1]),
    });
  }
  return packages;
}

/** Linie fetches from npm's own registry only. Yarn's address is another name for it. */
function whyElsewhere(resolved: unknown): string | null {
  if (typeof resolved !== 'string') return null;
  if (/^https:\/\/registry\.(?:npmjs\.org|yarnpkg\.com)\//.test(resolved)) return null;
  if (/^(?:git|ssh)/.test(resolved)) return 'it comes from a git repository';
  if (/^file:/.test(resolved)) return 'it comes from a folder';
  return 'it comes from another server';
}
