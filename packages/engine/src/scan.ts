import type { Corpus, Scan, ScanProfile, ScanProgress } from '@bendyline/linie';
import {
  type ContentStore,
  type ResultKey,
  type SnapshotFile,
  WorkerPool,
  workerUrl,
} from '@bendyline/linie-store';
import { strategyFor } from './ai/strategy.ts';
import type { FileAnalysis } from './analyzers/analyze-content.ts';
import { fileKind } from './analyzers/file-kind.ts';
import type { AnalyzeRequest } from './analyzers/worker.ts';
import { snapshotRelease } from './archive/release.ts';
import { contentRequest } from './content.ts';
import { builtInKey } from './findings.ts';
import { snapshotGitRange } from './git/compare.ts';
import { type Downloader, inLanes } from './net/downloader.ts';
import { type Collected, collectPackages, comparePackages } from './npm/collect.ts';
import { recheckCorpus } from './recheck.ts';
import { type ReviewOptions, reviewFiles } from './review.ts';
import { snapshotWebsite } from './site/website.ts';
import { Tally } from './tally.ts';

export interface ScanOptions {
  /** Linie's data directory. */
  home: string;
  profile?: ScanProfile | undefined;
  /** Needed for every profile but `light`. */
  review?: ReviewOptions | undefined;
  /** Used only for corpora that have to be downloaded. */
  downloader: Downloader;
  signal?: AbortSignal | undefined;
  onProgress?: ((progress: ScanProgress) => void) | undefined;
}

/** Results saved together. A scan that dies repeats at most this many files. */
const RESULT_BATCH = 500;
const HEARTBEAT_MS = 5_000;
/** No honest file needs this long. One built to stall the checks does. */
const FILE_TIMEOUT_MS = 30_000;
/** Enough to keep every worker thread busy. */
const JOBS_AT_ONCE = 64;

/**
 * Bring a corpus up to date: record its current state, then check every file
 * that has no result yet. Stopping and starting again repeats nothing.
 */
export async function runScan(
  store: ContentStore,
  corpus: Corpus,
  options: ScanOptions,
): Promise<Scan> {
  const scan = store.startScan(corpus.id, options.profile ?? 'light');
  const heartbeat = setInterval(() => store.updateScan(scan.id, {}), HEARTBEAT_MS);
  try {
    const { snapshot, comparisons } = await takeSnapshot(store, corpus, options);
    store.updateScan(scan.id, { snapshotId: snapshot.id });
    const { kind } = corpus.source;
    const before = (kind === 'git-range' || kind === 'release') && snapshot.parentId;
    const roots = [
      snapshot.root,
      ...comparisons.map((comparison) => comparison.before.tree),
      // What it is compared with. Otherwise every finding would look new.
      ...(before ? [store.getSnapshot(before)?.root ?? snapshot.root] : []),
    ];
    const tally = new Tally(store, corpus.source, snapshot);
    const onProgress = (progress: ScanProgress) =>
      options.onProgress?.({ ...progress, files: tally.counts, packages: tally.packages });
    const job = { signal: options.signal, onProgress, tally };
    await runBuiltInChecks(store, corpus, roots, scan, job);
    comparePackages(store, comparisons);
    if (options.review && scan.profile !== 'light') {
      const { review } = options;
      const started = Date.now();
      await reviewFiles(store, corpus, snapshot, scan, review, job);
      const isOutOfTime =
        Date.now() - started >= (review.minutes ?? Number.POSITIVE_INFINITY) * 60_000;
      const { recheck } = review.strategy ?? strategyFor(review.model);
      if (recheck === 'on' && !isOutOfTime) {
        const { signal } = options;
        await recheckCorpus(store, corpus, snapshot, { ...review, signal, onProgress });
      }
    }
    store.updateScan(scan.id, { state: 'done' });
  } catch (error) {
    store.updateScan(scan.id, { state: 'stopped' });
    throw error;
  } finally {
    clearInterval(heartbeat);
  }
  return store.latestScan(corpus.id) as Scan;
}

/** Record what the corpus looks like now, downloading it first when it is not on this computer. */
async function takeSnapshot(
  store: ContentStore,
  corpus: Corpus,
  options: ScanOptions,
): Promise<Collected> {
  if (corpus.source.kind === 'git-range') {
    return { snapshot: snapshotGitRange(store, corpus), comparisons: [] };
  }
  if (corpus.source.kind === 'release') {
    return { snapshot: snapshotRelease(store, corpus), comparisons: [] };
  }
  if (corpus.source.kind === 'website') {
    return { snapshot: await snapshotWebsite(store, corpus, options), comparisons: [] };
  }
  if (corpus.source.kind !== 'folder') return collectPackages(store, corpus, options);
  const { snapshot } = await store.snapshotFolder(corpus, {
    signal: options.signal,
    onProgress: (done) => options.onProgress?.({ stage: 'reading', done, total: null }),
  });
  return { snapshot, comparisons: [] };
}

async function runBuiltInChecks(
  store: ContentStore,
  corpus: Corpus,
  roots: readonly string[],
  scan: Scan,
  options: Pick<ScanOptions, 'signal' | 'onProgress'> & { tally: Tally },
): Promise<void> {
  const { jobs, known } = planBuiltInChecks(store, roots);
  const total = jobs.length;
  let done = 0;
  let unsaved: { key: ResultKey; value: FileAnalysis }[] = [];
  const report = () =>
    options.onProgress?.({
      stage: 'checking',
      done: known + done + unsaved.length,
      total: known + total,
    });
  store.updateScan(scan.id, { done, total });
  report();
  if (total === 0) return;

  const save = () => {
    store.putResults(unsaved);
    done += unsaved.length;
    unsaved = [];
    store.updateScan(scan.id, { done, total });
  };

  const pool = new WorkerPool<AnalyzeRequest, FileAnalysis>(
    workerUrl(import.meta.url, './analyzers/worker'),
    { timeoutMs: FILE_TIMEOUT_MS },
  );
  try {
    // A limited number at a time, because downloaded content has to fit in memory.
    await inLanes(jobs, JOBS_AT_ONCE, async ({ key, file }) => {
      const request = { ...contentRequest(store, corpus, file), kind: fileKind(file.path) };
      const value = await pool.run(request).catch((error: Error): FileAnalysis => {
        options.signal?.throwIfAborted();
        return { status: 'failed', reason: error.message };
      });
      options.signal?.throwIfAborted();
      unsaved.push({ key, value });
      options.tally.checked(key, value);
      report();
      if (unsaved.length >= RESULT_BATCH) save();
    });
  } finally {
    await pool.close();
    if (unsaved.length > 0) save();
  }
}

/** One job for each distinct content that has no usable result, and how many do have one. */
function planBuiltInChecks(store: ContentStore, roots: readonly string[]) {
  const jobs = new Map<string, { key: ResultKey; file: SnapshotFile }>();
  const known = new Set<string>();
  for (const root of roots) {
    for (const file of store.listFiles(root)) {
      if (file.kind !== 'file') continue;
      const key = builtInKey(file);
      const id = `${key.settings}:${file.hash}`;
      if (jobs.has(id) || known.has(id)) continue;
      const existing = store.getResult(key) as FileAnalysis | undefined;
      if (!existing || existing.status === 'failed') jobs.set(id, { key, file });
      else known.add(id);
    }
  }
  return { jobs: [...jobs.values()], known: known.size };
}
