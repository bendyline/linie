import { writeFile } from 'node:fs/promises';
import {
  type Corpus,
  type HostEvent,
  LinieError,
  type ScanProfile,
  type ScanProgress,
} from '@bendyline/linie';
import {
  Engine,
  FolderWatcher,
  mayReviewUnattended,
  nextToReview,
  readAddress,
} from '@bendyline/linie-engine';
import { exportReport } from '@bendyline/linie-engine/report';
import type { EngineMessage, EngineMethods, EngineRequest } from './protocol.ts';

// Runs the engine in its own process, so that scanning never freezes a window
// and a crash here takes nothing else down.

const linieVersion = process.argv[2] ?? '0.0.0';
const engine = new Engine();
const running = new Map<string, RunningScan>();

interface RunningScan {
  stop: AbortController;
  ended: Promise<void>;
  /** Started by the schedule, so it must stop when its time is over. */
  unattended: boolean;
}
const watchers = new Map<string, FolderWatcher>();

const send = (message: EngineMessage) => process.parentPort.postMessage(message);
const emit = (event: HostEvent) => send({ type: 'event', event });

interface Job {
  signal: AbortSignal;
  onProgress(progress: ScanProgress): void;
}

function startScan(corpusId: string, profile: ScanProfile, unattended = false): void {
  // Take turns, so that one large folder does not use up every night.
  const minutes = unattended ? UNATTENDED_MINUTES : undefined;
  start(corpusId, 'reading', unattended, (job) =>
    engine.scan(corpusId, { ...job, profile, minutes }),
  );
}

/** Work on a corpus in the background, one thing at a time. */
function start(
  corpusId: string,
  stage: ScanProgress['stage'],
  unattended: boolean,
  work: (job: Job) => Promise<unknown>,
): void {
  if (running.has(corpusId)) return;
  // At once, because a model can take a while to get ready.
  emit({ type: 'progress', corpusId, progress: { stage, done: 0, total: null } });
  const stop = new AbortController();
  let lastProgress = 0;
  const onProgress = (progress: ScanProgress) => {
    if (Date.now() - lastProgress < 100) return;
    lastProgress = Date.now();
    emit({ type: 'progress', corpusId, progress });
  };
  const ended = work({ signal: stop.signal, onProgress })
    .then(
      () => null,
      (error: Error) => (stop.signal.aborted ? null : error.message),
    )
    .then((error) => {
      running.delete(corpusId);
      emit({ type: 'changed', corpusId, error });
    });
  running.set(corpusId, { stop, ended, unattended });
}

const UNATTENDED_MINUTES = 30;
let onBattery = false;

const DAY_MS = 86_400_000;

/** Packages get new advisories and websites new content without a sign, so look once a day. */
const CHECKED_DAILY = new Set(['npm-project', 'npm-package', 'website']);
function recheckDaily(): void {
  for (const { corpus, checkedAt, scan } of engine.summaries()) {
    const last = Math.max(checkedAt ?? 0, scan?.updatedAt ?? 0);
    if (CHECKED_DAILY.has(corpus.source.kind) && Date.now() - last > DAY_MS)
      startScan(corpus.id, 'light');
  }
}

/** Start or stop the work that runs on its own. */
function keepSchedule(): void {
  recheckDaily();
  if (!mayReviewUnattended(engine.settings, new Date(), onBattery)) {
    for (const scan of running.values()) if (scan.unattended) scan.stop.abort();
    return;
  }
  // One at a time: they would only compete for the same model.
  if (running.size > 0) return;
  const candidates = engine
    .summaries()
    .map((summary) => ({ summary, remaining: engine.filesToReview(summary.corpus.id) }));
  const next = nextToReview(candidates);
  if (next) startScan(next.corpus.id, 'comprehensive', true);
}
setInterval(keepSchedule, 60_000);

function watchCorpora(): void {
  const corpora = new Map(engine.store.listCorpora().map((corpus) => [corpus.id, corpus]));
  for (const [id, watcher] of watchers) {
    if (!corpora.has(id)) {
      watcher.close();
      watchers.delete(id);
    }
  }
  for (const [id, corpus] of corpora) {
    const { source } = corpus;
    if (source.kind === 'folder' && !watchers.has(id)) {
      watchers.set(id, new FolderWatcher(source.path, () => startScan(id, 'light')));
    }
  }
}

const report = (corpusId: string, format: Parameters<typeof exportReport>[1]) =>
  exportReport(engine.result(corpusId), format, { linieVersion, now: Date.now() });

/** The schedule can skip a corpus that is busy. A person who asked for something must hear about it. */
function assertIdle(corpusId: string): void {
  if (running.has(corpusId)) {
    throw new LinieError('Linie is still busy with this. Try again when it is done.');
  }
}

/** A new corpus is checked at once, so that there is something to see. */
function added(corpus: Corpus): Corpus {
  startScan(corpus.id, 'light');
  return corpus;
}

const methods: EngineMethods = {
  listCorpora: () => engine.summaries(),
  addFolder: (path) => {
    const corpus = engine.corpusOrFolder(path);
    watchCorpora();
    return added(corpus);
  },
  addNpmProject: async (lockfile) => added(await engine.npmCorpus(lockfile)),
  addRelease: (path) => added(engine.release(path, null)),
  readAddress: (address) => readAddress(address).href,
  addWebsite: (address) => added(engine.website(address)),
  getOwnershipProof: (corpusId) => {
    const { source } = engine.corpus(corpusId);
    return source.kind === 'website' ? engine.proofOfOwnership(source.url) : [];
  },
  removeCorpus: async (corpusId) => {
    const scan = running.get(corpusId);
    scan?.stop.abort();
    await scan?.ended;
    engine.store.removeCorpus(engine.corpus(corpusId).id);
    watchCorpora();
  },
  startScan: (corpusId, profile) => {
    assertIdle(corpusId);
    startScan(corpusId, profile);
  },
  assess: (corpusId) => {
    assertIdle(corpusId);
    start(corpusId, 'assessing', false, (job) => engine.assess(corpusId, job));
  },
  stopScan: (corpusId) => running.get(corpusId)?.stop.abort(),
  getResult: (corpusId) =>
    engine.store.latestSnapshot(engine.corpus(corpusId).id) ? engine.result(corpusId) : null,
  getFileChanges: (corpusId) =>
    engine.store.latestSnapshot(corpusId)?.parentId ? engine.diff(corpusId).changes : [],
  decideFinding: (corpusId, fingerprint, decision) => {
    engine.triage(corpusId, fingerprint, decision);
    emit({ type: 'changed', corpusId, error: null });
  },
  getReport: async (corpusId) => (await report(corpusId, 'md')) as string,
  saveReport: async (corpusId, format, path) => writeFile(path, await report(corpusId, format)),
  getSettings: () => engine.settings,
  saveSettings: (settings) => {
    engine.settings = settings;
    keepSchedule();
  },
  listModels: () => engine.ai.listModels(),
  downloadModel: (modelId) =>
    engine.prepareModel(modelId, {
      onProgress: (percent, message) => emit({ type: 'model', modelId, percent, message }),
    }),
  getNetworkLog: () => engine.downloader.history(200),
  setOnBattery: (value) => {
    onBattery = value;
    keepSchedule();
  },
};

process.parentPort.on('message', async ({ data }) => {
  const { id, method, args } = data as EngineRequest;
  try {
    const call = methods[method] as (...args: unknown[]) => unknown;
    send({ type: 'reply', id, value: await call(...args) });
  } catch (error) {
    if (!(error instanceof LinieError)) console.error(error);
    send({ type: 'failure', id, message: (error as Error).message });
  }
});

watchCorpora();
