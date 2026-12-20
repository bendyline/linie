import type { Corpus, Scan, ScanProgress, Snapshot } from '@bendyline/linie';
import type { ContentStore, ResultKey } from '@bendyline/linie-store';
import { type FileReview, fileReviewVersion, reviewFile } from './ai/file-review.ts';
import type { AiPort } from './ai/port.ts';
import { type Candidate, isReviewable, reviewPriority } from './ai/priority.ts';
import type { Reference } from './ai/reference.ts';
import { DEFAULT_STRATEGY, type Strategy } from './ai/strategy.ts';
import { type FileAnalysis, decode } from './analyzers/analyze-content.ts';
import { fileKind, placeOf } from './analyzers/file-kind.ts';
import { contentOf, contentRequest } from './content.ts';
import { FILE_REVIEW, builtInKey, placeIn } from './findings.ts';
import type { Tally } from './tally.ts';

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
}

/** This many failures in a row mean the model host is in trouble, not the files. */
const MAX_FAILURES_IN_A_ROW = 3;

interface Job extends Candidate {
  hash: string;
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
  const { jobs, total } = planReviews(store, corpus, snapshot, review);
  const deadline = review.minutes ? Date.now() + review.minutes * 60_000 : Number.POSITIVE_INFINITY;
  let done = total - jobs.length;
  let failures = 0;
  const report = () => {
    store.updateScan(scan.id, { done, total });
    options.onProgress?.({ stage: 'reviewing', done, total });
  };
  report();

  // A lane that gives up stops the others, also in the middle of a question.
  const stop = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal;

  const reviewOne = async (job: Job): Promise<void> => {
    const whole = read(store, corpus, job);
    // Before anything else, so that a quotation of the model still matches.
    const content = whole && review.redact ? review.redact(whole) : whole;
    // It changed since the snapshot. The next scan sees the new content.
    if (content === null) return;

    let value: FileReview;
    try {
      value = await reviewFile(review.ai, {
        model: review.model,
        path: job.path,
        text: content,
        known: job.analysis.findings,
        signal,
        strategy: review.strategy,
        reference: review.reference,
        seed: review.seed,
      });
      failures = 0;
    } catch (error) {
      signal.throwIfAborted();
      failures += 1;
      if (failures >= MAX_FAILURES_IN_A_ROW) {
        stop.abort(error);
        throw error;
      }
      value = { status: 'failed', reason: (error as Error).message };
    }
    store.putResults([{ key: job.key, value }]);
    options.tally.reviewed(job.key, value);
    done += 1;
    report();
  };

  // Each lane takes the next best file, so the order holds even when lanes differ in speed.
  const queue = jobs.values();
  const lane = async () => {
    try {
      for (const job of queue) {
        if (Date.now() >= deadline) return;
        signal.throwIfAborted();
        await reviewOne(job);
      }
    } catch (error) {
      stop.abort(error);
      throw error;
    }
  };
  // Every lane has ended before the scan does, so none goes on reading for a scan that stopped.
  await Promise.allSettled(Array.from({ length: review.ai.parallel }, lane));
  options.signal?.throwIfAborted();
  stop.signal.throwIfAborted();
}

/** The files still to review, best first, and all files worth reviewing in the same order. */
export function planReviews(
  store: ContentStore,
  { source }: Corpus,
  snapshot: Snapshot,
  {
    model,
    maxFiles,
    strategy = DEFAULT_STRATEGY,
    reference,
  }: Pick<ReviewOptions, 'model' | 'maxFiles' | 'strategy' | 'reference'>,
): { jobs: Job[]; total: number; order: string[] } {
  const changed = changedPaths(store, snapshot);
  const version = fileReviewVersion(strategy, reference);
  const all = new Map<string, Job & { finished: boolean; priority: number }>();
  for (const file of store.listFiles(snapshot.root)) {
    const kind = fileKind(file.path);
    if (file.kind !== 'file' || all.has(file.hash) || !isReviewable(kind)) continue;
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
    };
    all.set(file.hash, {
      ...candidate,
      hash: file.hash,
      key,
      finished: earlier !== undefined && earlier.status !== 'failed',
      failedBefore: earlier?.status === 'failed',
      priority: reviewPriority(candidate),
    });
  }
  const wanted = [...all.values()]
    .sort((a, b) => b.priority - a.priority || (a.path < b.path ? -1 : 1))
    .slice(0, maxFiles);
  return {
    jobs: wanted
      .filter((job) => !job.finished)
      .sort((a, b) => Number(a.failedBefore) - Number(b.failedBefore)),
    total: wanted.length,
    order: wanted.map((job) => job.path),
  };
}

function changedPaths(store: ContentStore, snapshot: Snapshot): Set<string> {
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
