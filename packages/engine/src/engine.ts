import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { AiCommandLine, AiGezelLinkState, AiResult } from '@bendyline/gezel-app-kit';
import type { HostModelLibrary } from '@bendyline/gezel-app-kit/host';
import {
  type AiModel,
  type Allowance,
  type AllowanceScope,
  type Assessment,
  type Commit,
  type Corpus,
  type CorpusSource,
  type CorpusSummary,
  DEFAULT_IGNORE,
  DEFAULT_SETTINGS,
  type Dependencies,
  type Elsewhere,
  type FileChange,
  type FileDetails,
  type FileStage,
  type FileSummary,
  type FilledInList,
  type Finding,
  type GitHubRepository,
  INVESTIGATION_LIMITS,
  type Investigation,
  type InvestigationAbout,
  type InvestigationEvent,
  type InvestigationStart,
  type InvestigationSummary,
  type InvestigationTrace,
  type InvestigationTurn,
  LinieError,
  type Program,
  type PullRequestList,
  type Scan,
  type ScanProfile,
  type ScanResult,
  type ScannerId,
  type ScannerState,
  type SearchResults,
  type Settings,
  SettingsSchema,
  type Severity,
  type Snapshot,
  type Triage,
  WORK_LIST_LIMITS,
  type Wording,
  belongsTo,
  changeSettings,
  compareRemarks,
  describeSource,
  handedOut,
  isAboutCodeNow,
  isComparison,
  isGitsOwn,
  isPartOf,
  isThroughGezel,
  noStages,
  withoutGezel,
} from '@bendyline/linie';
import {
  ContentStore,
  type SnapshotOptions,
  type SnapshotOutcome,
  resolveLinieHome,
} from '@bendyline/linie-store';

import type { Given } from './ai/assess.ts';
import { fileReviewVersion } from './ai/file-review.ts';
import { createGezelPort } from './ai/gezel.ts';
import type { AiPort, AiRequest, PrepareOptions, TurnRequest } from './ai/port.ts';
import type { Reference } from './ai/reference.ts';
import type { KeptTurns } from './ai/research/turns.ts';
import { type Strategy, strategyFor } from './ai/strategy.ts';
import { decode } from './analyzers/analyze-content.ts';
import { isDocument } from './analyzers/document.ts';
import { hideSecrets } from './analyzers/secrets.ts';
import { ASSESSMENT_ANALYZERS, assessCorpus } from './assessment.ts';
import { contentOf, contentRequest } from './content.ts';
import { Documents } from './documents.ts';
import { describeFile, listFiles } from './files.ts';
import {
  BUILT_IN,
  FILE_REVIEW,
  type ReviewQuestion,
  collectFindings,
  compareFindings,
  packagesIn,
  stageOfTree,
} from './findings.ts';
import { commitBehind, firstHolding, lineIn } from './git/origin.ts';
import { GIT_PLACES } from './git/places.ts';
import { isGitName } from './git/source.ts';
import {
  type PickedFile,
  advanceTurn,
  askInInvestigation,
  attachFiles,
  detachFiles,
  investigationTrace,
  listInvestigations,
  readInvestigation,
  renameInvestigation,
  startInvestigation,
  tellReviewBusy,
} from './investigation.ts';
import { Downloader } from './net/downloader.ts';
import { artifactId } from './npm/collect.ts';
import { readPackageLists } from './npm/dependencies.ts';
import { LOCKFILE_NAMES, type LockedPackage, isPackageName, packageId } from './npm/lockfile.ts';
import { fetchPackage } from './npm/registry.ts';
import { Pictures } from './pictures.ts';
import { Programs } from './programs/programs.ts';
import { type RunProgram, runProgram } from './programs/run.ts';
import { RECHECK_ANALYZERS } from './recheck.ts';
import { TURN } from './research.ts';
import { type ReviewOptions, planReviews } from './review.ts';
import { type ScanOptions, runScan } from './scan.ts';
import {
  KNOWN_SCANNERS,
  type Sandbox,
  type Scanner,
  deleteScanner,
  installScanner,
  scannerAnalyzers,
  scannerDownload,
  scannerProblem,
  systemSandbox,
} from './scanners/index.ts';
import { search } from './search.ts';
import { proofInstructions } from './site/ownership.ts';
import {
  type CollectedWording,
  WORDING,
  addedByModel,
  addedRemarks,
  collectWording,
  currentUser,
  withAllowances,
} from './wording/collect.ts';
import { COMMIT_WORDING, messageRemarks } from './wording/messages.ts';
import { planPictureReview } from './wording/picture-review.ts';
import type { Identity } from './wording/private.ts';
import { planWordingReview } from './wording/review.ts';
import { PICTURE_REVIEW, WORDING_REVIEW } from './wording/reviewed.ts';
import { type WorkList, makeWorkList, readAnswers, withStandings } from './work-list.ts';

/** The longest private key in use fits in this many lines. */
const LINES_BEFORE_A_SECRET = 200;

/** Files that a model reads in a scan of the core. Enough for the hotspots of most projects. */
const CORE_FILES = 40;

/**
 * Where scans keep what they work out, and can work out again. What people did stays: what a
 * conversation found, and their decisions about findings. So does what is known about downloaded
 * npm packages.
 */
const SCAN_ANALYZERS = [
  BUILT_IN,
  GIT_PLACES,
  WORDING,
  COMMIT_WORDING,
  WORDING_REVIEW,
  PICTURE_REVIEW,
  ...KNOWN_SCANNERS.flatMap(({ id }) => scannerAnalyzers(id)),
  FILE_REVIEW,
  ...ASSESSMENT_ANALYZERS,
  ...RECHECK_ANALYZERS,
  TURN,
];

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
  /** The folder of the model engines that came with the app. Without it, Gezel downloads one. */
  nativeEngines?: string | undefined;
  /** How to reach the network. Tests give their own. */
  fetch?: typeof fetch | undefined;
  /** How to run `gh`. Tests give their own, as they do for the network. */
  run?: RunProgram | undefined;
  /** Where to find `gh` and `git`. Tests give their own. */
  findProgram?: ((program: Program) => string | null) | undefined;
  /** What confines the scanners of others. Tests give their own. */
  sandbox?: Sandbox | undefined;
  /** The scanners that a user can add. Tests give their own. */
  scanners?: readonly Scanner[] | undefined;
  /** Who uses this computer, for the wording check. Tests give their own. */
  user?: Pick<Identity, 'userName' | 'computerName'> | undefined;
  /** Makes questions to a model repeatable. Only the benchmark sets it. */
  seed?: number | undefined;
  /**
   * The security reference, for strategies and tools that use it. A function
   * is asked each time, so that a newer copy is used once it is installed.
   */
  reference?: Reference | null | (() => Reference | null) | undefined;
  /** Where finished turns with tools are kept. Defaults to the store; the benchmark keeps its own. */
  turns?: KeptTurns | undefined;
}

export interface EngineScanOptions extends Pick<ScanOptions, 'signal' | 'onProgress'> {
  profile?: ScanProfile | undefined;
  /**
   * Also check what a folder depends on, as deep as the folder itself. This asks npm and OSV about
   * its packages. Defaults to what the profile says, which is only true for `full`.
   */
  dependencies?: boolean | undefined;
  /** Defaults to the model in the settings. */
  model?: string | undefined;
  /** Stop reviewing after this long. The next scan continues. */
  minutes?: number | undefined;
  /** How to question the model, if not as suits it. Only experiments and the benchmark set it. */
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
  /** A person agreed to send files to this model, although it is not on this computer. */
  mayLeave?: boolean | undefined;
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

export interface EngineAssessOptions extends Omit<EngineScanOptions, 'profile' | 'minutes'> {
  /**
   * Steps to start from instead of asking a model, such as an architecture that a person wrote
   * down. Only the benchmark hands any yet.
   */
  given?: Given | undefined;
}

export interface InvestigateOptions {
  /** Defaults to the model in the settings. */
  model?: string | undefined;
  /** Ids of the attachments sent with the message. */
  attachments?: readonly string[] | undefined;
  signal?: AbortSignal | undefined;
  onEvent?: ((event: InvestigationEvent) => void) | undefined;
}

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
  /** `gh` and `git`, which run only once the user allowed them. */
  readonly programs: Programs;
  readonly usage: AiUsage = {
    questions: 0,
    turns: 0,
    promptTokens: 0,
    answerTokens: 0,
    seconds: 0,
  };
  #library: HostModelLibrary | null = null;
  readonly #sandbox: Sandbox;
  readonly #documents = new Documents();
  readonly #pictures = new Pictures();
  readonly #scanners: readonly Scanner[];
  readonly #seed: number | undefined;
  readonly #reference: () => Reference | null;
  readonly #turns: KeptTurns | undefined;
  /** The last result of each corpus, which takes a moment to put together. */
  readonly #results = new Map<
    string,
    { version: string; result: Omit<ScanResult, 'dependencies' | 'git'> }
  >();
  /** What the last scan of a corpus asked, when it was told which model to use, or how to ask it. */
  readonly #asked = new Map<string, ReviewQuestion>();
  readonly #user: Pick<Identity, 'userName' | 'computerName'>;
  /** The same for the wording check, before what the user said is OK. */
  readonly #wordings = new Map<
    string,
    { version: string; found: FoundWording; added: string[] | null }
  >();
  /** Conversations answering now, by investigation. Reviews ask nothing new meanwhile. */
  readonly #chats = new Map<string, Chat>();
  #chatsDone: PromiseWithResolvers<void> | null = null;
  /** Questions of reviews that wait for a conversation. */
  #waiting = 0;
  /** Questions of reviews that a model answers now, by model. A conversation waits behind them. */
  readonly #reviewQuestions = new Map<
    string,
    { count: number; answered: PromiseWithResolvers<void> }
  >();

  constructor(options: EngineOptions = {}) {
    this.home = options.home ?? resolveLinieHome();
    this.store = new ContentStore(this.home);
    this.ai =
      options.ai ??
      createGezelPort(this.home, {
        usesGezel: () => this.settings.useGezel,
        nativeEngines: options.nativeEngines,
      });
    this.downloader = new Downloader(this.home, options.fetch);
    this.programs = new Programs({
      home: this.home,
      settings: () => this.settings,
      run: options.run ?? runProgram,
      log: (entry) => this.downloader.note(entry),
      find: options.findProgram,
    });
    this.#sandbox = options.sandbox ?? systemSandbox;
    this.#scanners = options.scanners ?? KNOWN_SCANNERS;
    this.#user = options.user ?? currentUser();
    this.#seed = options.seed;
    const reference = options.reference ?? null;
    this.#reference = typeof reference === 'function' ? reference : () => reference;
    this.#turns = options.turns;
  }

  async close(): Promise<void> {
    this.#library?.close();
    this.store.close();
    await this.#documents.close();
    await this.#pictures.close();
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

  /**
   * Find or add the changes that one branch makes compared with another. Takes a project or a
   * folder. Without a head, the branch checked out; without a base, the one Linie would choose.
   */
  gitRange(nameOrFolder: string, base?: string | null, head?: string | null): Corpus {
    const { path, name } = this.#folderOf(nameOrFolder);
    const state = this.programs.gitState(path);
    if (!state) throw new LinieError(`${path} is not in a git repository`);
    if (state.problem) throw new LinieError(state.problem);
    const to = head ?? state.branch ?? state.head;
    const from = base ?? state.base;
    if (!to) throw new LinieError(`${name} has no commit yet`);
    if (!from) throw new LinieError('Linie found no branch to compare with. Name one.');
    for (const item of [from, to]) {
      if (!isGitName(item))
        throw new LinieError(`"${item}" is not the name of a branch, tag or commit`);
    }
    const source = { kind: 'git-range', path, base: from, head: to } as const;
    return this.#find(source) ?? this.#add(source, `${name} ${to}`);
  }

  /** Find or add what is not committed yet in the repository of a project or folder, or only what is staged. */
  gitWork(nameOrFolder: string, staged: boolean): Corpus {
    const { path, name } = this.#folderOf(nameOrFolder);
    if (!this.programs.gitState(path)) throw new LinieError(`${path} is not in a git repository`);
    const source = { kind: 'git-work', path, staged } as const;
    return (
      this.#find(source) ?? this.#add(source, `${name} ${staged ? 'staged' : 'not committed'}`)
    );
  }

  /** The open pull requests of the repository on GitHub that a project's remote names. Asks GitHub through gh. */
  async pullRequests(nameOrFolder: string): Promise<PullRequestList> {
    const repository = this.#githubOf(this.#folderOf(nameOrFolder).path);
    const github = this.programs.github();
    const account = await github.user(repository.host);
    return { repository, account, pullRequests: await github.pullRequests(repository) };
  }

  /** Find or add a pull request of the repository on GitHub that a project's remote names. Sends nothing yet. */
  pullRequest(nameOrFolder: string, number: number): Corpus {
    const { path, name } = this.#folderOf(nameOrFolder);
    if (!Number.isSafeInteger(number) || number < 1)
      throw new LinieError(`${number} is not a pull request`);
    const source = { kind: 'pull-request', path, ...this.#githubOf(path), number } as const;
    return this.#find(source) ?? this.#add(source, `${name} pull request ${number}`);
  }

  /**
   * The commit of a comparison that brought a finding, or null when Linie cannot tell, as for
   * work that is not committed. For a pull request, this asks GitHub through gh.
   */
  async commitBehind(nameOrId: string, fingerprint: string): Promise<Commit | null> {
    const corpus = this.corpus(nameOrId);
    const { findings, snapshot } = this.#result(corpus);
    const finding = findings.find((item) => item.fingerprint === fingerprint);
    if (!finding) throw new LinieError(`"${corpus.name}" has no finding ${fingerprint}`);
    const { source } = corpus;
    const hadLine = lineIn(this.store.getContent(finding.file), finding.line);
    // What was there before all of the commits came with none of them.
    const parent = snapshot.parentId === null ? null : this.store.getSnapshot(snapshot.parentId);
    const earlier = [...(parent ? this.store.listFiles(parent.root) : [])].find(
      ({ path }) => path === finding.path,
    );
    if (!hadLine || (earlier && hadLine(this.store.getContent(earlier.hash)))) return null;
    if (source.kind === 'git-range') {
      const repository = this.programs.openGit(source.path);
      try {
        const head = repository.resolve(source.head);
        const parted = repository.mergeBase(repository.resolve(source.base), head);
        if (!parted) return null;
        return await commitBehind(repository, { from: parted, to: head }, finding.path, hadLine);
      } finally {
        repository.close();
      }
    }
    if (source.kind !== 'pull-request') return null;
    const github = this.programs.github();
    const repository = { host: source.host, owner: source.owner, repo: source.repo };
    const commits = await github.commits(repository, source.number);
    return firstHolding(commits, async (commit) => {
      const file = await github.fileAt(repository, finding.path, commit.id);
      return file.kind === 'file' && hadLine(file.content);
    });
  }

  /** Where a program is, to show the user before they agree. Runs nothing. */
  findProgram(program: Program): string | null {
    return this.programs.find(program);
  }

  /**
   * Let Linie run a program from now on, for every project, until the user takes it back. Call
   * this only after a person agreed: in a dialog the page cannot draw or answer, or with a
   * command. For gh, says who it is signed in as on github.com.
   */
  async allowProgram(program: Program, path: string): Promise<string | null> {
    await this.programs.check(program, path);
    const consent = { path, since: Date.now() };
    this.settings =
      program === 'gh' ? { ...this.settings, github: consent } : { ...this.settings, git: consent };
    return program === 'gh' ? this.programs.github().user('github.com') : null;
  }

  /** Whether Linie keeps a pull request current: while gh may run, until it is closed. */
  followsPullRequest(nameOrId: string): boolean {
    const { source } = this.corpus(nameOrId);
    if (source.kind !== 'pull-request' || !this.settings.github) return false;
    return !this.programs.isClosed(source, source.number);
  }

  /** Run a program no more, until the user allows it again. */
  forgetProgram(program: Program): void {
    this.settings =
      program === 'gh' ? { ...this.settings, github: null } : { ...this.settings, git: null };
  }

  /** Every scanner of others that Linie knows, and how each one stands. Runs nothing. */
  scanners(): ScannerState[] {
    const added = this.settings.scanners;
    return this.#scanners.map((scanner) => {
      const { id, name, version, what, origin, license } = scanner;
      const since = added[id]?.since ?? null;
      const download = scannerDownload(scanner);
      return {
        id,
        name,
        version,
        what,
        origin,
        license,
        downloadBytes: download?.bytes ?? null,
        since,
        // One that was never added is not missing.
        problem: since === null && download ? null : scannerProblem(this.home, scanner),
      };
    });
  }

  /**
   * Download a scanner, and have it check every project from now on, until the user removes it.
   * Call this only after a person agreed: in a dialog the page cannot draw or answer, or with a
   * command.
   */
  async addScanner(id: ScannerId, signal?: AbortSignal): Promise<ScannerState> {
    const scanner = this.#scanner(id);
    if (scannerProblem(this.home, scanner)) {
      await installScanner(this.downloader, this.home, scanner, signal);
    }
    const { settings } = this;
    this.settings = {
      ...settings,
      scanners: { ...settings.scanners, [id]: { since: Date.now() } },
    };
    return this.scanners().find((state) => state.id === id) as ScannerState;
  }

  /** Use a scanner no more, and delete it. What it found is not shown any longer. */
  async removeScanner(id: ScannerId): Promise<void> {
    const { [id]: _, ...scanners } = this.settings.scanners;
    this.settings = { ...this.settings, scanners };
    await deleteScanner(this.home, this.#scanner(id));
  }

  #scanner(id: ScannerId): Scanner {
    const scanner = this.#scanners.find((candidate) => candidate.id === id);
    if (!scanner) throw new LinieError(`Linie knows no scanner "${id}"`);
    return scanner;
  }

  /** The scanners that the user added. */
  #addedScanners(): Scanner[] {
    const added = this.settings.scanners;
    return this.#scanners.filter(({ id }) => added[id]);
  }

  /** The folder of a project, or a folder by its path. */
  #folderOf(nameOrFolder: string): { path: string; name: string } {
    const known = this.store.findCorpus(nameOrFolder);
    if (known?.source.kind === 'folder') return { path: known.source.path, name: known.name };
    if (known) throw new LinieError(`"${known.name}" is not a folder`);
    const path = resolveFolder(nameOrFolder);
    const project = this.#find({ kind: 'folder', path });
    return { path, name: project?.name ?? (basename(path) || path) };
  }

  #githubOf(path: string): GitHubRepository {
    const github = this.programs.gitState(path)?.github;
    if (!github) throw new LinieError(`${path} has no remote on GitHub`);
    return github;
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

  /** Stop keeping track of a corpus, and of its parts. Its files are not touched. */
  remove(nameOrId: string): Corpus {
    const corpus = this.corpus(nameOrId);
    for (const part of this.partsOf(corpus)) this.store.removeCorpus(part.id);
    this.store.removeCorpus(corpus.id);
    return corpus;
  }

  /** What a project depends on, and its comparisons. */
  partsOf(project: Corpus): Corpus[] {
    return this.store.listCorpora().filter((corpus) => isPartOf(corpus, project));
  }

  /** Keep which kind of scan the user chose for a corpus, to offer it first next time. */
  rememberScan(nameOrId: string, profile: ScanProfile): void {
    this.store.changeCorpusSettings(this.corpus(nameOrId).id, { scan: profile });
  }

  /**
   * Forget what scans worked out about the files of a corpus, now and in its history, so that the
   * next scan starts from nothing. Results belong to content, so other corpora with the same files
   * lose them too. Refused while a scan of the corpus runs.
   */
  discardResults(nameOrId: string): void {
    this.store.discardResults(this.corpus(nameOrId).id, SCAN_ANALYZERS);
    this.#results.clear();
    this.#wordings.clear();
  }

  /** The corpus with what a project depends on, once Linie was asked to check that. */
  dependenciesOf(project: Corpus): Corpus | undefined {
    return this.store.listCorpora().find((corpus) => belongsTo(corpus, project));
  }

  /** Whether a project now depends on other packages than the ones Linie last checked for it. */
  haveDependenciesChanged(nameOrId: string): boolean {
    const project = this.corpus(nameOrId);
    const snapshot = this.store.latestSnapshot(project.id);
    const corpus = this.dependenciesOf(project);
    const last = corpus && this.store.latestScan(corpus.id);
    // Without a network every attempt fails, so make one for each change and no more.
    if (!snapshot || !last || last.startedAt > snapshot.createdAt) return false;
    const checked = this.store.latestSnapshot(corpus.id);
    if (!checked) return true;
    const before = new Set(packagesIn(this.store, checked.root).map(({ id }) => id));
    const { packages } = readPackageLists(this.store, project, snapshot);
    return packages.length !== before.size || packages.some((item) => !before.has(packageId(item)));
  }

  /**
   * Record the corpus as it is now and check everything that is new. With its dependencies, the
   * quick checks of everything come first, because they say the most for the time they take.
   */
  async scan(nameOrId: string, options: EngineScanOptions = {}): Promise<Scan> {
    const project = this.corpus(nameOrId);
    const { profile = 'light', minutes, onProgress } = options;
    const { dependencies: isWhole = profile === 'full' } = options;
    if (!isWhole || project.source.kind !== 'folder') return this.#scanOne(project, options);

    const deadline = Date.now() + (minutes ?? Number.POSITIVE_INFINITY) * 60_000;
    const forDependencies: EngineScanOptions = {
      ...options,
      onProgress: (progress) => onProgress?.({ ...progress, part: 'dependencies' }),
    };
    // Say at once that no model can be used, and not after all the downloads.
    if (profile !== 'light') await this.#reviewOptions(profile, options);
    let scan = await this.#scanOne(project, { ...options, profile: 'light' });
    const dependencies = this.dependenciesOf(project) ?? this.#addDependencies(project);
    if (!dependencies) return profile === 'light' ? scan : this.#scanOne(project, options);
    let problem: unknown = null;
    try {
      await this.#scanOne(dependencies, { ...forDependencies, profile: 'light' });
    } catch (error) {
      options.signal?.throwIfAborted();
      // Without a network, the project itself can still be reviewed.
      problem = error;
    }
    if (profile !== 'light') {
      scan = await this.#scanOne(project, options);
      const left = minutes && (deadline - Date.now()) / 60_000;
      if (!problem && (left === undefined || left > 0)) {
        await this.#scanOne(dependencies, { ...forDependencies, minutes: left });
      }
    }
    if (problem) throw problem;
    return scan;
  }

  /** Start keeping track of what a project depends on, or do nothing when it names no packages. */
  #addDependencies(project: Corpus): Corpus | undefined {
    const { packages } = readPackageLists(this.store, project, this.#snapshot(project));
    if (packages.length === 0 || project.source.kind !== 'folder') return undefined;
    const { path } = project.source;
    return this.#add({ kind: 'dependencies', path }, `${project.name} dependencies`);
  }

  async #scanOne(corpus: Corpus, options: EngineScanOptions): Promise<Scan> {
    if (corpus.source.kind === 'folder') resolveFolder(corpus.source.path);
    const { profile = 'light', signal, onProgress } = options;
    const review = profile === 'light' ? undefined : await this.#reviewOptions(profile, options);
    if (review && (options.model || options.strategy)) {
      const { model, strategy, reference } = review;
      this.#asked.set(corpus.id, { model, version: fileReviewVersion(strategy, reference) });
    } else if (review) this.#asked.delete(corpus.id);
    return runScan(this.store, corpus, {
      home: this.home,
      profile,
      signal,
      onProgress,
      review,
      question: this.#question(corpus),
      downloader: this.downloader,
      programs: this.programs,
      scanners: { scanners: this.#addedScanners(), sandbox: this.#sandbox },
      documents: this.#documents,
      wording: this.settings.checkWording ? this.#identity() : undefined,
      reviewWording: this.settings.reviewWording,
      pictures: this.settings.reviewPictures ? this.#pictures : undefined,
    });
  }

  /**
   * Have a model look at a project as a whole. It builds on file reviews, so it
   * knows more after a deep scan. Unchanged questions are not asked again.
   */
  async assess(nameOrId: string, options: EngineAssessOptions = {}): Promise<Assessment> {
    const corpus = this.corpus(nameOrId);
    const snapshot = this.#snapshot(corpus);
    const review = await this.#reviewOptions('project', options);
    const { signal, onProgress, given } = options;
    return assessCorpus(this.store, corpus, snapshot, {
      ...review,
      signal,
      onProgress,
      given,
      findings: this.#result(corpus).findings,
      turns: this.#turns,
      documents: this.#documents,
    });
  }

  /** Make a model ready, downloading what is missing. */
  async prepareModel(id: string, options: PrepareOptions = {}): Promise<void> {
    let noted = false;
    await this.ai.prepareModel(id, {
      ...options,
      onProgress: (progress) => {
        if (!noted && progress.percent !== null) {
          noted = true;
          this.#noteDownload(id);
        }
        options.onProgress?.(progress);
      },
    });
  }

  /** Gezel connects, so Linie only notes it. */
  #noteDownload(modelId: string): void {
    this.downloader.note({
      method: 'GET',
      url: 'through Gezel',
      why: `Download what ${modelId} needs`,
      result: 'see the gezel folder',
      bytes: 0,
    });
  }

  /** The models a person can use, add and remove. Null where models are not managed here. */
  get library(): HostModelLibrary | null {
    this.#library ??=
      this.ai.library?.({
        onStart: ({ id }) => this.#noteDownload(id),
        // Whoever adds a first model wants to use it. After that, they choose.
        onReady: ({ id, label, runsOn }) => {
          // One elsewhere is never chosen without asking, not even when it is the only one.
          if (this.settings.model !== null || runsOn !== 'this-computer') return;
          this.settings = changeSettings(this.settings, { model: id, modelName: label });
        },
      }) ?? null;
    return this.#library;
  }

  /** How the user's own Gezel stands. Looks for it again if they want it used, and asks them nothing. */
  async gezelState(): Promise<AiGezelLinkState> {
    const { gezel } = this.ai;
    return gezel && this.settings.useGezel ? gezel.resume() : { status: 'off' };
  }

  /**
   * Use the user's own Gezel from now on, whenever it is open. Gezel asks them to approve that, so
   * this can take minutes, and stays on if Gezel is not there now.
   */
  async connectGezel(): Promise<AiGezelLinkState> {
    const { gezel } = this.ai;
    if (!gezel) throw new LinieError('Linie cannot use Gezel here');
    this.settings = { ...this.settings, useGezel: true };
    const state = await gezel.connect();
    this.downloader.note({
      method: 'CONNECT',
      url: 'Gezel on this computer',
      why: 'Use the models in Gezel',
      result: state.status === 'connected' ? 'connected' : 'not connected',
      bytes: 0,
    });
    return state;
  }

  /** Give Gezel its permission back. If one of its models was chosen, none is chosen then. */
  async disconnectGezel(): Promise<void> {
    this.settings = withoutGezel(this.settings);
    await this.ai.gezel?.disconnect();
  }

  /** The command lines of AI companies, and their models that can be added. This starts them. */
  async lookForCommandLines(): Promise<readonly AiCommandLine[]> {
    return answered(await this.#commandLines().look());
  }

  /** Add a model such as `codex-cli:gpt-6`. It answers a short question first, and is not chosen. */
  async addFromCommandLine(id: string): Promise<void> {
    const [commandLine = '', ...model] = id.split(':');
    answered(await this.#commandLines().add(commandLine, model.join(':')));
  }

  #commandLines() {
    const { commandLines } = this.library ?? {};
    if (!commandLines) throw new LinieError('Command lines cannot be used here');
    return commandLines;
  }

  /** Delete a model's files. If it was the chosen one, none is chosen then. */
  async removeModel(id: string): Promise<void> {
    if (!this.library) throw new LinieError('Models cannot be removed here');
    answered(await this.library.remove(id));
    if (this.settings.model === id) this.settings = changeSettings(this.settings, { model: null });
  }

  /**
   * Make this computer ready to review with a model: Gezel's engine for it, the
   * model, and a test question. What is already here is kept, so it is cheap to
   * run again. The model becomes the chosen one only once all of that worked.
   */
  async setUpModel(options: SetUpModelOptions = {}): Promise<ModelSetUp> {
    const { signal, onProgress, check = true } = options;
    const model = chooseModel(await this.ai.listModels(), options.model ?? this.settings.model);
    const { elsewhere = null } = model;
    if (elsewhere && !options.mayLeave) throw new LinieError(leavesComputer(model, elsewhere));
    // Even with the weights here, the engine that runs them may not be.
    await this.prepareModel(model.id, { signal, onProgress });
    let checkSeconds: number | null = null;
    if (check) {
      options.onCheck?.(model);
      const started = performance.now();
      const reply = await this.#ask({ ...CHECK_QUESTION, model: model.id, signal }, elsewhere);
      if (!reply.text.trim()) throw new LinieError(`${model.name} is here, but gave no answer`);
      checkSeconds = (performance.now() - started) / 1000;
    }
    const changes = { model: model.id, modelName: model.name };
    this.settings = {
      ...changeSettings(this.settings, elsewhere ? { ...changes, reviewWhen: 'never' } : changes),
      elsewhere,
    };
    return { model, downloaded: !model.installed, checkSeconds };
  }

  /** Whether the chosen model can read files now. One in the user's Gezel cannot while Gezel is closed. */
  async isModelThere(): Promise<boolean> {
    const { model, useGezel } = this.settings;
    if (!model || !isThroughGezel(model)) return model !== null;
    if (!useGezel || (await this.gezelState()).status !== 'connected') return false;
    return (await this.ai.listModels()).some(({ id }) => id === model);
  }

  /**
   * What a model is asked about the files of a corpus now. An answer to anything else is out of date,
   * and its file is read again. Null when no model is chosen.
   */
  #question(corpus: Corpus): ReviewQuestion | null {
    const asked = this.#asked.get(corpus.id);
    const { model } = this.settings;
    if (asked || !model) return asked ?? null;
    const strategy = strategyFor(model);
    const reference = strategy.reference === 'none' ? null : this.#reference();
    return { model, version: fileReviewVersion(strategy, reference) };
  }

  /** Files the chosen model has not read yet. Ones it could not answer for do not count. */
  filesToReview(nameOrId: string): number {
    const { model } = this.settings;
    const corpus = this.corpus(nameOrId);
    const snapshot = this.store.latestSnapshot(corpus.id);
    if (!model || !snapshot) return 0;
    const isLeft = ({ failedBefore }: { failedBefore: boolean }) => !failedBefore;
    const { jobs } = planReviews(this.store, corpus, snapshot, { model });
    const { checkWording, reviewWording, reviewPictures } = this.settings;
    const wording =
      checkWording && reviewWording
        ? planWordingReview(this.store, corpus, snapshot, this.#identity(), { model }).jobs
        : [];
    const pictures =
      checkWording && reviewPictures
        ? planPictureReview(this.store, corpus, snapshot, this.#identity(), { model }).jobs
        : [];
    return [jobs, wording, pictures].reduce((sum, left) => sum + left.filter(isLeft).length, 0);
  }

  async #reviewOptions(profile: ScanProfile, options: EngineScanOptions): Promise<ReviewOptions> {
    const model = await this.#readyModel(options.model, options.signal);
    const { strategy = strategyFor(model.id) } = options;
    const reference = this.#reference();
    if (strategy.reference !== 'none' && !reference) {
      throw new LinieError('This strategy needs the security reference, which is not here');
    }
    const { elsewhere = null } = model;
    // One elsewhere answers with text only (decision 0012).
    const runTurn = elsewhere ? undefined : this.ai.runTurn?.bind(this.ai);
    const { runTurn: _, ...ai } = this.ai;
    return {
      ai: {
        ...ai,
        complete: (request) => this.#ask(request, elsewhere),
        ...(runTurn ? { runTurn: (request: TurnRequest) => this.#turn(runTurn, request) } : {}),
      },
      model: model.id,
      maxFiles: profile === 'core' ? CORE_FILES : undefined,
      minutes: options.minutes,
      strategy,
      reference,
      seed: this.#seed,
      redact: elsewhere ? hideSecrets : undefined,
      seesPictures: !elsewhere && model.seesPictures === true,
    };
  }

  /**
   * The model asked for, or the chosen one, once it is here and its engine is ready. One that has
   * to use tools cannot be elsewhere, because those get text and nothing else (decision 0012).
   */
  async #readyModel(
    wanted: string | undefined,
    signal: AbortSignal | undefined,
    needsTools = false,
  ): Promise<AiModel> {
    const model = wanted ?? this.settings.model;
    if (!model) {
      throw new LinieError('Choose a model first. Get one ready with: linie init');
    }
    const known = (await this.ai.listModels()).find(({ id }) => id === model);
    if (!known) throw new LinieError(await this.#whyMissing(model));
    const { elsewhere = null } = known;
    if (needsTools && (elsewhere || known.toolTurns === false)) {
      throw new LinieError(
        `${known.name} cannot use tools, so it cannot look into a project. Choose another model.`,
      );
    }
    // What the user agreed to holds for the model that they chose and who gets the files, and for no other.
    const agreed = this.settings.model === model ? this.settings.elsewhere : null;
    if (elsewhere && agreed?.who !== elsewhere.who) {
      throw new LinieError(leavesComputer(known, elsewhere));
    }
    if (!known.installed) {
      throw new LinieError(`Download the model first: linie init --model ${known.id}`);
    }
    // After an update, Gezel may first need a newer engine for a model that is here.
    await this.prepareModel(known.id, { signal });
    return known;
  }

  /** No other model takes its place: which one reads files is for the user to choose (decision 0017). */
  async #whyMissing(id: string): Promise<string> {
    if (!isThroughGezel(id)) return `There is no model "${id}"`;
    const { model, modelName, useGezel } = this.settings;
    const name = (id === model && modelName) || id;
    if (!useGezel)
      return `${name} is in Gezel, which Linie does not use. Connect it in the settings.`;
    if ((await this.gezelState()).status === 'connected')
      return `Gezel does not offer ${name} any more. Choose another model.`;
    return `${name} is in Gezel, which Linie cannot reach now. Open Gezel, or choose a model on this computer.`;
  }

  /**
   * A person waiting for an answer comes first. A review asks nothing new
   * while a conversation answers; questions already asked finish.
   */
  async #yieldToChats(signal: AbortSignal | undefined): Promise<void> {
    if (this.#chats.size === 0) return;
    this.#waiting += 1;
    try {
      while (this.#chats.size > 0 && !signal?.aborted) {
        this.#chatsDone ??= Promise.withResolvers<void>();
        const stopped = signal
          ? new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            )
          : null;
        await (stopped
          ? Promise.race([this.#chatsDone.promise, stopped])
          : this.#chatsDone.promise);
      }
    } finally {
      this.#waiting -= 1;
    }
  }

  /** Whether a review waits for a conversation to answer. */
  get reviewWaiting(): boolean {
    return this.#waiting > 0;
  }

  /** Every question to a model goes through here, so nothing leaves without its line in the log. */
  async #askElsewhere(request: AiRequest, { who }: Elsewhere) {
    // Nothing can be hidden in a picture (decision 0020).
    if (request.pictures?.length) throw new LinieError('No picture goes to a model elsewhere');
    const prompt = hideSecrets(request.prompt);
    const note = (result: string) =>
      this.downloader.note({
        method: 'ASK',
        url: `${who}, ${request.model}`,
        why: 'Have a model read text from your files',
        result,
        bytes: Buffer.byteLength(prompt),
      });
    try {
      const reply = await this.ai.complete({ ...request, prompt });
      note('answered');
      return reply;
    } catch (error) {
      note((error as Error).message);
      throw error;
    }
  }

  async #ask(request: AiRequest, elsewhere: Elsewhere | null = null, isChat = false) {
    if (!isChat) await this.#yieldToChats(request.signal);
    const answered = isChat ? null : this.#reviewAsks(request.model);
    const started = performance.now();
    this.usage.questions += 1;
    try {
      const reply = await (elsewhere
        ? this.#askElsewhere(request, elsewhere)
        : this.ai.complete(request));
      this.usage.promptTokens += reply.tokens?.prompt ?? 0;
      this.usage.answerTokens += reply.tokens?.answer ?? 0;
      return reply;
    } finally {
      answered?.();
      this.usage.seconds += (performance.now() - started) / 1000;
    }
  }

  async #turn(runTurn: NonNullable<AiPort['runTurn']>, request: TurnRequest, isChat = false) {
    if (!isChat) await this.#yieldToChats(request.signal);
    const answered = isChat ? null : this.#reviewAsks(request.model);
    const started = performance.now();
    this.usage.questions += 1;
    this.usage.turns += 1;
    try {
      const reply = await runTurn(request);
      this.usage.promptTokens += reply.tokens?.prompt ?? 0;
      this.usage.answerTokens += reply.tokens?.answer ?? 0;
      return reply;
    } finally {
      answered?.();
      this.usage.seconds += (performance.now() - started) / 1000;
    }
  }

  /** Count a review's question while a model answers it. Call what this returns once it is answered. */
  #reviewAsks(model: string): () => void {
    const entry = this.#reviewQuestions.get(model) ?? {
      count: 0,
      answered: Promise.withResolvers<void>(),
    };
    this.#reviewQuestions.set(model, entry);
    entry.count += 1;
    return () => {
      entry.count -= 1;
      if (entry.count > 0) return;
      this.#reviewQuestions.delete(model);
      entry.answered.resolve();
    };
  }

  /** The conversations about a project, the latest first. */
  investigations(nameOrId: string): InvestigationSummary[] {
    return listInvestigations(this.store, this.corpus(nameOrId).id);
  }

  /** One conversation with all its turns. One that is answering has the answer so far. */
  investigation(id: string): Investigation {
    const live = this.#chats.get(id)?.live ?? null;
    const investigation = readInvestigation(this.store, id, (turnId) => live?.id === turnId);
    if (!live) return investigation;
    const turns = investigation.turns.map((turn) => (turn.id === live.id ? live : turn));
    return { ...investigation, turns };
  }

  /** Start a conversation about a project, or about one of its findings or files. */
  startInvestigation(nameOrId: string, about: InvestigationStart | null = null): Investigation {
    const corpus = this.corpus(nameOrId);
    const snapshot = this.#snapshot(corpus);
    let topic: InvestigationAbout | null = null;
    if (about && 'finding' in about) {
      const finding = this.#result(corpus).findings.find(
        ({ fingerprint }) => fingerprint === about.finding,
      );
      if (!finding) throw new LinieError(`"${corpus.name}" has no finding ${about.finding}`);
      const { fingerprint, path, line, title } = finding;
      topic = { kind: 'finding', fingerprint, path, line, title };
    } else if (about) {
      const known = [...this.store.listFiles(snapshot.root)].some(
        ({ path, kind }) => kind === 'file' && path === about.path,
      );
      if (!known) throw new LinieError(`"${corpus.name}" has no file ${about.path}`);
      topic = { kind: 'file', path: about.path };
    }
    if (topic) refuseGitsOwn(corpus, topic);
    return startInvestigation(this.store, corpus, topic);
  }

  renameInvestigation(id: string, title: string): Investigation {
    return renameInvestigation(this.store, id, title);
  }

  /** Delete a conversation and the files only it had. One that is answering stops first. */
  removeInvestigation(id: string): void {
    this.investigation(id);
    this.#chats.get(id)?.controller.abort();
    this.store.removeInvestigation(id);
  }

  /**
   * Attach files on this computer to a conversation. Each path is checked
   * again here, whoever sent it. Returns each file, attached or refused.
   */
  attach(id: string, paths: readonly string[]): ReturnType<typeof attachFiles> {
    const picked = paths.map((given): PickedFile => {
      const path = resolveFile(given);
      const bytes = statSync(path).size;
      if (bytes > INVESTIGATION_LIMITS.totalBytes) {
        const most = Math.round(INVESTIGATION_LIMITS.totalBytes / 1024 / 1024);
        return {
          name: basename(path),
          content: null,
          bytes,
          refused: `It is larger than ${most} MB.`,
        };
      }
      return { name: basename(path), content: readFileSync(path) };
    });
    return attachFiles(this.store, id, picked);
  }

  detach(id: string, attachmentIds: readonly string[]): void {
    detachFiles(this.store, id, attachmentIds);
  }

  /**
   * Ask in a conversation. The model reads the project and the attached files
   * with Linie's tools, and answers. A problem it logs that holds up to a
   * second look is added to the findings.
   */
  async investigate(
    id: string,
    question: string,
    options: InvestigateOptions = {},
  ): Promise<InvestigationTurn> {
    const { corpusId, about } = readInvestigation(this.store, id);
    if (about) refuseGitsOwn(this.corpus(corpusId), about);
    if (this.#chats.has(id)) {
      throw new LinieError('This investigation is still answering. Wait for it, or stop it.');
    }
    const controller = new AbortController();
    const chat: Chat = { live: null, controller };
    this.#chats.set(id, chat);
    try {
      const corpus = this.corpus(corpusId);
      const snapshot = this.#snapshot(corpus);
      const signal = options.signal
        ? AbortSignal.any([options.signal, controller.signal])
        : controller.signal;
      const model = await this.#readyModel(options.model, signal, true);
      const runTurn = this.ai.runTurn?.bind(this.ai);
      if (!runTurn)
        throw new LinieError('This way of reaching models cannot run turns with tools.');
      // Reviews ask nothing new now. What they asked already, the model answers first.
      const tell = tellReviewBusy((event) => {
        if (event.type === 'turn') chat.live = event.turn;
        else if (chat.live) chat.live = advanceTurn(chat.live, event);
        options.onEvent?.(event);
      }, this.#reviewQuestions.get(model.id)?.answered.promise ?? null);
      return await askInInvestigation(this.store, corpus, snapshot, id, {
        question,
        attachments: options.attachments,
        model: model.id,
        reference: this.#reference(),
        signal,
        ai: {
          ...this.ai,
          complete: (request) => this.#ask(request, null, true),
          runTurn: (request) => this.#turn(runTurn, request, true),
        },
        findings: () => this.#result(corpus).findings,
        documents: this.#documents,
        onEvent: tell,
      });
    } finally {
      this.#chats.delete(id);
      if (this.#chats.size === 0) {
        this.#chatsDone?.resolve();
        this.#chatsDone = null;
      }
    }
  }

  /** Stop the answer a conversation is giving. What was said so far stays. */
  stopInvestigation(id: string): boolean {
    const chat = this.#chats.get(id);
    chat?.controller.abort();
    return chat !== undefined;
  }

  /** Whether a conversation is answering now. */
  isAnswering(id: string): boolean {
    return this.#chats.has(id);
  }

  /** Every tool call of a conversation, for whoever studies how the tools were used. */
  investigationTrace(id: string): InvestigationTrace {
    return investigationTrace(this.investigation(id));
  }

  /** Every file in the latest snapshot and how its checks went. */
  files(nameOrId: string): FileSummary[] {
    const corpus = this.corpus(nameOrId);
    return listFiles(this.store, corpus.source, this.#snapshot(corpus), this.#question(corpus));
  }

  /** Projects, open findings and files that contain every word of the text. */
  search(text: string): SearchResults {
    const all = this.store.listCorpora().map((corpus) => {
      const snapshot = this.store.latestSnapshot(corpus.id);
      return {
        corpus,
        findings: snapshot ? this.#result(corpus).findings : [],
        files: snapshot ? this.store.listFiles(snapshot.root) : [],
      };
    });
    return search(all, text);
  }

  /** One file of the latest snapshot with its content, or null when it has no such file. */
  async file(nameOrId: string, path: string): Promise<FileDetails | null> {
    const corpus = this.corpus(nameOrId);
    return describeFile(this.store, corpus, this.#snapshot(corpus), path, this.#documents);
  }

  /** What is known about a snapshot, by default the latest. */
  result(nameOrId: string, snapshotId?: number): ScanResult {
    const corpus = this.corpus(nameOrId);
    const result = this.#result(corpus, snapshotId);
    const { source } = corpus;
    return {
      ...result,
      dependencies: this.#dependencies(corpus, result.snapshot),
      git: source.kind === 'folder' ? this.programs.gitState(source.path) : null,
    };
  }

  /** The packages that a folder installs, and what is known about them. Asks nobody. */
  #dependencies(project: Corpus, snapshot: Snapshot): Dependencies | null {
    if (project.source.kind !== 'folder') return null;
    const { packages, unread } = readPackageLists(this.store, project, snapshot);
    if (packages.length === 0 && unread.length === 0) return null;
    const corpus = this.dependenciesOf(project);
    const last = corpus && this.store.latestSnapshot(corpus.id);
    const health = (last && this.#result(corpus).packages) ?? [];
    const checked = new Map(health.map((item) => [packageId(item), item]));
    const stages = noStages();
    const question = this.#question(corpus ?? project);
    for (const item of packages) {
      stages[checked.get(packageId(item))?.stage ?? this.#stageOf(item, question)] += 1;
    }
    const wanted = new Set(packages.map(packageId));
    return {
      corpusId: corpus?.id ?? null,
      checkedAt: last?.checkedAt ?? null,
      stages,
      packages: last ? health.filter((item) => wanted.has(packageId(item))) : null,
      unread,
    };
  }

  /** How far Linie got with a package when it looked at it for another project. */
  #stageOf(item: LockedPackage, question: ReviewQuestion | null): FileStage {
    if (item.elsewhere) return 'failed';
    const tree =
      item.integrity && this.store.knownTree(artifactId(packageId(item), item.integrity));
    return tree ? stageOfTree(this.store, tree, question) : 'pending';
  }

  /** The same without its dependencies, which take longer to look up. */
  #result(corpus: Corpus, snapshotId?: number): Omit<ScanResult, 'dependencies' | 'git'> {
    const snapshot = this.#snapshot(corpus, snapshotId);
    const scanners = this.#addedScanners();
    const added = scanners.map(({ id }) => id).join();
    const question = this.#question(corpus);
    const asked = question && `${question.version} ${question.model}`;
    const version = `${snapshot.id} ${this.store.findingsVersion(corpus.id)} ${added} ${asked}`;
    const cached = this.#results.get(corpus.id);
    if (cached?.version === version) return { ...cached.result, corpus, snapshot };

    const parent = snapshot.parentId === null ? null : this.store.getSnapshot(snapshot.parentId);
    const collected = collectFindings(this.store, corpus.source, snapshot, scanners, question);
    const answers = this.store.listAnswers(corpus.id);
    const result = {
      corpus,
      snapshot,
      ...collected,
      changes: parent && compareFindings(this.store, corpus.source, parent, snapshot, scanners),
      answers: withStandings(this.store, corpus, snapshot, collected.findings, scanners, answers),
    };
    this.#results.set(corpus.id, { version, result });
    return result;
  }

  /**
   * How every corpus stands, for an overview. Work runs when its caller awaits it, so only that
   * caller can fill in `progress`.
   */
  summaries(): CorpusSummary[] {
    return this.store.listCorpora().map((corpus) => {
      const open: Record<Severity, number> = { info: 0, low: 0, medium: 0, high: 0, critical: 0 };
      const scan = this.store.latestScan(corpus.id);
      const progress = null;
      if (!this.store.latestSnapshot(corpus.id)) {
        return { corpus, files: null, checkedAt: null, scan, open, unchecked: 0, progress };
      }
      const { snapshot, coverage, findings } = this.#result(corpus);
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
        progress,
      };
    });
  }

  /**
   * The lines around a finding, with secrets hidden, or null when the file is no longer what was
   * scanned.
   */
  async codeAround(
    nameOrId: string,
    { path, file, line }: Pick<Finding, 'path' | 'file' | 'line'>,
    context: number,
  ): Promise<{ firstLine: number; text: string } | null> {
    try {
      const request = contentRequest(this.store, this.corpus(nameOrId), { path, hash: file });
      const content = contentOf(request);
      const text =
        content && isDocument(content)
          ? ((await this.#documents.read(request))?.text ?? decode(content))
          : content && decode(content);
      if (!text) return null;
      const first = Math.max(0, line - 1 - context);
      // A private key shows only by its first line, which can be a good way up.
      const start = Math.max(0, first - LINES_BEFORE_A_SECRET);
      const near = text.split('\n').slice(start, line + context);
      const lines = hideSecrets(near.join('\n'))
        .split('\n')
        .slice(first - start);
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
    const corpus = this.corpus(nameOrId);
    const { findings } = this.#result(corpus);
    if (!findings.some((finding) => finding.fingerprint === fingerprint)) {
      throw new LinieError(`"${corpus.name}" has no finding ${fingerprint}`);
    }
    this.store.setTriage(
      corpus.id,
      fingerprint,
      decision && { ...decision, decidedAt: Date.now() },
    );
  }

  /** What there is to do about the latest snapshot. It remembers nothing until `handOut`. */
  async workList(nameOrId: string): Promise<WorkList> {
    return (await this.#workList(this.corpus(nameOrId))).list;
  }

  /** The same, for somebody who will work on it, so that Linie knows it when it comes back. */
  async handOut(nameOrId: string): Promise<WorkList> {
    const corpus = this.corpus(nameOrId);
    const { list, findings } = await this.#workList(corpus);
    const { id, writtenAt } = list;
    this.store.putWorkList(corpus.id, { id, writtenAt, findings: findings.map(handedOut) });
    return list;
  }

  #workList(corpus: Corpus) {
    return makeWorkList(this.result(corpus.id), {
      now: Date.now(),
      codeAround: (finding, lines) => this.codeAround(corpus.id, finding, lines),
    });
  }

  /**
   * Read what somebody wrote in a work list, and compare it with the latest scan. The file is as
   * untrusted as what is in it. Keeps nothing.
   */
  readWorkList(nameOrId: string, file: string): FilledInList {
    const corpus = this.corpus(nameOrId);
    const path = resolve(file);
    const found = statSync(path, { throwIfNoEntry: false });
    if (!found?.isFile()) throw new LinieError(`There is no file ${path}`);
    if (found.size > WORK_LIST_LIMITS.fileBytes) throw new LinieError('This file is too large');
    const text = readFileSync(path, 'utf8');
    const { record, answers, open, problems } = readAnswers(text, (id) => {
      const known = this.store.getWorkList(id);
      if (!known) throw new LinieError('Linie did not write this work list, or no longer knows it');
      if (known.corpusId === corpus.id) return known;
      const other = this.store.listCorpora().find((item) => item.id === known.corpusId);
      throw new LinieError(`This work list is about "${other?.name}", not "${corpus.name}"`);
    });
    const { snapshot, findings } = this.#result(corpus);
    return {
      list: record.id,
      writtenAt: record.writtenAt,
      answers: withStandings(
        this.store,
        corpus,
        snapshot,
        findings,
        this.#addedScanners(),
        answers,
      ),
      open,
      problems,
    };
  }

  /**
   * Keep answers beside the findings they are about, once the user has seen them. An answer decides
   * nothing. `dismiss` holds the findings that the user agrees are not a problem, one by one.
   */
  keepAnswers(nameOrId: string, { answers }: FilledInList, dismiss: readonly string[] = []): void {
    const corpus = this.corpus(nameOrId);
    const agreed = new Set(dismiss);
    const dismissed = answers.filter(({ finding }) => agreed.has(finding.fingerprint));
    // The reason may no longer hold once the code is another.
    const isPossible = dismissed.every(
      (answer) => answer.outcome === 'not-a-problem' && isAboutCodeNow(answer),
    );
    if (dismissed.length !== agreed.size || !isPossible) {
      throw new LinieError(
        'Only a finding that was answered as not a problem, and whose code is still the same, can be dismissed here',
      );
    }
    for (const { finding, current, note, by } of dismissed) {
      const why = `${by ?? 'From a work list'}: ${note || 'no reason given'}`;
      this.triage(corpus.id, current?.fingerprint ?? finding.fingerprint, {
        state: 'false-positive',
        note: why.slice(0, WORK_LIST_LIMITS.noteChars),
      });
    }
    const plain = answers.map(
      ({ standing: _, fileChanged: __, current: ___, ...answer }) => answer,
    );
    this.store.putAnswers(corpus.id, plain, Date.now());
  }

  /** Forget what was said about a finding. */
  forgetAnswer(nameOrId: string, fingerprint: string): void {
    const corpus = this.corpus(nameOrId);
    if (!this.store.removeAnswer(corpus.id, fingerprint)) {
      throw new LinieError(`"${corpus.name}" has no answer about ${fingerprint}`);
    }
  }

  /** Text in the latest snapshot that others should perhaps not read. It is no security problem. */
  wording(nameOrId: string): Wording {
    const corpus = this.corpus(nameOrId);
    const { found, added } = this.#wording(corpus);
    const allowances = this.store.listAllowedWording(this.#projectOf(corpus).id);
    return {
      ...found,
      isOn: this.settings.checkWording,
      remarks: withAllowances(found.remarks, allowances),
      added,
      allowances,
    };
  }

  #wording(corpus: Corpus): { found: FoundWording; added: string[] | null } {
    const snapshot = this.#snapshot(corpus);
    const identity = this.#identity();
    const scan = this.store.latestScan(corpus.id);
    const version = JSON.stringify([snapshot.id, scan?.id, scan?.state, identity]);
    const cached = this.#wordings.get(corpus.id);
    if (cached?.version === version && scan?.state !== 'running') return cached;

    const { source } = corpus;
    const collect = (root: string) => collectWording(this.store, source, root, identity);
    const inFiles = collect(snapshot.root);
    const messages = messageRemarks(this.store, corpus, snapshot.root, identity);
    const inMessages = messages?.remarks ?? [];
    const found = {
      ...inFiles,
      remarks: [...inFiles.remarks, ...inMessages].sort(compareRemarks),
      commits: messages?.commits ?? null,
    };
    const isCompared = isComparison(source) || source.kind === 'release';
    const before = isCompared && snapshot.parentId && this.store.getSnapshot(snapshot.parentId);
    // The commits of a comparison are all new, whatever the files said before.
    const added = before
      ? [
          ...addedRemarks(
            collect(before.root).remarks.filter(({ by }) => by === 'check'),
            inFiles.remarks.filter(({ by }) => by === 'check'),
          ),
          ...addedByModel(
            this.store,
            corpus,
            before.root,
            inFiles.remarks.filter(({ by }) => by === 'model'),
          ),
          ...inMessages.map(({ id }) => id),
        ]
      : null;
    this.#wordings.set(corpus.id, { version, found, added });
    return { found, added };
  }

  /** Remember that some wording is OK, so that it is not shown as open again. */
  allowWording(nameOrId: string, remarkId: string, scope: AllowanceScope): void {
    const corpus = this.corpus(nameOrId);
    const remark = this.#wording(corpus).found.remarks.find(({ id }) => id === remarkId);
    if (!remark) throw new LinieError(`"${corpus.name}" has no remark ${remarkId}`);
    const { kind, term, quote } = remark;
    const project = this.#projectOf(corpus);
    if (scope === 'text') {
      this.store.allowWording(project.id, term, quote);
      return;
    }
    if (term === null) throw new LinieError('This is about a whole text, so only that can be OK');
    if (scope === 'everywhere' && (kind === 'people' || kind === 'number')) {
      throw new LinieError('Data about people cannot be OK everywhere');
    }
    this.store.allowWording(scope === 'everywhere' ? null : project.id, term, null);
  }

  /** Show some wording again that the user said is OK. */
  disallowWording(nameOrId: string, allowanceId: number): Allowance {
    const project = this.#projectOf(this.corpus(nameOrId));
    const allowance = this.store
      .listAllowedWording(project.id)
      .find(({ id }) => id === allowanceId);
    if (!allowance) throw new LinieError(`Nothing is remembered as OK under ${allowanceId}`);
    this.store.disallowWording(allowance.id);
    return allowance;
  }

  #identity(): Identity {
    return { ...this.#user, names: this.settings.privateNames };
  }

  /** The project that a comparison is about, once the user added it, or else the corpus itself. */
  #projectOf(corpus: Corpus): Corpus {
    if (!isComparison(corpus.source)) return corpus;
    return this.store.listCorpora().find((project) => isPartOf(corpus, project)) ?? corpus;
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

type FoundWording = CollectedWording & Pick<Wording, 'commits'>;

/** A conversation that is answering. */
interface Chat {
  /** The turn as it stands, for whoever asks while it runs. */
  live: InvestigationTurn | null;
  controller: AbortController;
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

/** What the library answered, or its reason as an error. */
function answered<Value>(result: AiResult<Value>): Value {
  if (result.ok) return result.value;
  throw new LinieError(result.error.message);
}

function leavesComputer({ id, name }: AiModel, { who }: Elsewhere): string {
  return `${name} is not on this computer: what it reads is sent to ${who}. To agree to that for every project, run: linie models use ${id} --allow-elsewhere`;
}

/** A model would have nothing to go by, as it never sees such a file. */
function refuseGitsOwn({ source }: Corpus, { path }: InvestigationAbout): void {
  if (!isGitsOwn(source, path)) return;
  throw new LinieError(
    'Linie shows no model what is in .git, because it can hold your credentials. The built-in checks do read its settings and hooks.',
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
