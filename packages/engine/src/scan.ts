import {
  type Corpus,
  type Scan,
  type ScanProfile,
  type ScanProgress,
  isComparison,
} from '@bendyline/linie';
import {
  type ContentStore,
  type ResultKey,
  type SnapshotFile,
  WorkerPool,
  workerUrl,
} from '@bendyline/linie-store';
import { strategyFor } from './ai/strategy.ts';
import type { FileAnalysis, FirstLook } from './analyzers/analyze-content.ts';
import { fileKind } from './analyzers/file-kind.ts';
import type { AnalyzeRequest } from './analyzers/worker.ts';
import { snapshotRelease } from './archive/release.ts';
import { contentRequest } from './content.ts';
import type { Documents } from './documents.ts';
import { type ReviewQuestion, builtInKey } from './findings.ts';
import { rangeMessages, snapshotGitRange } from './git/compare.ts';
import { checkPlaces } from './git/places.ts';
import { snapshotGitWork } from './git/work.ts';
import { snapshotPullRequest } from './github/pull-request.ts';
import { type Downloader, inLanes } from './net/downloader.ts';
import { type Collected, collectPackages, comparePackages } from './npm/collect.ts';
import type { Pictures } from './pictures.ts';
import type { Programs } from './programs/programs.ts';
import { recheckCorpus } from './recheck.ts';
import { type ReviewOptions, reviewFiles } from './review.ts';
import { type ScannerSetup, runScanners } from './scanners/index.ts';
import { snapshotWebsite } from './site/website.ts';
import { Tally } from './tally.ts';
import type { WordingAnalysis } from './wording/analyze.ts';
import { leftOut, wordingKey } from './wording/collect.ts';
import { type CommitMessage, checkMessages } from './wording/messages.ts';
import { reviewPictures } from './wording/picture-review.ts';
import type { Identity } from './wording/private.ts';
import { reviewWording } from './wording/review.ts';
import { familyOf } from './wording/segments.ts';
import type { WordingRequest } from './wording/worker.ts';

export interface ScanOptions {
  /** Linie's data directory. */
  home: string;
  profile?: ScanProfile | undefined;
  /** Needed for every profile but `light`. */
  review?: ReviewOptions | undefined;
  /** Used only for corpora that have to be downloaded. */
  downloader: Downloader;
  /** Read repositories, and pull requests on GitHub. */
  programs: Programs;
  /** The scanners of others that the user added. */
  scanners: ScannerSetup;
  documents: Documents;
  /** Whose traces the wording check looks for. Without one, there is no such check. */
  wording?: Identity | undefined;
  /** Whether a model that reviews files reads them for that check too. */
  reviewWording?: boolean | undefined;
  /** Redraws pictures for a model to look at. Absent while the user does not want that. */
  pictures?: Pictures | undefined;
  /** What a model is asked about files now, also when none reads any in this scan. */
  question: ReviewQuestion | null;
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
    const compared = kind === 'release' || isComparison(corpus.source);
    // What it is compared with. Otherwise every finding would look new.
    const before = compared && snapshot.parentId ? store.getSnapshot(snapshot.parentId) : null;
    const roots = [
      snapshot.root,
      ...comparisons.map((comparison) => comparison.before.tree),
      ...(before ? [before.root] : []),
    ];
    const tally = new Tally(store, corpus.source, snapshot, options.question);
    const onProgress = (progress: ScanProgress) =>
      options.onProgress?.({ ...progress, files: tally.counts, packages: tally.packages });
    const { documents } = options;
    const job = { signal: options.signal, onProgress, tally };
    await runBuiltInChecks(store, corpus, roots, scan, { ...job, documents });
    await checkPlaces(store, corpus, before ? [before, snapshot] : [snapshot], options.signal);
    if (options.wording) {
      await runWordingCheck(store, corpus, roots, options.wording, job);
      const messages = await readMessages(corpus, options.programs);
      if (messages) checkMessages(store, corpus, snapshot, options.wording, messages);
    }
    const { home, scanners, signal } = options;
    const others = { home, ...scanners, documents, signal, onProgress };
    await runScanners(store, corpus, snapshot, roots, others);
    comparePackages(store, comparisons);
    if (options.review && scan.profile !== 'light') {
      const { review } = options;
      const deadline = Date.now() + (review.minutes ?? Number.POSITIVE_INFINITY) * 60_000;
      await reviewFiles(store, corpus, snapshot, scan, review, job);
      const { recheck } = review.strategy ?? strategyFor(review.model);
      if (recheck === 'on' && Date.now() < deadline) {
        await recheckCorpus(store, corpus, snapshot, { ...review, documents, signal, onProgress });
      }
      // Security comes first, and a short scan has time for nothing else.
      if (options.wording && scan.profile !== 'core') {
        const { wording, pictures } = options;
        const left = { ...review, deadline };
        if (options.reviewWording) {
          await reviewWording(store, corpus, snapshot, wording, left, job);
        }
        if (pictures) {
          await reviewPictures(store, corpus, snapshot, wording, left, { ...job, pictures });
        }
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
  const open = (folder: string) => options.programs.openGit(folder);
  if (corpus.source.kind === 'git-range') {
    return { snapshot: await snapshotGitRange(store, corpus, open), comparisons: [] };
  }
  if (corpus.source.kind === 'git-work') {
    return { snapshot: await snapshotGitWork(store, corpus, open), comparisons: [] };
  }
  if (corpus.source.kind === 'pull-request') {
    const github = options.programs.github();
    const snapshot = await snapshotPullRequest(store, corpus, github, options.signal);
    return { snapshot, comparisons: [] };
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

/** The messages of the commits that a comparison is about, or null for a corpus without any. */
async function readMessages(corpus: Corpus, programs: Programs): Promise<CommitMessage[] | null> {
  const { source } = corpus;
  if (source.kind === 'git-range') {
    return rangeMessages(corpus, (folder) => programs.openGit(folder));
  }
  if (source.kind !== 'pull-request') return null;
  const { host, owner, repo, number } = source;
  return programs.github().commitMessages({ host, owner, repo }, number);
}

type JobOptions = Pick<ScanOptions, 'signal' | 'onProgress'>;

function runBuiltInChecks(
  store: ContentStore,
  corpus: Corpus,
  roots: readonly string[],
  scan: Scan,
  { tally, documents, ...options }: JobOptions & { tally: Tally; documents: Documents },
): Promise<void> {
  return runChecks<AnalyzeRequest, FirstLook, FileAnalysis>(store, roots, options, {
    stage: 'checking',
    worker: workerUrl(import.meta.url, './analyzers/worker'),
    keyOf: builtInKey,
    requestOf: (file) => ({ ...contentRequest(store, corpus, file), kind: fileKind(file.path) }),
    resultOf: (look, file) =>
      look.status === 'document'
        ? documents.check(contentRequest(store, corpus, file), options.signal)
        : look,
    onChecked: (key, value) => tally.checked(key, value),
    onSaved: (done, total) => store.updateScan(scan.id, { done, total }),
  });
}

/** Look for text that others should not read, in what the user wrote. */
function runWordingCheck(
  store: ContentStore,
  corpus: Corpus,
  roots: readonly string[],
  identity: Identity,
  options: JobOptions,
): Promise<void> {
  return runChecks<WordingRequest, WordingAnalysis, WordingAnalysis>(store, roots, options, {
    stage: 'wording',
    worker: workerUrl(import.meta.url, './wording/worker'),
    keyOf: (file) => (leftOut(corpus.source, file.path) ? null : wordingKey(file, identity)),
    requestOf: (file) => ({
      ...contentRequest(store, corpus, file),
      family: familyOf(file.path),
      identity,
    }),
    resultOf: (analysis) => analysis,
  });
}

/** Checks that look at one file at a time, in threads of their own. */
interface Checks<Request, Reply, Value> {
  stage: ScanProgress['stage'];
  worker: URL;
  /** Where the result for a file belongs, or null for a file that these checks leave out. */
  keyOf: (file: SnapshotFile) => ResultKey | null;
  requestOf: (file: SnapshotFile) => Request;
  /** What to keep, once the thread answered. It can take a second step to know. */
  resultOf: (reply: Reply, file: SnapshotFile) => Value | Promise<Value>;
  onChecked?: (key: ResultKey, value: Value) => void;
  onSaved?: (done: number, total: number) => void;
}

/** What every such check says about a file that it could not look at. */
type Failed = { status: 'failed'; reason: string };

async function runChecks<Request, Reply, Value extends { status: string }>(
  store: ContentStore,
  roots: readonly string[],
  options: JobOptions,
  checks: Checks<Request, Reply, Value | Failed>,
): Promise<void> {
  const { stage, keyOf, requestOf, resultOf, onChecked, onSaved } = checks;
  const { jobs, known } = planChecks(store, roots, keyOf);
  const total = jobs.length;
  let done = 0;
  let unsaved: { key: ResultKey; value: Value | Failed }[] = [];
  const report = () =>
    options.onProgress?.({ stage, done: known + done + unsaved.length, total: known + total });
  onSaved?.(done, total);
  if (known + total > 0 || stage === 'checking') report();
  if (total === 0) return;

  const save = () => {
    store.putResults(unsaved);
    done += unsaved.length;
    unsaved = [];
    onSaved?.(done, total);
  };

  const pool = new WorkerPool<Request, Reply>(checks.worker, { timeoutMs: FILE_TIMEOUT_MS });
  const check = async (file: SnapshotFile) => resultOf(await pool.run(requestOf(file)), file);
  try {
    // A limited number at a time, because downloaded content has to fit in memory.
    await inLanes(jobs, JOBS_AT_ONCE, async ({ key, file }) => {
      const value = await check(file).catch((error: Error): Failed => {
        options.signal?.throwIfAborted();
        return { status: 'failed', reason: error.message };
      });
      options.signal?.throwIfAborted();
      unsaved.push({ key, value });
      onChecked?.(key, value);
      report();
      if (unsaved.length >= RESULT_BATCH) save();
    });
  } finally {
    await pool.close();
    if (unsaved.length > 0) save();
  }
}

/** One job for each distinct content that has no usable result, and how many do have one. */
function planChecks(
  store: ContentStore,
  roots: readonly string[],
  keyOf: (file: SnapshotFile) => ResultKey | null,
) {
  const jobs = new Map<string, { key: ResultKey; file: SnapshotFile }>();
  const known = new Set<string>();
  for (const root of roots) {
    for (const file of store.listFiles(root)) {
      if (file.kind !== 'file') continue;
      const key = keyOf(file);
      if (!key) continue;
      const id = `${key.settings}:${file.hash}`;
      if (jobs.has(id) || known.has(id)) continue;
      const existing = store.getResult(key) as { status: string } | undefined;
      if (!existing || existing.status === 'failed') jobs.set(id, { key, file });
      else known.add(id);
    }
  }
  return { jobs: [...jobs.values()], known: known.size };
}
