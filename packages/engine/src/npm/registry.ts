import { createHash } from 'node:crypto';
import { LinieError } from '@bendyline/linie';
import { z } from 'zod';
import { type Downloader, HttpError } from '../net/downloader.ts';

const REGISTRY = 'https://registry.npmjs.org';
const MAX_METADATA_BYTES = 100_000_000;
const MAX_TARBALL_BYTES = 200_000_000;

/** The parts of npm's metadata that Linie uses. Everything in it is written by strangers. */
const VersionSchema = z.object({
  scripts: z.record(z.string(), z.unknown()).catch({}),
  deprecated: z.unknown().optional(),
  _npmUser: z.object({ name: z.string() }).optional().catch(undefined),
  dist: z.object({
    integrity: z.string().optional(),
    shasum: z.string().optional(),
    attestations: z.unknown().optional(),
  }),
});
const PackumentSchema = z.object({
  'dist-tags': z.record(z.string(), z.string()).catch({}),
  time: z.record(z.string(), z.string()),
  versions: z.record(z.string(), VersionSchema),
});

export interface PublishedVersion {
  version: string;
  publishedAt: number;
  /** The npm account that published it, when npm says. */
  publisher: string | null;
  hasProvenance: boolean;
  /** Text of the scripts that run on install, by name. */
  installScripts: Record<string, string>;
  integrity: string | null;
  deprecated: string | null;
}

export interface PublishedPackage {
  name: string;
  /** The version npm installs when none is named. */
  latest: string | null;
  createdAt: number;
  /** Oldest first. */
  versions: PublishedVersion[];
}

/** What npm knows about a package, or null when there is no such package. */
export async function fetchPackage(
  downloader: Downloader,
  name: string,
  signal?: AbortSignal,
): Promise<PublishedPackage | null> {
  let json: unknown;
  try {
    json = await downloader.getJson(`${REGISTRY}/${encodeName(name)}`, {
      why: `Look up ${name}`,
      maxBytes: MAX_METADATA_BYTES,
      signal,
    });
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
  const parsed = PackumentSchema.safeParse(json);
  if (!parsed.success) throw new LinieError(`Linie did not understand npm's answer about ${name}`);
  const { 'dist-tags': tags, time, versions } = parsed.data;
  return {
    name,
    latest: tags.latest ?? null,
    createdAt: Date.parse(time.created ?? ''),
    versions: Object.entries(versions)
      .map(([version, data]) => ({
        version,
        publishedAt: Date.parse(time[version] ?? ''),
        publisher: data._npmUser?.name ?? null,
        hasProvenance: data.dist.attestations !== undefined,
        installScripts: installScripts(data.scripts),
        integrity: data.dist.integrity ?? null,
        deprecated: typeof data.deprecated === 'string' ? data.deprecated : null,
      }))
      .sort((a, b) => a.publishedAt - b.publishedAt),
  };
}

function installScripts(scripts: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(
    ['preinstall', 'install', 'postinstall'].flatMap((name) =>
      typeof scripts[name] === 'string' ? [[name, scripts[name]]] : [],
    ),
  );
}

/** Download a package and check it against the hash it must have. */
export async function fetchTarball(
  downloader: Downloader,
  name: string,
  version: string,
  integrity: string,
  signal?: AbortSignal,
): Promise<Buffer> {
  const file = `${name.slice(name.indexOf('/') + 1)}-${version}.tgz`;
  const tarball = await downloader.get(`${REGISTRY}/${name}/-/${file}`, {
    why: `Download ${name} ${version} to check it`,
    maxBytes: MAX_TARBALL_BYTES,
    signal,
  });
  if (!matchesIntegrity(tarball, integrity)) {
    throw new LinieError(`${name} ${version} does not match its hash`);
  }
  return tarball;
}

/** npm allows several hashes. Like npm, use only the strongest kind present. */
export function matchesIntegrity(content: Buffer, integrity: string): boolean {
  const hashes = integrity
    .split(/\s+/)
    .map((part) => /^(sha512|sha384|sha256|sha1)-([A-Za-z0-9+/=]+)/.exec(part))
    .filter((match) => match !== null);
  for (const algorithm of ['sha512', 'sha384', 'sha256', 'sha1']) {
    const expected = hashes.filter((match) => match[1] === algorithm).map((match) => match[2]);
    if (expected.length === 0) continue;
    return expected.includes(createHash(algorithm).update(content).digest('base64'));
  }
  return false;
}

/** Whether two sets of hashes can describe the same file. Null when they share no kind. */
export function sameIntegrity(a: string, b: string): boolean | null {
  const parse = (text: string) =>
    new Map(text.split(/\s+/).map((part) => part.split('-', 2) as [string, string]));
  const other = parse(b);
  let result: boolean | null = null;
  for (const [algorithm, digest] of parse(a)) {
    const match = other.get(algorithm);
    if (match !== undefined) result = (result ?? true) && match === digest;
  }
  return result;
}

function encodeName(name: string): string {
  return name.replace('/', '%2f');
}
