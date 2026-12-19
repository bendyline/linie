import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import {
  type AiModel,
  type Assessment,
  type Corpus,
  type CorpusSource,
  type CorpusSummary,
  DEFAULT_IGNORE,
  DEFAULT_SETTINGS,
  type FileChange,
  type FileDetails,
  type FileSummary,
  type Finding,
  LinieError,
  type Scan,
  type ScanProfile,
  type ScanResult,
  type SearchResults,
  type Settings,
  SettingsSchema,
  type Severity,
  type Snapshot,
  type Triage,
  changeSettings,
  describeSource,
} from '@bendyline/linie';
import {
  ContentStore,
  type SnapshotOptions,
  type SnapshotOutcome,
  resolveLinieHome,
} from '@bendyline/linie-store';

import { createGezelPort } from './ai/gezel.ts';
import type { AiPort, AiRequest, PrepareOptions, TurnRequest } from './ai/port.ts';
import type { Reference } from './ai/reference.ts';
import type { KeptTurns } from './ai/research/turns.ts';
import { DEFAULT_STRATEGY, type Strategy } from './ai/strategy.ts';
import { decode } from './analyzers/analyze-content.ts';
import { assessCorpus } from './assessment.ts';
import { contentOf, contentRequest } from './content.ts';
import { describeFile, listFiles } from './files.ts';
import { collectFindings, compareFindings } from './findings.ts';
import { Downloader } from './net/downloader.ts';
import { LOCKFILE_NAMES, isPackageName } from './npm/lockfile.ts';
import { fetchPackage } from './npm/registry.ts';
import { type ReviewOptions, planReviews } from './review.ts';
import { type ScanOptions, runScan } from './scan.ts';
import { search } from './search.ts';
import { proofInstructions } from './site/ownership.ts';

/** Files a standard scan has a model read. Enough for the hotspots of most projects. */
const STANDARD_REVIEW_FILES = 40;

/** Answered at once by any model that runs, so it tests the engine and nothing else. */
const CHECK_QUESTION: Omit<AiRequest, 'model' | 'signal'> = {
  system: 'Answer in JSON.',
  prompt: 'Say that you can answer.',
  schema: {
    type: 'object',
    properties: { ready: { type: 'boolean' } },
    required: ['ready'],
    additionalProperties: false,
  },
  maxTokens: 64,
};

export interface EngineOptions {
  /** Linie's data directory. Defaults to `$LINIE_HOME`, then `~/.linie`. */
  home?: string | undefined;
  /** How to reach models. Defaults to a private Gezel host, started on first use. */
  ai?: AiPort | undefined;
  /** How to reach the network. Tests give their own. */
  fetch?: typeof fetch | undefined;
  /** Makes questions to a model repeatable. Only the benchmark sets it. */
  seed?: number | undefined;
  /** The security reference, for strategies that use it. */
  reference?: Reference | null | undefined;
  /** Where finished turns with tools are kept. Defaults to the store; the benchmark keeps its own. */
  turns?: KeptTurns | undefined;
}

export interface EngineScanOptions extends Pick<ScanOptions, 'signal' | 'onProgress'> {
  profile?: ScanProfile | undefined;
  /** Defaults to the model in the settings. */
  model?: string | undefined;
  /** Stop reviewing after this long. The next scan continues. */
  minutes?: number | undefined;
  /** How to question the model. Only experiments and the benchmark change it. */
  strategy?: Strategy | undefined;
}

/** What the questions to a model took, since this engine started. */
export interface AiUsage {
  questions: number;
  /** Turns in which a model used tools. Each also counts as a question. */
  turns: number;
  promptTokens: number;
  answerTokens: number;
  /** Time spent on answers. Several at once each count. */
  seconds: number;
}

export interface SetUpModelOptions extends PrepareOptions {
  /** Defaults to the chosen model, then the one Gezel recommends for this computer. */
  model?: string | undefined;
  /** Ask the model a short question, to prove that it runs here. Defaults to true. */
  check?: boolean | undefined;
  /** The test question starts. The first one can take a while. */
  onCheck?: ((model: AiModel) => void) | undefined;
}

export interface ModelSetUp {
  model: AiModel;
  /** Its weights were not on this computer before. */
  downloaded: boolean;
  /** How long the test question took, or null when none was asked. */
  checkSeconds: number | null;
}

export interface AddFolderOptions {
  /** Defaults to the folder's own name. */
  name?: string | undefined;
  /** Replaces the default ignore rules. */
  ignore?: readonly string[] | undefined;
}

export type EngineAssessOptions = Omit<EngineScanOptions, 'profile' | 'minutes'>;

export interface SnapshotDiff {
  from: Snapshot;
  to: Snapshot;
  changes: FileChange[];
}

/** Everything the CLI and the desktop app can do. Close it when done. */
export class Engine {
  readonly home: string;
  readonly store: ContentStore;
  readonly ai: AiPort;
  readonly downloader: Downloader;
  readonly usage: AiUsage = {
    questions: 0,
    turns: 0,
    promptTokens: 0,
    answerTokens: 0,
    seconds: 0,
  };
  readonly #seed: number | undefined;
  readonly #reference: Reference | null;
  readonly #turns: KeptTurns | undefined;
  /** The last result of each corpus, which takes a moment to put together. */
  readonly #results = new Map<string, { version: string; result: ScanResult }>();

  constructor(options: EngineOptions = {}) {
    this.home = options.home ?? resolveLinieHome();
    this.store = new ContentStore(this.home);
    this.ai = options.ai ?? createGezelPort(this.home);
    this.downloader = new Downloader(this.home, options.fetch);
    this.#seed = options.seed;
    this.#reference = options.reference ?? null;
    this.#turns = options.turns;
  }

  async close(): Promise<void> {
    this.store.close();
    await this.ai.close();
  }

  get settings(): Settings {
    try {
      return SettingsSchema.parse(
        JSON.parse(readFileSync(join(this.home, 'settings.json'), 'utf8')),
      );
    } catch {
      return DEFAULT_SETTINGS;
    }
  }

  set settings(settings: Settings) {
    const text = `${JSON.stringify(SettingsSchema.parse(settings), null, 2)}\n`;
    writeFileSync(join(this.home, 'settings.json'), text);
  }

  /** Start keeping track of a folder. This reads nothing in it yet. */
  addFolder(folder: string, options: AddFolderOptions = {}): Corpus {
    const path = resolveFolder(folder);
    if (isInside(realpathSync(this.home), path)) {
      throw new LinieError('Linie cannot scan its own data directory');
    }
    const ignore = [...(options.ignore ?? DEFAULT_IGNORE)];
    return this.#add({ kind: 'folder', path }, basename(path) || path, options.name, ignore);
  }

  /** Keep track of every package a lockfile installs. Takes the lockfile or its folder. */
  addNpmProject(path: string): Corpus {
    const lockfile = findLockfile(path);
    return this.#add(
      { kind: 'npm-project', path: lockfile },
      `${basename(dirname(lockfile))} packages`,
    );
  }

  /** Keep track of one version of an npm package. Without a version, the latest one. */
  async addNpmPackage(spec: string): Promise<Corpus> {
    const at = spec.lastIndexOf('@');
    const name = at > 0 ? spec.slice(0, at) : spec;
    let version: string | null = at > 0 ? spec.slice(at + 1) : null;
    if (!isPackageName(name)) throw new LinieError(`"${name}" is not the name of an npm package`);
    if (!version || !/^\d+\.\d+\.\d+/.test(version)) {
      if (version) throw new LinieError('Give a full version, such as 1.2.3');
      version = (await fetchPackage(this.downloader, name))?.latest ?? null;
      if (!version) throw new LinieError(`npm has no package named "${name}"`);
    }
    return this.#add({ kind: 'npm-package', name, version }, `${name}@${version}`);
  }

  #add(source: CorpusSource, defaultName: string, name?: string, ignore: string[] = []): Corpus {
    const corpora = this.store.listCorpora();
    const existing = corpora.find((corpus) => isSameSource(corpus.source, source));
    if (existing) {
      throw new LinieError(`${describeSource(source)} is already added as "${existing.name}"`);
    }
    const names = new Set(corpora.map((corpus) => corpus.name));
    if (name !== undefined && names.has(name)) {
      throw new LinieError(`There is already a corpus named "${name}"`);
    }
    return this.store.addCorpus({
      name: name ?? uniqueName(defaultName, names),
      source,
      settings: { ignore },
    });
  }

  /** Find a corpus by name or id, or fail with a message for the user. */
  corpus(nameOrId: string): Corpus {
    const corpus = this.store.findCorpus(nameOrId);
    if (!corpus) throw new LinieError(`There is no corpus named "${nameOrId}"`);
    return corpus;
  }

  /** Find a corpus by name, or by its folder, which is added when it is new. */
  corpusOrFolder(nameOrFolder: string): Corpus {
    const known = this.store.findCorpus(nameOrFolder);
    if (known) return known;
    const path = resolveFolder(nameOrFolder);
    return this.#find({ kind: 'folder', path }) ?? this.addFolder(path);
  }

  /** Find or add the packages of a project, given its folder or lockfile, or one package by name. */
  async npmCorpus(target: string): Promise<Corpus> {
    if (existsSync(target)) {
      const path = findLockfile(target);
      return this.#find({ kind: 'npm-project', path }) ?? this.addNpmProject(path);
    }
    return this.store.findCorpus(target) ?? this.addNpmPackage(target);
  }

  /** Find or add the changes that one branch makes compared with another. */
  gitRange(folder: string, base: string, head: string): Corpus {
    const path = resolveFolder(folder);
    const source = { kind: 'git-range', path, base, head } as const;
    return this.#find(source) ?? this.#add(source, `${basename(path)} ${head}`);
  }

  /** Find or add a release file, to look at everything inside it. */
  release(file: string, previous: string | null): Corpus {
    const path = resolveFile(file);
    const source = {
      kind: 'release',
      path,
      previous: previous === null ? null : resolveFile(previous),
    } as const;
    return this.#find(source) ?? this.#add(source, basename(path));
  }

  /** Find or add a website, to look at what it sends to every visitor. */
  website(address: string): Corpus {
    const url = readAddress(address);
    const source = { kind: 'website', url: url.href } as const;
    return this.#find(source) ?? this.#add(source, url.host);
  }

  /** How to show that a website is yours, so that Linie may also look for files it exposes. */
  proofOfOwnership(address: string): Promise<string[]> {
    return proofInstructions(this.home, readAddress(address));
  }

  #find(source: CorpusSource): Corpus | undefined {
    return this.store.listCorpora().find((corpus) => isSameSource(corpus.source, source));
  }

  async snapshot(nameOrId: string, options: SnapshotOptions = {}): Promise<SnapshotOutcome> {
    const corpus = this.corpus(nameOrId);
    if (corpus.source.kind !== 'folder') {
      throw new LinieError('Only folders can be recorded without checking them. Use: linie scan');
    }
    resolveFolder(corpus.source.path);
    return this.store.snapshotFolder(corpus, options);
  }

  /** Record the corpus as it is now and check everything that is new. */
  async scan(nameOrId: string, options: EngineScanOptions = {}): Promise<Scan> {
    const corpus = this.corpus(nameOrId);
    if (corpus.source.kind === 'folder') resolveFolder(corpus.source.path);
    const { profile = 'light', signal, onProgress } = options;
    const review = profile === 'light' ? undefined : await this.#reviewOptions(profile, options);
    return runScan(this.store, corpus, {
      home: this.home,
      profile,
      signal,
      onProgress,
      review,
      downloader: this.downloader,
    });
  }

  /**
   * Have a model look at a project as a whole. It builds on file reviews, so it
   * knows more after a deep scan. Unchanged questions are not asked again.
   */
  async assess(nameOrId: string, options: EngineAssessOptions = {}): Promise<Assessment> {
    const corpus = this.corpus(nameOrId);
    const snapshot = this.#snapshot(corpus);
    const review = await this.#reviewOptions('comprehensive', options);
    const { signal, onProgress } = options;
    return assessCorpus(this.store, corpus, snapshot, {
      ...review,
      signal,
      onProgress,
      findings: this.result(corpus.id).findings,
      turns: this.#turns,
    });
  }

  /** Make a model ready, downloading what is missing. Gezel connects, so Linie only notes it. */
  async prepareModel(id: string, options: PrepareOptions = {}): Promise<void> {
    let noted = false;
    await this.ai.prepareModel(id, {
      ...options,
      onProgress: (progress) => {
        if (!noted && progress.percent !== null) {
          noted = true;
          this.downloader.note({
            method: 'GET',
            url: 'through Gezel',
            why: `Download what ${id} needs`,
            result: 'see the gezel folder',
            bytes: 0,
          });
        }
        options.onProgress?.(progress);
      },
    });
  }

  /**
   * Make this computer ready to review with a model: Gezel's engine for it, the
   * model, and a test question. What is already here is kept, so it is cheap to
   * run again. The model becomes the chosen one only once all of that worked.
   */
  async setUpModel(options: SetUpModelOptions = {}): Promise<ModelSetUp> {
    const { signal, onProgress, check = true } = options;
    const model = chooseModel(await this.ai.listModels(), options.model ?? this.settings.model);
    // Even with the weights here, the engine that runs them may not be.
    await this.prepareModel(model.id, { signal, onProgress });
    let checkSeconds: number | null = null;
    if (check) {
      options.onCheck?.(model);
      const started = performance.now();
      const reply = await this.#ask({ ...CHECK_QUESTION, model: model.id, signal });
      if (!reply.text.trim()) throw new LinieError(`${model.name} is here, but gave no answer`);
      checkSeconds = (performance.now() - started) / 1000;
    }
    this.settings = changeSettings(this.settings, { model: model.id, modelName: model.name });
    return { model, downloaded: !model.installed, checkSeconds };
  }

  /** Files the chosen model has not read yet. Ones it could not answer for do not count. */
  filesToReview(nameOrId: string): number {
    const { model } = this.settings;
    const snapshot = this.store.latestSnapshot(this.corpus(nameOrId).id);
    if (!model || !snapshot) return 0;
    return planReviews(this.store, snapshot, { model }).jobs.filter((job) => !job.failedBefore)
      .length;
  }

  async #reviewOptions(profile: ScanProfile, options: EngineScanOptions): Promise<ReviewOptions> {
    const { strategy = DEFAULT_STRATEGY } = options;
    if (strategy.reference !== 'none' && !this.#reference) {
      throw new LinieError('This strategy needs the security reference, which is not here');
    }
    const model = options.model ?? this.settings.model;
    if (!model) {
      throw new LinieError('Choose a model first. Get one ready with: linie init');
    }
    const known = (await this.ai.listModels()).find(({ id }) => id === model);
    if (!known) throw new LinieError(`There is no model "${model}"`);
    if (!known.installed) {
      throw new LinieError(`Download the model first: linie init --model ${model}`);
    }
    // After an update, Gezel may first need a newer engine for a model that is here.
    await this.prepareModel(model, { signal: options.signal });
    const runTurn = this.ai.runTurn?.bind(this.ai);
    return {
      ai: {
        ...this.ai,
        complete: (request) => this.#ask(request),
        ...(runTurn ? { runTurn: (request: TurnRequest) => this.#turn(runTurn, request) } : {}),
      },
      model,
      maxFiles: profile === 'standard' ? STANDARD_REVIEW_FILES : undefined,
      minutes: options.minutes,
      strategy,
      reference: this.#reference,
      seed: this.#seed,
    };
  }

  async #ask(request: AiRequest) {
    const started = performance.now();
    this.usage.questions += 1;
    try {
      const reply = await this.ai.complete(request);
      this.usage.promptTokens += reply.tokens?.prompt ?? 0;
      this.usage.answerTokens += reply.tokens?.answer ?? 0;
      return reply;
    } finally {
      this.usage.seconds += (performance.now() - started) / 1000;
    }
  }

  async #turn(runTurn: NonNullable<AiPort['runTurn']>, request: TurnRequest) {
    const started = performance.now();
    this.usage.questions += 1;
    this.usage.turns += 1;
    try {
      const reply = await runTurn(request);
      this.usage.promptTokens += reply.tokens?.prompt ?? 0;
      this.usage.answerTokens += reply.tokens?.answer ?? 0;
      return reply;
    } finally {
      this.usage.seconds += (performance.now() - started) / 1000;
    }
  }

  /** Every file in the latest snapshot and how its checks went. */
  files(nameOrId: string): FileSummary[] {
    return listFiles(this.store, this.#snapshot(this.corpus(nameOrId)));
  }

  /** Projects, open findings and files that contain every word of the text. */
  search(text: string): SearchResults {
    const all = this.store.listCorpora().map((corpus) => {
      const snapshot = this.store.latestSnapshot(corpus.id);
      return {
        corpus,
        findings: snapshot ? this.result(corpus.id).findings : [],
        files: snapshot ? this.store.listFiles(snapshot.root) : [],
      };
    });
    return search(all, text);
  }

  /** One file of the latest snapshot with its content, or null when it has no such file. */
  file(nameOrId: string, path: string): FileDetails | null {
    const corpus = this.corpus(nameOrId);
    return describeFile(this.store, corpus, this.#snapshot(corpus), path);
  }

  /** What is known about a snapshot, by default the latest. */
  result(nameOrId: string, snapshotId?: number): ScanResult {
    const corpus = this.corpus(nameOrId);
    const snapshot = this.#snapshot(corpus, snapshotId);
    const version = `${snapshot.id} ${this.store.findingsVersion(corpus.id)}`;
    const cached = this.#results.get(corpus.id);
    if (cached?.version === version) return { ...cached.result, corpus, snapshot };

    const parent = snapshot.parentId === null ? null : this.store.getSnapshot(snapshot.parentId);
    const result: ScanResult = {
      corpus,
      snapshot,
      ...collectFindings(this.store, corpus.source, snapshot),
      changes: parent && compareFindings(this.store, corpus.source, parent, snapshot),
    };
    this.#results.set(corpus.id, { version, result });
    return result;
  }

  /** How every corpus stands, for an overview. */
  summaries(): CorpusSummary[] {
    return this.store.listCorpora().map((corpus) => {
      const open: Record<Severity, number> = { info: 0, low: 0, medium: 0, high: 0, critical: 0 };
      const scan = this.store.latestScan(corpus.id);
      if (!this.store.latestSnapshot(corpus.id)) {
        return { corpus, files: null, checkedAt: null, scan, open, unchecked: 0 };
      }
      const { snapshot, coverage, findings } = this.result(corpus.id);
      for (const finding of findings) {
        if (!finding.triage && finding.place === 'source') open[finding.severity] += 1;
      }
      return {
        corpus,
        files: snapshot.files,
        checkedAt: snapshot.checkedAt,
        scan,
        open,
        unchecked: coverage.pending + coverage.failed,
      };
    });
  }

  /** The lines around a finding, or null when the file is no longer what was scanned. */
  codeAround(
    nameOrId: string,
    { path, file, line }: Pick<Finding, 'path' | 'file' | 'line'>,
    context: number,
  ): { firstLine: number; text: string } | null {
    try {
      const request = contentRequest(this.store, this.corpus(nameOrId), { path, hash: file });
      const content = contentOf(request);
      const text = content && decode(content);
      if (!text) return null;
      const first = Math.max(0, line - 1 - context);
      const lines = text.split('\n').slice(first, line + context);
      return { firstLine: first + 1, text: lines.map((item) => item.slice(0, 500)).join('\n') };
    } catch {
      return null;
    }
  }

  /** Record a decision about a finding in the latest snapshot, or take it back with null. */
  triage(
    nameOrId: string,
    fingerprint: string,
    decision: Pick<Triage, 'state' | 'note'> | null,
  ): void {
    const { corpus, findings } = this.result(nameOrId);
    if (!findings.some((finding) => finding.fingerprint === fingerprint)) {
      throw new LinieError(`"${corpus.name}" has no finding ${fingerprint}`);
    }
    this.store.setTriage(
      corpus.id,
      fingerprint,
      decision && { ...decision, decidedAt: Date.now() },
    );
  }

  /** Compare two snapshots. By default, the latest one with the one before it. */
  diff(nameOrId: string, fromId?: number, toId?: number): SnapshotDiff {
    const corpus = this.corpus(nameOrId);
    const to = this.#snapshot(corpus, toId);
    const before = fromId ?? to.parentId;
    if (before === null) {
      throw new LinieError(
        `"${corpus.name}" has no earlier snapshot to compare snapshot ${to.id} with`,
      );
    }
    const from = this.#snapshot(corpus, before);
    return { from, to, changes: this.store.diff(from.root, to.root) };
  }

  #snapshot(corpus: Corpus, id?: number): Snapshot {
    const snapshot =
      id === undefined ? this.store.latestSnapshot(corpus.id) : this.store.getSnapshot(id);
    if (snapshot?.corpusId === corpus.id) return snapshot;
    throw new LinieError(
      id === undefined
        ? `"${corpus.name}" has not been scanned yet`
        : `"${corpus.name}" has no snapshot ${id}`,
    );
  }
}

/**
 * The model asked for, or else the one Gezel recommends here. Gezel recommends
 * only among models still to download, so nothing is guessed from what is here.
 */
function chooseModel(models: readonly AiModel[], wanted: string | null | undefined): AiModel {
  if (wanted) {
    const model = models.find(({ id }) => id === wanted);
    if (model) return model;
    throw new LinieError(`There is no model "${wanted}". See them with: linie models list --all`);
  }
  const recommended = models.find((model) => model.recommended);
  if (recommended) return recommended;
  throw new LinieError(
    'Gezel recommends no model for this computer. See them with: linie models list --all',
  );
}

function isSameSource(a: CorpusSource, b: CorpusSource): boolean {
  return a.kind === b.kind && describeSource(a) === describeSource(b);
}

/** Understand the address of a website as people type it. Sends nothing. */
export function readAddress(address: string): URL {
  const text = /^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `https://${address}`;
  const url = URL.canParse(text) ? new URL(text) : null;
  if (!url || !/^https?:$/.test(url.protocol) || !url.hostname) {
    throw new LinieError(`"${address}" is not the address of a website`);
  }
  if (url.username || url.password) {
    throw new LinieError('Leave the name and password out. Linie visits a site as a stranger.');
  }
  url.hash = '';
  return url;
}

function findLockfile(target: string): string {
  const path = resolve(target);
  const candidates = LOCKFILE_NAMES.includes(basename(path) as (typeof LOCKFILE_NAMES)[number])
    ? [path]
    : LOCKFILE_NAMES.map((name) => join(path, name));
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found) return realpathSync(found);
  throw new LinieError(
    `There is no lockfile in ${path}. Linie needs one to know the exact versions. "npm install --package-lock-only --ignore-scripts" makes one without running anything.`,
  );
}

function resolveFile(file: string): string {
  const path = resolve(file);
  if (existsSync(path) && statSync(path).isFile()) return realpathSync(path);
  throw new LinieError(`There is no file ${path}`);
}

function resolveFolder(folder: string): string {
  try {
    const path = realpathSync(resolve(folder));
    if (statSync(path).isDirectory()) return path;
  } catch (error) {
    throw new LinieError(
      `Cannot open ${resolve(folder)} (${(error as NodeJS.ErrnoException).code})`,
    );
  }
  throw new LinieError(`${resolve(folder)} is not a folder`);
}

function isInside(parent: string, path: string): boolean {
  const fromParent = relative(parent, path);
  return !fromParent.startsWith('..') && !isAbsolute(fromParent);
}

function uniqueName(name: string, taken: ReadonlySet<string>): string {
  let candidate = name;
  for (let n = 2; taken.has(candidate); n++) candidate = `${name}-${n}`;
  return candidate;
}
