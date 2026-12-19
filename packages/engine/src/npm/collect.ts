import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import {
  type Capability,
  type Corpus,
  type FileFinding,
  LinieError,
  type Omission,
  type ScanProgress,
  type Snapshot,
  belongsTo,
} from '@bendyline/linie';
import type { Artifact, ContentStore } from '@bendyline/linie-store';
import type { FileAnalysis } from '../analyzers/analyze-content.ts';
import { placeOf } from '../analyzers/file-kind.ts';
import type { Oddity } from '../archive/entry.ts';
import { unpackNpmTarball } from '../archive/unpack-tarball.ts';
import { builtInKey } from '../findings.ts';
import { type Downloader, inLanes } from '../net/downloader.ts';
import { type Advisory, fetchAdvisories } from './advisories.ts';
import { type PackageLists, readPackageLists } from './dependencies.ts';
import { type LockedPackage, packageId, parseLockfile } from './lockfile.ts';
import { type PackageRecord, packageKey, readRecord } from './record.ts';
import { type PublishedPackage, fetchPackage, fetchTarball } from './registry.ts';
import {
  advisorySignals,
  newAbilities,
  oddityFindings,
  previousVersion,
  registrySignals,
} from './signals.ts';

/** Requests open at once. Enough to be quick, few enough to be polite. */
const LANES = 10;
/** npm's facts about a published version rarely change, so do not ask each time. */
const REGISTRY_FACTS_AGE_MS = 12 * 3_600_000;
/** Compare a version with the one before it only while it is this new. Older ones are well read. */
const COMPARE_DAYS = 45;

/** Two versions to compare once their files have been checked. */
interface Comparison {
  id: string;
  tree: string;
  before: { version: string; tree: string };
}

export interface Collected {
  snapshot: Snapshot;
  comparisons: Comparison[];
}

export interface CollectOptions {
  downloader: Downloader;
  signal?: AbortSignal | undefined;
  onProgress?: ((progress: ScanProgress) => void) | undefined;
}

/** Download every package of a corpus that Linie does not have yet, and record them all. */
export async function collectPackages(
  store: ContentStore,
  corpus: Corpus,
  options: CollectOptions,
): Promise<Collected> {
  const { downloader, signal } = options;
  const { packages, unread } = lockedPackages(store, corpus);
  const fetchable = packages.filter((item) => item.elsewhere === null);
  // First, because this is the most important answer, and it shows at once if we are offline.
  const advisories = await fetchAdvisories(downloader, fetchable, signal);

  const trees = new Map<string, string>();
  const omissions: Omission[] = unread.map(({ path, why }) => ({
    path,
    reason: 'not-opened',
    detail: why,
  }));
  const comparisons: Comparison[] = [];
  let done = 0;
  const report = () => options.onProgress?.({ stage: 'downloading', done, total: packages.length });
  report();

  await inLanes(packages, LANES, async (item) => {
    signal?.throwIfAborted();
    const id = packageId(item);
    try {
      if (item.elsewhere) throw new LinieError(item.elsewhere);
      const collected = await collectOne(store, downloader, item, advisories.get(id) ?? [], signal);
      trees.set(id, collected.tree);
      if (collected.comparison) comparisons.push(collected.comparison);
      if (collected.problem) throw collected.problem;
    } catch (error) {
      signal?.throwIfAborted();
      // Keep a place for it, so that it is listed as unknown and not forgotten.
      if (!trees.has(id)) trees.set(id, store.putArtifact('empty', [], null).tree);
      omissions.push({ path: id, reason: 'not-downloaded', detail: (error as Error).message });
    }
    done += 1;
    report();
  });

  omissions.sort((a, b) => (a.path < b.path ? -1 : 1));
  const { snapshot } = store.recordTrees(corpus.id, trees, omissions);
  return { snapshot, comparisons };
}

function lockedPackages(store: ContentStore, corpus: Corpus): PackageLists {
  const { source } = corpus;
  if (source.kind === 'npm-package') {
    const { name, version } = source;
    return { packages: [{ name, version, integrity: null, elsewhere: null }], unread: [] };
  }
  if (source.kind === 'dependencies') {
    const project = store.listCorpora().find((other) => belongsTo(corpus, other));
    const snapshot = project && store.latestSnapshot(project.id);
    if (!snapshot) throw new LinieError('Check the project first, so that Linie knows its files');
    return readPackageLists(store, project, snapshot);
  }
  if (source.kind !== 'npm-project') throw new Error('Not an npm corpus');
  let text: string;
  try {
    text = readFileSync(source.path, 'utf8');
  } catch (error) {
    throw new LinieError(`Cannot open ${source.path} (${(error as NodeJS.ErrnoException).code})`);
  }
  return { packages: parseLockfile(basename(source.path), text), unread: [] };
}

async function collectOne(
  store: ContentStore,
  downloader: Downloader,
  item: LockedPackage,
  advisories: readonly Advisory[],
  signal: AbortSignal | undefined,
): Promise<{ tree: string; comparison: Comparison | null; problem: Error | null }> {
  const id = packageId(item);
  const now = Date.now();
  const known = item.integrity ? store.getArtifact(artifactId(id, item.integrity)) : null;
  const earlier = known && readRecord(store, id, known.tree);
  const fresh = earlier && now - earlier.registryCheckedAt < REGISTRY_FACTS_AGE_MS;

  let info: PublishedPackage | null = null;
  let registry = earlier?.registry ?? [];
  if (!fresh) {
    info = await fetchPackage(downloader, item.name, signal);
    registry = registrySignals(info, item.version, item.integrity, now);
  }

  const integrity =
    item.integrity ??
    info?.versions.find((candidate) => candidate.version === item.version)?.integrity;
  let artifact = known;
  let problem: Error | null = null;
  if (!artifact) {
    try {
      if (!integrity) throw new LinieError('npm gives no hash for it');
      artifact = await getArtifact(store, downloader, item.name, item.version, integrity, signal);
    } catch (error) {
      signal?.throwIfAborted();
      // What npm and OSV say still counts, even without the files.
      artifact = store.putArtifact('empty', [], null);
      problem = error as Error;
    }
  }

  const record: PackageRecord = {
    registryCheckedAt: fresh ? earlier.registryCheckedAt : now,
    registry,
    advisories: advisorySignals(advisories),
    packing: oddityFindings((artifact.notes as Oddity[] | null) ?? []),
    comparison: earlier?.comparison ?? [],
  };
  store.putResults([{ key: packageKey(id, artifact.tree), value: record }]);

  const before =
    info && !problem ? await versionBefore(store, downloader, info, item, now, signal) : null;
  return {
    tree: artifact.tree,
    comparison: before && { id, tree: artifact.tree, before },
    problem,
  };
}

/** The version before a recent one, downloaded so that the two can be compared. */
async function versionBefore(
  store: ContentStore,
  downloader: Downloader,
  info: PublishedPackage,
  { name, version }: LockedPackage,
  now: number,
  signal: AbortSignal | undefined,
): Promise<Comparison['before'] | null> {
  const current = info.versions.find((item) => item.version === version);
  const previous = previousVersion(info, version);
  if (!current || !previous?.integrity) return null;
  if (now - current.publishedAt > COMPARE_DAYS * 86_400_000) return null;
  try {
    const { integrity } = previous;
    const artifact = await getArtifact(
      store,
      downloader,
      name,
      previous.version,
      integrity,
      signal,
    );
    return { version: previous.version, tree: artifact.tree };
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}

async function getArtifact(
  store: ContentStore,
  downloader: Downloader,
  name: string,
  version: string,
  integrity: string,
  signal: AbortSignal | undefined,
): Promise<Artifact> {
  const id = artifactId(`${name}@${version}`, integrity);
  const known = store.getArtifact(id);
  if (known) return known;
  const tarball = await fetchTarball(downloader, name, version, integrity, signal);
  const { files, oddities } = await unpackNpmTarball(tarball);
  return store.putArtifact(id, files, oddities);
}

/** Names the exact content of a package, so that every project with that hash shares it. */
export function artifactId(id: string, integrity: string): string {
  return `npm:${id}:${integrity}`;
}

/** Once the files are checked: what can a new version do that the old one could not? */
export function comparePackages(store: ContentStore, comparisons: readonly Comparison[]): void {
  for (const { id, tree, before } of comparisons) {
    const record = readRecord(store, id, tree);
    if (!record) continue;
    const comparison: FileFinding[] = newAbilities(
      { version: before.version, capabilities: abilities(store, before.tree) },
      abilities(store, tree),
    );
    store.putResults([{ key: packageKey(id, tree), value: { ...record, comparison } }]);
  }
}

/** Everything the files of a package can do together. Its tests do not count. */
function abilities(store: ContentStore, tree: string): Set<Capability> {
  const found = new Set<Capability>();
  for (const file of store.listFiles(tree)) {
    if (file.kind !== 'file' || placeOf(file.path) === 'test') continue;
    const analysis = store.getResult(builtInKey(file)) as FileAnalysis | undefined;
    if (analysis?.status !== 'analyzed') continue;
    for (const capability of analysis.capabilities) found.add(capability);
  }
  return found;
}
