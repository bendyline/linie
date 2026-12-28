import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type Corpus,
  type FilledInList,
  type HostEvent,
  type InvestigationEvent,
  LinieError,
  type ReportFormat,
  type ReportType,
  type ScanProfile,
  type ScanProgress,
  type SettingsChanges,
  belongsTo,
  changeSettings,
  isThroughGezel,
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
import { exportInvestigationReport, writeReport } from '@bendyline/linie-engine/report';
import { Catalogs } from './catalogs.ts';
import type { EngineMessage, EngineMethods, EngineRequest } from './protocol.ts';

// Runs the engine in its own process, so that scanning never freezes a window
// and a crash here takes nothing else down.

// Only an installed app names a folder of resources. It has engines for models in it.
const [linieVersion = '0.0.0', resources] = process.argv.slice(2);
if (resources && process.platform === 'win32') {
  // The engines need Microsoft's C++ runtime, which not every computer has. One that Windows
  // itself has still comes first.
  process.env.PATH = `${process.env.PATH ?? ''};${join(resources, 'vc-runtime')}`;
}
const engine = new Engine({
  // Asked only once a model works, after `catalogs` exists.
  reference: (): Reference | null => catalogs.security(),
  nativeEngines: resources && join(resources, 'gezel-native'),
});
const catalogs = new Catalogs(engine.home, engine.downloader);
const running = new Map<string, RunningScan>();

interface RunningScan {
  stop: AbortController;
  ended: Promise<void>;
  /** Started by the schedule, so it must stop when its time is over. */
  unattended: boolean;
  /** The latest, also when the window has not heard it yet. */
  progress(): ScanProgress;
}
const watchers = new Map<string, FolderWatcher>();

const send = (message: EngineMessage) => process.parentPort.postMessage(message);
const emit = (event: HostEvent) => send({ type: 'event', event });
/** What Linie says about every project is different now. */
const allChanged = () => {
  for (const { id } of engine.store.listCorpora())
    emit({ type: 'changed', corpusId: id, error: null });
};

interface Job {
  signal: AbortSignal;
  onProgress(progress: ScanProgress): void;
}

interface ScanChoices {
  /** Also check what a project depends on. Only people decide that, because it uses the network. */
  dependencies?: boolean;
  unattended?: boolean;
}

function startScan(
  corpusId: string,
  profile: ScanProfile,
  { dependencies, unattended = false }: ScanChoices = {},
): void {
  // Take turns, so that one large folder does not use up every night.
  const minutes = unattended ? UNATTENDED_MINUTES : undefined;
  start(corpusId, 'reading', unattended, (job) =>
    engine.scan(corpusId, { ...job, profile, dependencies, minutes }),
  );
}

/** Once a person had Linie check what a project depends on, it keeps up when that changes. */
function followDependencies(projectId: string): void {
  const project = engine.store.findCorpus(projectId);
  const dependencies = project && engine.dependenciesOf(project);
  if (dependencies && engine.haveDependenciesChanged(projectId)) {
    startScan(dependencies.id, 'light');
  }
}

/** A commit, a checkout or an edit in a project changes what its comparisons on this computer compare. */
function followGit(projectId: string): void {
  const project = engine.store.findCorpus(projectId);
  if (project?.source.kind !== 'folder') return;
  for (const part of engine.partsOf(project)) {
    if (part.source.kind === 'git-range' || part.source.kind === 'git-work')
      startScan(part.id, 'light');
  }
}

/** Open pull requests that a person checked stay current while the app runs. */
function followPullRequests(): void {
  for (const corpus of engine.store.listCorpora()) {
    if (corpus.source.kind === 'pull-request' && engine.followsPullRequest(corpus.id)) {
      startScan(corpus.id, 'light');
    }
  }
}
setInterval(followPullRequests, 15 * 60_000);

/** A project can be scanned together with what it depends on, which then cannot be scanned alone. */
function isBusy(corpusId: string): boolean {
  if (running.has(corpusId)) return true;
  const corpora = engine.store.listCorpora();
  const corpus = corpora.find(({ id }) => id === corpusId);
  const project = corpus && corpora.find((other) => belongsTo(corpus, other));
  return project !== undefined && running.has(project.id);
}

/** Progress can come far more often than a window needs it. */
const PROGRESS_EVERY_MS = 100;

let isClosing = false;

/** Work on a corpus in the background, one thing at a time. */
function start(
  corpusId: string,
  stage: ScanProgress['stage'],
  unattended: boolean,
  work: (job: Job) => Promise<unknown>,
): void {
  if (isClosing || isBusy(corpusId)) return;
  const stop = new AbortController();
  let progress: ScanProgress = { stage, done: 0, total: null };
  let sentAt = 0;
  let later: NodeJS.Timeout | undefined;
  let isOver = false;
  const sendProgress = () => {
    later = undefined;
    sentAt = Date.now();
    emit({ type: 'progress', corpusId, progress });
  };
  // At once, because a model can take a while to get ready.
  sendProgress();
  // The latest always goes out, if a little later: a model may then say nothing for minutes.
  const onProgress = (next: ScanProgress) => {
    if (isOver) return;
    progress = next;
    if (later) return;
    const wait = sentAt + PROGRESS_EVERY_MS - Date.now();
    if (wait <= 0) sendProgress();
    else later = setTimeout(sendProgress, wait);
  };
  const ended = work({ signal: stop.signal, onProgress })
    .then(
      () => null,
      (error: Error) => (stop.signal.aborted ? null : error.message),
    )
    .then((error) => {
      // Nothing may follow the end, or the window would think the work goes on.
      isOver = true;
      clearTimeout(later);
      running.delete(corpusId);
      emit({ type: 'changed', corpusId, error });
      if (!error && !stop.signal.aborted) {
        followDependencies(corpusId);
        followGit(corpusId);
      }
    });
  running.set(corpusId, { stop, ended, unattended, progress: () => progress });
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
  void reviewNext().catch(() => {});
}
setInterval(keepSchedule, 60_000);

let chosenModel = engine.settings.model;
/** Another model has yet to read every file, so what Linie says about each project changes too. */
function followModel(): void {
  const { model } = engine.settings;
  if (model !== chosenModel) {
    chosenModel = model;
    allChanged();
  }
  keepSchedule();
}

/** One at a time: they would only compete for the same model. */
async function reviewNext(): Promise<void> {
  const next = () =>
    nextToReview(
      engine
        .summaries()
        .map((summary) => ({ summary, remaining: engine.filesToReview(summary.corpus.id) })),
    );
  // While the user's Gezel is closed, a model in it would only fail, again every minute.
  if (running.size > 0 || !next() || !(await engine.isModelThere())) return;
  const isStillDue = mayReviewUnattended(engine.settings, new Date(), onBattery);
  const corpus = isStillDue && running.size === 0 ? next()?.corpus : undefined;
  if (corpus) startScan(corpus.id, 'project', { unattended: true });
}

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

const report = (corpusId: string, type: ReportType, format: ReportFormat, isPreview = false) =>
  writeReport(engine, corpusId, { type, format, linieVersion, isPreview });

/** The work list that was read last for each corpus. The page names it, and never sends answers. */
const filledIn = new Map<string, FilledInList>();

/** The schedule can skip a corpus that is busy. A person who asked for something must hear about it. */
function assertIdle(corpusId: string): void {
  if (isBusy(corpusId)) {
    throw new LinieError('Linie is still busy with this. Try again when it is done.');
  }
}

/** A new corpus is checked at once, so that there is something to see. */
function added(corpus: Corpus): Corpus {
  startScan(corpus.id, 'light');
  return corpus;
}

async function findModelElsewhere(id: string) {
  const model = (await engine.ai.listModels()).find((candidate) => candidate.id === id);
  return model?.elsewhere ? { name: model.name, elsewhere: model.elsewhere } : null;
}

async function saveSettings(changes: SettingsChanges): Promise<void> {
  // The main process asks the user about such a model, and comes another way.
  if (changes.model && (await findModelElsewhere(changes.model)))
    throw new LinieError(
      'Linie has to ask you before it uses a model that is not on this computer',
    );
  // The engine checks the result before it saves it.
  engine.settings = changeSettings(engine.settings, changes);
  followModel();
}

/**
 * The library owns its downloads, so they go on while the window is closed or reloads, and
 * every window hears how they end.
 */
engine.library?.onChange((change) => {
  emit({ type: 'models', change });
  // A first model may have become the chosen one, which lets reviews start.
  if (change.kind === 'models') followModel();
});

/** Models come and go with the user's own Gezel, so windows list them again. */
let isGezelThere = false;
engine.ai.gezel?.onState((state) => {
  emit({ type: 'gezel', state });
  const isThere = state.status === 'connected';
  if (isThere !== isGezelThere) emit({ type: 'models', change: { kind: 'models' } });
  isGezelThere = isThere;
});
// Nobody waits for it: the first question to a model would look for Gezel as well.
if (engine.settings.useGezel) void engine.gezelState();

function models(): NonNullable<Engine['library']> {
  if (!engine.library) throw new LinieError('Models cannot be managed here');
  return engine.library;
}

async function manageModels(...[request]: Parameters<EngineMethods['manageModels']>) {
  const library = models();
  switch (request.action) {
    case 'add':
    case 'cancel':
      return library[request.action](request.id);
    case 'remove':
      await engine.removeModel(request.id);
      return { ok: true, value: null };
    case 'review':
      return library.imports?.review(request.reference, request.choice);
    case 'accept':
      return library.imports?.add(request.id);
    case 'discard':
      return library.imports?.discard(request.id);
    case 'look-for-command-lines':
      return library.commandLines?.look();
    case 'add-from-command-line':
      return library.commandLines?.add(request.commandLine, request.model);
    case 'list':
      break;
  }
  const result = await library.list();
  // A model that was chosen by its id alone, such as by an older Linie, gets its name here.
  const { model, modelName } = engine.settings;
  const chosen = result.ok ? result.value.find(({ id }) => id === model) : undefined;
  if (chosen && chosen.label !== modelName)
    engine.settings = changeSettings(engine.settings, { modelName: chosen.label });
  return result;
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
  // A window that reloads or opens again has missed the progress so far.
  listCorpora: () =>
    engine.summaries().map((summary) => ({
      ...summary,
      progress: running.get(summary.corpus.id)?.progress() ?? null,
    })),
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
    const parts = engine.partsOf(engine.corpus(corpusId));
    for (const id of [corpusId, ...parts.map((part) => part.id)]) {
      running.get(id)?.stop.abort();
      await running.get(id)?.ended;
    }
    engine.remove(corpusId);
    watchCorpora();
  },
  startScan: (corpusId, profile) => {
    assertIdle(corpusId);
    const dependencies = engine.dependenciesOf(engine.corpus(corpusId));
    // The fixed checks are quick, so they look at all that Linie tracks of this project.
    const isWhole = profile === 'full' || (profile === 'light' && dependencies !== undefined);
    if (isWhole && dependencies) assertIdle(dependencies.id);
    startScan(corpusId, profile, { dependencies: isWhole });
  },
  rememberScan: (corpusId, profile) => {
    engine.rememberScan(corpusId, profile);
    emit({ type: 'changed', corpusId, error: null });
  },
  discardResults: (corpusId) => {
    assertIdle(corpusId);
    engine.discardResults(corpusId);
    emit({ type: 'changed', corpusId, error: null });
  },
  checkDependencies: (corpusId) => {
    assertIdle(corpusId);
    startScan(corpusId, 'light', { dependencies: true });
  },
  compareBranch: (corpusId, base, head) => added(engine.gitRange(corpusId, base, head)).id,
  checkUncommitted: (corpusId, staged) => added(engine.gitWork(corpusId, staged)).id,
  checkPullRequest: (corpusId, number) => added(engine.pullRequest(corpusId, number)).id,
  listPullRequests: (corpusId) => engine.pullRequests(corpusId),
  getFindingCommit: (corpusId, fingerprint) => engine.commitBehind(corpusId, fingerprint),
  findProgram: (program) => engine.findProgram(program),
  useProgram: (program, path) => engine.allowProgram(program, path),
  forgetProgram: (program) => engine.forgetProgram(program),
  getScanners: () => engine.scanners(),
  useScanner: async (scanner) => {
    await engine.addScanner(scanner);
    allChanged();
  },
  removeScanner: async (scanner) => {
    await engine.removeScanner(scanner);
    allChanged();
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
  getFile: async (corpusId, path) =>
    engine.store.latestSnapshot(corpusId) ? engine.file(corpusId, path) : null,
  decideFinding: (corpusId, fingerprint, decision) => {
    engine.triage(corpusId, fingerprint, decision);
    emit({ type: 'changed', corpusId, error: null });
  },
  getWording: (corpusId) =>
    engine.store.latestSnapshot(corpusId) ? engine.wording(corpusId) : null,
  allowWording: (corpusId, remarkId, scope) => {
    engine.allowWording(corpusId, remarkId, scope);
    emit({ type: 'changed', corpusId, error: null });
  },
  disallowWording: (corpusId, allowanceId) => {
    engine.disallowWording(corpusId, allowanceId);
    emit({ type: 'changed', corpusId, error: null });
  },
  getReport: async (corpusId, type) => (await report(corpusId, type, 'md', true)) as string,
  saveReport: async (corpusId, type, format, path) =>
    writeFile(path, await report(corpusId, type, format)),
  readWorkList: async (corpusId, path) => {
    const read = engine.readWorkList(corpusId, path);
    filledIn.set(corpusId, read);
    return read;
  },
  keepAnswers: (corpusId, list, dismiss) => {
    const read = filledIn.get(corpusId);
    if (read?.list !== list) throw new LinieError('Read the work list again first');
    engine.keepAnswers(corpusId, read, dismiss);
    filledIn.delete(corpusId);
    emit({ type: 'changed', corpusId, error: null });
  },
  forgetAnswer: (corpusId, fingerprint) => {
    engine.forgetAnswer(corpusId, fingerprint);
    emit({ type: 'changed', corpusId, error: null });
  },
  getSettings: () => engine.settings,
  changeSettings: saveSettings,
  findModelElsewhere,
  useModelElsewhere: async (id) => {
    // Adding a command line asked a question already. In Gezel, a key may work no more.
    await engine.setUpModel({ model: id, mayLeave: true, check: isThroughGezel(id) });
    followModel();
  },
  manageModels,
  reviewModelFiles: (paths) => models().reviewFiles(paths),
  getGezelState: () => engine.gezelState(),
  connectGezel: () => {
    engine.connectGezel().catch((error: Error) => {
      emit({ type: 'gezel', state: { status: 'away', reason: 'failed', message: error.message } });
    });
  },
  disconnectGezel: () => engine.disconnectGezel(),
  getAiActivity: async () => {
    const { model, elsewhere } = engine.settings;
    return (await engine.ai.activity?.(model !== null && !elsewhere)) ?? null;
  },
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
  close: async () => {
    isClosing = true;
    for (const { stop } of running.values()) stop.abort();
    await engine.ai.close();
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
