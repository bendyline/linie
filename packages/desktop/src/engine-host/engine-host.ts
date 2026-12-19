import { writeFile } from 'node:fs/promises';
import {
  type AiModel,
  type Corpus,
  type HostEvent,
  type InvestigationEvent,
  LinieError,
  type ScanProfile,
  type ScanProgress,
  type SettingsChanges,
  changeSettings,
} from '@bendyline/linie';
import {
  Engine,
  FolderWatcher,
  isDueForRecheck,
  mayReviewUnattended,
  nextToReview,
  readAddress,
} from '@bendyline/linie-engine';
import type { Reference } from '@bendyline/linie-engine/ai';
import { exportInvestigationReport, exportReport } from '@bendyline/linie-engine/report';
import { Catalogs } from './catalogs.ts';
import type { EngineMessage, EngineMethods, EngineRequest } from './protocol.ts';

// Runs the engine in its own process, so that scanning never freezes a window
// and a crash here takes nothing else down.

const linieVersion = process.argv[2] ?? '0.0.0';
// Asked only once a model works, after `catalogs` exists.
const engine = new Engine({ reference: (): Reference | null => catalogs.security() });
const catalogs = new Catalogs(engine.home, engine.downloader);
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

function recheckDaily(): void {
  for (const summary of engine.summaries()) {
    if (isDueForRecheck(engine.settings, summary, new Date()))
      startScan(summary.corpus.id, 'light');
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

function saveSettings(changes: SettingsChanges): void {
  // The engine checks the result before it saves it.
  engine.settings = changeSettings(engine.settings, changes);
  keepSchedule();
}

/** A model that was chosen by its id alone, such as by an older Linie, gets its name here. */
async function listModels(): Promise<AiModel[]> {
  const models = await engine.ai.listModels();
  const { model, modelName } = engine.settings;
  const chosen = models.find(({ id }) => id === model);
  if (chosen && chosen.name !== modelName) {
    engine.settings = changeSettings(engine.settings, { modelName: chosen.name });
  }
  return models;
}

let isDownloading = false;

/**
 * Takes a while, and the window may be closed or reload meanwhile. So this
 * process sees it through: it also chooses the model and tells how it ended.
 */
async function downloadModel(modelId: string): Promise<void> {
  if (isDownloading) throw new LinieError('Linie is already downloading a model.');
  isDownloading = true;
  let error: string | null = null;
  try {
    await engine.prepareModel(modelId, {
      onProgress: (progress) => emit({ type: 'model', modelId, progress }),
    });
    const model = (await engine.ai.listModels()).find(({ id }) => id === modelId);
    saveSettings({ model: modelId, modelName: model?.name ?? null });
  } catch (problem) {
    error = (problem as Error).message;
    throw problem;
  } finally {
    isDownloading = false;
    emit({ type: 'model-done', modelId, error });
  }
}

/** The answer arrives a few characters at a time. The window needs it far less often. */
const TEXT_EVERY_MS = 50;

/**
 * Passes a conversation's events on, with the words of the answer, and what
 * the model thinks, gathered up to every 50 ms and in order.
 */
function relay(investigationId: string) {
  let held: Extract<InvestigationEvent, { type: 'text' | 'reasoning' }> | null = null;
  let timer: NodeJS.Timeout | null = null;
  const send = (event: InvestigationEvent) =>
    emit({ type: 'investigation', investigationId, event });
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (held?.text) send(held);
    held = null;
  };
  return {
    pass(event: InvestigationEvent) {
      if (event.type !== 'text' && event.type !== 'reasoning') {
        flush();
        send(event);
        return;
      }
      if (held && (held.type !== event.type || held.turnId !== event.turnId)) flush();
      held = held ? { ...held, text: held.text + event.text } : { ...event };
      timer ??= setTimeout(flush, TEXT_EVERY_MS);
    },
    flush,
  };
}

/**
 * Ask in a conversation. It runs beside scans: a review asks the model nothing
 * new until the answer is done. Resolves once the turn started.
 */
function askInvestigation(id: string, text: string, attachments: string[]): Promise<string> {
  if (engine.isAnswering(id)) {
    throw new LinieError('This investigation is still answering. Wait for it, or stop it.');
  }
  return new Promise((resolve, reject) => {
    const events = relay(id);
    let started: string | null = null;
    engine
      .investigate(id, text, {
        attachments,
        onEvent: (event) => {
          if (started === null && event.type === 'turn') {
            started = event.turn.id;
            resolve(started);
          }
          events.pass(event);
        },
      })
      .then(
        () => events.flush(),
        (error: Error) => {
          events.flush();
          if (started === null) return reject(error);
          // The page waits for the turn to end, so it hears how it stands.
          const turn = engine.investigation(id).turns.find(({ id: turnId }) => turnId === started);
          if (turn) events.pass({ type: 'turn', turn });
          events.pass({ type: 'changed' });
        },
      );
  });
}

const investigationReport = (
  id: string,
  format: Parameters<typeof exportInvestigationReport>[2],
) => {
  const investigation = engine.investigation(id);
  return exportInvestigationReport(
    investigation,
    engine.corpus(investigation.corpusId).name,
    format,
  );
};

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
  getOwnershipProof: async (corpusId) => {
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
  getFiles: (corpusId) => (engine.store.latestSnapshot(corpusId) ? engine.files(corpusId) : []),
  getFile: (corpusId, path) =>
    engine.store.latestSnapshot(corpusId) ? engine.file(corpusId, path) : null,
  decideFinding: (corpusId, fingerprint, decision) => {
    engine.triage(corpusId, fingerprint, decision);
    emit({ type: 'changed', corpusId, error: null });
  },
  getReport: async (corpusId) => (await report(corpusId, 'md')) as string,
  saveReport: async (corpusId, format, path) => writeFile(path, await report(corpusId, format)),
  getSettings: () => engine.settings,
  changeSettings: saveSettings,
  listModels,
  downloadModel,
  getAiActivity: async () => (await engine.ai.activity?.()) ?? null,
  getNetworkLog: () => engine.downloader.history(200),
  search: (text) => engine.search(text),
  getCatalogTopics: (catalog) => catalogs.open(catalog).topics(),
  getCatalogPage: (catalog, request) => catalogs.open(catalog).page(request),
  getCatalogArticle: (catalog, articleId) => catalogs.open(catalog).article(articleId),
  searchCatalog: (catalog, text) => catalogs.open(catalog).search(text),
  getReference: () => catalogs.reference(),
  findReferenceUpdate: () => catalogs.findUpdate(),
  updateReference: () => catalogs.update(emit),
  setOnBattery: (value) => {
    onBattery = value;
    keepSchedule();
  },
  listInvestigations: (corpusId) => engine.investigations(corpusId),
  getInvestigation: (id) => engine.investigation(id),
  startInvestigation: (corpusId, about) => engine.startInvestigation(corpusId, about),
  renameInvestigation: (id, title) => {
    engine.renameInvestigation(id, title);
    emit({ type: 'investigation', investigationId: id, event: { type: 'changed' } });
  },
  removeInvestigation: (id) => engine.removeInvestigation(id),
  attachFiles: (id, paths) => {
    const attached = engine.attach(id, paths);
    emit({ type: 'investigation', investigationId: id, event: { type: 'changed' } });
    return attached;
  },
  detachFiles: (id, attachmentIds) => {
    engine.detach(id, attachmentIds);
    emit({ type: 'investigation', investigationId: id, event: { type: 'changed' } });
  },
  askInvestigation,
  stopInvestigation: (id) => {
    engine.stopInvestigation(id);
  },
  getInvestigationReport: async (id) => (await investigationReport(id, 'md')) as string,
  saveInvestigationReport: async (id, format, path) =>
    writeFile(path, await investigationReport(id, format)),
  saveInvestigationTrace: (id, path) =>
    writeFile(path, `${JSON.stringify(engine.investigationTrace(id), null, 2)}\n`),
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
