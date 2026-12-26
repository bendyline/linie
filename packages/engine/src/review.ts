import type { Corpus, Scan, ScanProgress, Snapshot } from '@bendyline/linie';
import type { ContentStore, ResultKey } from '@bendyline/linie-store';
import { type FileReview, fileReviewVersion, reviewFile } from './ai/file-review.ts';
import { type AiPort, ModelGoneError } from './ai/port.ts';
import { type Candidate, isForReview, reviewPriority } from './ai/priority.ts';
import type { Reference } from './ai/reference.ts';
import { type Strategy, strategyFor } from './ai/strategy.ts';
import { type FileAnalysis, decode } from './analyzers/analyze-content.ts';
import { fileKind, placeOf } from './analyzers/file-kind.ts';
import { contentOf, contentRequest } from './content.ts';
import { FILE_REVIEW, builtInKey, placeIn } from './findings.ts';
import type { Tally } from './tally.ts';
import { admitsProblem } from './wording/collect.ts';

export interface ReviewOptions {
  ai: AiPort;
  model: string;
  /** Have the model read at most this many files, counting ones it read before. */
  maxFiles?: number | undefined;
  minutes?: number | undefined;
  strategy?: Strategy | undefined;
  reference?: Reference | null | undefined;
  /** For answers that can be repeated. Only the benchmark sets it. */
  seed?: number | undefined;
  /** What a file looks like to a model that is not on this computer. */
  redact?: ((text: string) => string) | undefined;
  /** Whether the model can look at pictures and is on this computer. */
  seesPictures?: boolean | undefined;
}

/** This many failures in a row mean the model host is in trouble, not the files. */
const MAX_FAILURES_IN_A_ROW = 3;

interface Job extends Candidate {
  hash: string;
  /** How many files have this content. */
  files: number;
  key: ResultKey;
  /** The model already tried and gave no usable answer, so others go first. */
  failedBefore: boolean;
}

/** Have a model read files, most useful first. Every answer is saved at once. */
export async function reviewFiles(
  store: ContentStore,
  corpus: Corpus,
  snapshot: Snapshot,
  scan: Scan,
  review: ReviewOptions,
  options: {
    signal?: AbortSignal | undefined;
    onProgress?: ((progress: ScanProgress) => void) | undefined;
    tally: Tally;
  },
): Promise<void> {
  // Counts files that the model read, so that it agrees with what the result says.
  let { jobs, done, total } = planReviews(store, corpus, snapshot, review);
  const deadline = review.minutes ? Date.now() + review.minutes * 60_000 : Number.POSITIVE_INFINITY;
  const report = () => {
    store.updateScan(scan.id, { done, total });
    options.onProgress?.({ stage: 'reviewing', done, total });
  };
  report();

  const save = (job: Job, value: FileReview) => {
    store.putResults([{ key: job.key, value }]);
    options.tally.reviewed(job.key, value);
    if (value.status === 'reviewed') done += job.files;
    else if (value.status === 'skipped') total -= job.files;
    report();
  };
  const reviewOne = async (job: Job, signal: AbortSignal): Promise<void> => {
    const whole = read(store, corpus, job);
    // Before anything else, so that a quotation of the model still matches.
    const content = whole && review.redact ? review.redact(whole) : whole;
    // It changed since the snapshot. The next scan sees the new content.
    if (content === null) return;

    const value = await reviewFile(review.ai, {
      model: review.model,
      path: job.path,
      text: content,
      known: job.analysis.findings,
      signal,
      strategy: review.strategy,
      reference: review.reference,
      seed: review.seed,
    });
    save(job, value);
  };
  await askInLanes(jobs, {
    lanes: review.ai.parallel,
    deadline,
    signal: options.signal,
    work: reviewOne,
    onFailed: (job, reason) => save(job, { status: 'failed', reason }),
  });
}

interface LaneOptions<Item> {
  /** Questions worth having open at once. */
  lanes: number;
  /** Nothing new starts after this time. */
  deadline: number;
  signal?: AbortSignal | undefined;
  work: (item: Item, signal: AbortSignal) => Promise<void>;
  /** The model could not be asked about this one, and the others can still be tried. */
  onFailed: (item: Item, reason: string) => void;
}

/** Have a model work through items, best first. Ends early when the model host is in trouble. */
export async function askInLanes<Item>(
  items: Iterable<Item>,
  { lanes, deadline, signal: outer, work, onFailed }: LaneOptions<Item>,
): Promise<void> {
  // A lane that gives up stops the others, also in the middle of a question.
  const stop = new AbortController();
  const signal = outer ? AbortSignal.any([outer, stop.signal]) : stop.signal;
  let failures = 0;
  const workOn = async (item: Item) => {
    try {
      await work(item, signal);
      failures = 0;
    } catch (error) {
      signal.throwIfAborted();
      failures += 1;
      if (error instanceof ModelGoneError || failures >= MAX_FAILURES_IN_A_ROW) throw error;
      onFailed(item, (error as Error).message);
    }
  };
  // Each lane takes the next best item, so the order holds even when lanes differ in speed.
  const queue = items[Symbol.iterator]();
  const lane = async () => {
    try {
      for (let next = queue.next(); !next.done; next = queue.next()) {
        if (Date.now() >= deadline) return;
        signal.throwIfAborted();
        await workOn(next.value);
      }
    } catch (error) {
      stop.abort(error);
      throw error;
    }
  };
  // Every lane has ended before the scan does, so none goes on reading for a scan that stopped.
  await Promise.allSettled(Array.from({ length: lanes }, lane));
  outer?.throwIfAborted();
  stop.signal.throwIfAborted();
}

/**
 * The files still to review, best first, and all files worth reviewing in the same order. `total`
 * counts the files that the model can read, copies too, and `done` those that it has read.
 */
export function planReviews(
  store: ContentStore,
  { source }: Corpus,
  snapshot: Snapshot,
  {
    model,
    maxFiles,
    strategy = strategyFor(model),
    reference,
  }: Pick<ReviewOptions, 'model' | 'maxFiles' | 'strategy' | 'reference'>,
): { jobs: Job[]; done: number; total: number; order: string[] } {
  const changed = changedPaths(store, snapshot);
  const version = fileReviewVersion(strategy, reference);
  const all = new Map<string, Job & { answer?: FileReview['status']; priority: number }>();
  for (const file of store.listFiles(snapshot.root)) {
    const kind = fileKind(file.path);
    if (file.kind !== 'file' || !isForReview(source, file.path)) continue;
    const same = all.get(file.hash);
    if (same) {
      same.files += 1;
      continue;
    }
    const analysis = store.getResult(builtInKey(file)) as FileAnalysis | undefined;
    if (analysis?.status !== 'analyzed') continue;

    const key = {
      subject: file.hash,
      analyzer: FILE_REVIEW,
      version,
      settings: `${kind} ${model}`,
    };
    const earlier = store.getResult(key) as FileReview | undefined;
    const candidate = {
      path: file.path,
      kind,
      // In a package, the built files are what runs.
      place: placeIn(source)({ path: file.path, rule: '', place: placeOf(file.path) }).place,
      analysis,
      changed: changed.has(file.path),
      admits: admitsProblem(store, file.hash),
    };
    all.set(file.hash, {
      ...candidate,
      hash: file.hash,
      files: 1,
      key,
      ...(earlier && { answer: earlier.status }),
      failedBefore: earlier?.status === 'failed',
      priority: reviewPriority(candidate),
    });
  }
  const wanted = [...all.values()]
    .sort((a, b) => b.priority - a.priority || (a.path < b.path ? -1 : 1))
    .slice(0, maxFiles);
  const count = (jobs: readonly Job[]) => jobs.reduce((sum, { files }) => sum + files, 0);
  return {
    jobs: wanted
      .filter(({ answer }) => !answer || answer === 'failed')
      .sort((a, b) => Number(a.failedBefore) - Number(b.failedBefore)),
    done: count(wanted.filter(({ answer }) => answer === 'reviewed')),
    total: count(wanted.filter(({ answer }) => answer !== 'skipped')),
    order: wanted.map((job) => job.path),
  };
}

export function changedPaths(store: ContentStore, snapshot: Snapshot): Set<string> {
  const parent = snapshot.parentId === null ? null : store.getSnapshot(snapshot.parentId);
  if (!parent) return new Set();
  return new Set(store.diff(parent.root, snapshot.root).map((change) => change.path));
}

function read(store: ContentStore, corpus: Corpus, job: Job): string | null {
  try {
    const content = contentOf(contentRequest(store, corpus, job));
    return content && decode(content);
  } catch {
    return null;
  }
}
