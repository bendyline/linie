import type { AppInfo } from './app-info.ts';
import type {
  CatalogArticle,
  CatalogHit,
  CatalogId,
  CatalogPage,
  CatalogPageRequest,
  CatalogTopic,
  ReferenceState,
  ReferenceUpdate,
} from './catalog.ts';
import type { Corpus, FileChange } from './corpus.ts';
import type { FileDetails, FileSummary } from './file.ts';
import type { Severity, Triage } from './finding.ts';
import type { Commit, Program, PullRequestList } from './git.ts';
import type {
  Attachment,
  DroppedFile,
  Investigation,
  InvestigationEvent,
  InvestigationReportFormat,
  InvestigationStart,
  InvestigationSummary,
} from './investigation.ts';
import type { ModelRequest } from './model-request.ts';
import type { ReportFormat, ReportType } from './report.ts';
import type { Scan, ScanProfile, ScanProgress, ScanResult } from './scan.ts';
import type { ScannerId, ScannerState } from './scanner.ts';
import type { SearchResults } from './search.ts';
import type { Elsewhere, Settings, SettingsChanges } from './settings.ts';
import type { AllowanceScope, Wording } from './wording.ts';
import type { FilledInList } from './work-list.ts';

/** IPC channel names, written `domain:verb`. */
export const HOST_CHANNELS = {
  getAppInfo: 'app:info',
  listCorpora: 'corpus:list',
  addFolder: 'corpus:add-folder',
  addNpmProject: 'corpus:add-npm-project',
  addRelease: 'corpus:add-release',
  addWebsite: 'corpus:add-website',
  getOwnershipProof: 'corpus:ownership-proof',
  removeCorpus: 'corpus:remove',
  startScan: 'scan:start',
  rememberScan: 'scan:remember',
  discardResults: 'scan:discard',
  checkDependencies: 'scan:dependencies',
  compareBranch: 'git:compare-branch',
  checkUncommitted: 'git:check-uncommitted',
  listPullRequests: 'git:list-pull-requests',
  checkPullRequest: 'git:check-pull-request',
  getFindingCommit: 'git:finding-commit',
  connectGitHub: 'program:connect-github',
  allowGit: 'program:allow-git',
  forgetProgram: 'program:forget',
  getScanners: 'scanner:list',
  addScanner: 'scanner:add',
  removeScanner: 'scanner:remove',
  assess: 'scan:assess',
  stopScan: 'scan:stop',
  getResult: 'scan:result',
  getFileChanges: 'scan:file-changes',
  getFiles: 'file:list',
  getFile: 'file:get',
  decideFinding: 'finding:decide',
  getWording: 'wording:get',
  allowWording: 'wording:allow',
  disallowWording: 'wording:disallow',
  getReport: 'report:get',
  saveReport: 'report:save',
  readWorkList: 'work-list:read',
  keepAnswers: 'work-list:keep-answers',
  forgetAnswer: 'work-list:forget-answer',
  getSettings: 'settings:get',
  changeSettings: 'settings:change',
  manageModels: 'model:manage',
  getGezelState: 'gezel:state',
  connectGezel: 'gezel:connect',
  disconnectGezel: 'gezel:disconnect',
  getAiActivity: 'model:activity',
  getNetworkLog: 'network:log',
  search: 'search:find',
  getCatalogTopics: 'catalog:topics',
  getCatalogPage: 'catalog:page',
  getCatalogArticle: 'catalog:article',
  searchCatalog: 'catalog:search',
  getReference: 'reference:get',
  findReferenceUpdate: 'reference:find-update',
  updateReference: 'reference:update',
  listInvestigations: 'investigation:list',
  getInvestigation: 'investigation:get',
  startInvestigation: 'investigation:start',
  renameInvestigation: 'investigation:rename',
  removeInvestigation: 'investigation:remove',
  attachFiles: 'investigation:attach',
  attachDroppedFiles: 'investigation:attach-dropped',
  detachFiles: 'investigation:detach',
  askInvestigation: 'investigation:ask',
  stopInvestigation: 'investigation:stop',
  getInvestigationReport: 'investigation:report',
  saveInvestigationReport: 'investigation:save-report',
  saveInvestigationTrace: 'investigation:save-trace',
} as const;

/** Sent by the app to the UI, never the other way. */
export const HOST_EVENT_CHANNEL = 'host:event';

/** A corpus and how it stands, for lists. */
export interface CorpusSummary {
  corpus: Corpus;
  /** Null until the first scan. */
  files: number | null;
  checkedAt: number | null;
  scan: Scan | null;
  /** Findings in source code that still need a decision. */
  open: Record<Severity, number>;
  /** Files without a result, which must not be taken for clean ones. */
  unchecked: number;
  /**
   * How far the work on it is that runs now, or null when none does. Only the process that runs
   * it knows, so a window that opened during a scan still learns about it.
   */
  progress: ScanProgress | null;
}

export type Decision = Pick<Triage, 'state' | 'note'>;

/** One line of Linie's network log. */
export interface NetworkRequest {
  time: string;
  method: string;
  url: string;
  why: string;
  /** Status code, or what went wrong. */
  result: string;
  bytes: number;
}

/** A model that Linie can use. */
export interface AiModel {
  id: string;
  name: string;
  installed: boolean;
  downloadBytes: number | null;
  /** How it runs here, such as "fits in VRAM". */
  fit: string | null;
  /** Gezel expects it to run well here. */
  recommended: boolean;
  /** Whether it can look into a project with Linie's tools. Null when the host does not say. */
  toolTurns: boolean | null;
  /** Whether it can look at pictures. Absent when the host does not say. */
  seesPictures?: boolean;
  /** Absent for a model on this computer, which is the rule. */
  elsewhere?: Elsewhere;
}

/** How far a model is from being ready. */
export interface ModelProgress {
  message: string;
  /** 0 to 100, or null while the amount is not known. */
  percent: number | null;
  /** Null for steps that are not a download. */
  bytes: { done: number; total: number } | null;
}

/** What Linie's own models do now, and the memory they hold. */
export interface AiActivity {
  /** Only models in memory, or on their way there. */
  models: {
    id: string;
    name?: string;
    state: 'loading' | 'working' | 'idle';
    /** Questions it answers now. */
    running: number;
    waiting: number;
    /** Questions it can answer at once. 0 while that is not known yet. */
    slots: number;
    /** Set aside for it. 0 while that is not known yet. */
    reservedBytes: number;
    /** When it leaves memory if nothing asks for it, in milliseconds since 1970. */
    unloadsAt: number | null;
  }[];
  /**
   * The memory that models load into: a graphics card's own, or what processor and graphics share.
   * Null where Gezel cannot tell.
   */
  memory: {
    kind: 'vram' | 'ram' | 'unified';
    aiBytes: number;
    approximate: boolean;
    /** Everything else in use. Null where the system does not say. */
    otherBytes: number | null;
    totalBytes: number;
  } | null;
}

export type HostEvent =
  | { type: 'progress'; corpusId: string; progress: ScanProgress }
  /** A scan ended, or something about the corpus changed. Load it again: that says if work goes on. */
  | { type: 'changed'; corpusId: string; error: string | null }
  /** What Gezel's app kit calls a change of the library. The UI parses it with the kit. */
  | { type: 'models'; change: unknown }
  /** How the connection to the user's own Gezel stands. The UI parses it with the kit too. */
  | { type: 'gezel'; state: unknown }
  | { type: 'reference'; progress: ModelProgress }
  | { type: 'reference-done'; error: string | null }
  /** Something happened in a conversation. It names no corpus, so a scan's state stays. */
  | { type: 'investigation'; investigationId: string; event: InvestigationEvent };

/**
 * Everything the UI can ask of the app, as `window.linieHost`. The UI never
 * names a file or folder to open or write: the app asks the user for those.
 */
export interface LinieHost {
  getAppInfo(): Promise<AppInfo>;
  listCorpora(): Promise<CorpusSummary[]>;
  /** Let the user pick a folder. Null when they cancel. */
  addFolder(): Promise<Corpus | null>;
  /** Let the user pick a lockfile, to check every package in it. Null when they cancel. */
  addNpmProject(): Promise<Corpus | null>;
  /** Let the user pick a release file, to look inside it. Null when they cancel. */
  addRelease(): Promise<Corpus | null>;
  /** The app shows the address and asks the user before anything is sent. Null when they refuse. */
  addWebsite(address: string): Promise<Corpus | null>;
  /** How the user can show that a website is theirs, line by line. */
  getOwnershipProof(corpusId: string): Promise<string[]>;
  removeCorpus(corpusId: string): Promise<void>;
  /** Start in the background. Progress and the end arrive as events. */
  startScan(corpusId: string, profile: ScanProfile): Promise<void>;
  /** Keep which kind of scan the user chose for this corpus. It starts nothing. */
  rememberScan(corpusId: string, profile: ScanProfile): Promise<void>;
  /**
   * Forget what earlier scans worked out about the files of this corpus, so that the next scan
   * starts from nothing. Decisions about findings and what conversations found stay. Results belong
   * to content, so other corpora with the same files lose them too. Refused while it is busy.
   */
  discardResults(corpusId: string): Promise<void>;
  /**
   * Also run the fixed checks on every package that a project depends on. From then on, Linie
   * keeps up with them. Their names go to npm and OSV.
   */
  checkDependencies(corpusId: string): Promise<void>;
  /**
   * Compare a branch with another, as a part of the project, and check it in the background. Null
   * for the branch checked out, and for the base Linie would choose. Resolves with the part's id.
   */
  compareBranch(corpusId: string, base: string | null, head: string | null): Promise<string>;
  /** Compare the files that git tracks, or only what is staged, with the last commit. Like `compareBranch`. */
  checkUncommitted(corpusId: string, staged: boolean): Promise<string>;
  /** The open pull requests of the project's repository on GitHub, through `gh`. */
  listPullRequests(corpusId: string): Promise<PullRequestList>;
  /** Fetch the files that a pull request changes and check them. Like `compareBranch`. */
  checkPullRequest(corpusId: string, number: number): Promise<string>;
  /** The commit that brought a finding of a comparison, or null when Linie cannot tell. */
  getFindingCommit(corpusId: string, fingerprint: string): Promise<Commit | null>;
  /**
   * The app finds `gh` and asks the user before it runs. Resolves with who `gh` is signed in as,
   * or null when the user refuses.
   */
  connectGitHub(): Promise<string | null>;
  /** The app finds `git` and asks the user before it runs. False when the user refuses. */
  allowGit(): Promise<boolean>;
  /** Run a program no more, until the user allows it again. */
  forgetProgram(program: Program): Promise<void>;
  /** The scanners of others that Linie can use, and how each one stands. */
  getScanners(): Promise<ScannerState[]>;
  /**
   * The app says what the scanner is and asks the user. Then it downloads it, which can take a
   * while. False when the user refuses.
   */
  addScanner(scanner: ScannerId): Promise<boolean>;
  /** Use a scanner no more, and delete it. */
  removeScanner(scanner: ScannerId): Promise<void>;
  /** Have a model look at a project as a whole, in the background like a scan. */
  assess(corpusId: string): Promise<void>;
  /** Stops a scan or an assessment. */
  stopScan(corpusId: string): Promise<void>;
  /** Null until the first scan. */
  getResult(corpusId: string): Promise<ScanResult | null>;
  /** Files that changed in the latest snapshot. */
  getFileChanges(corpusId: string): Promise<FileChange[]>;
  /** Every file in the latest snapshot. Empty until the first scan. */
  getFiles(corpusId: string): Promise<FileSummary[]>;
  /** One file of the latest snapshot with its content, or null when it has no such file. */
  getFile(corpusId: string, path: string): Promise<FileDetails | null>;
  /** Record a decision about a finding, or take it back with null. */
  decideFinding(corpusId: string, fingerprint: string, decision: Decision | null): Promise<void>;
  /** Text that others should perhaps not read, or null before the first check. */
  getWording(corpusId: string): Promise<Wording | null>;
  /** Remember that the wording a remark is about is OK. */
  allowWording(corpusId: string, remarkId: string, scope: AllowanceScope): Promise<void>;
  /** Show it again, by the id of what is remembered. */
  disallowWording(corpusId: string, allowanceId: number): Promise<void>;
  /** A report as Markdown, to show in the app. */
  getReport(corpusId: string, type: ReportType): Promise<string>;
  /** Let the user choose where to save a report. Null when they cancel. */
  saveReport(corpusId: string, type: ReportType, format: ReportFormat): Promise<string | null>;
  /**
   * Let the user pick a work list that somebody filled in, and read the answers. Null when they
   * cancel. It keeps nothing yet.
   */
  readWorkList(corpusId: string): Promise<FilledInList | null>;
  /**
   * Keep the answers that were just read from a work list, beside the findings they are about.
   * `dismiss` names the findings that the user agrees are not a problem. No other is dismissed.
   */
  keepAnswers(corpusId: string, list: string, dismiss: string[]): Promise<void>;
  /** Forget what was said about a finding. */
  forgetAnswer(corpusId: string, fingerprint: string): Promise<void>;
  getSettings(): Promise<Settings>;
  /**
   * For a model that is not on this computer, the app asks the user first. They may refuse, so
   * read the settings again afterwards.
   */
  changeSettings(changes: SettingsChanges): Promise<void>;
  /**
   * List, add or remove models. Answers as the model library of
   * Gezel's app kit does, and the UI parses that with the kit. Progress arrives as events.
   */
  manageModels(request: ModelRequest): Promise<unknown>;
  /**
   * How the connection to the user's own Gezel stands, as Gezel's app kit describes it. If the
   * user wants one, this looks for Gezel again. It never asks them anything.
   */
  getGezelState(): Promise<unknown>;
  /**
   * Use the user's own Gezel from now on, whenever it is open. Gezel asks them to type in a code,
   * which arrives with the state, as an event.
   */
  connectGezel(): Promise<void>;
  /** Give up the permission, and run models only in Linie. */
  disconnectGezel(): Promise<void>;
  /** Null when Linie cannot know. Asking starts nothing, so the UI may ask every few seconds. */
  getAiActivity(): Promise<AiActivity | null>;
  /** The last network requests, oldest first. */
  getNetworkLog(): Promise<NetworkRequest[]>;
  /** Find projects, open findings and files that contain every word of the text. */
  search(text: string): Promise<SearchResults>;
  getCatalogTopics(catalog: CatalogId): Promise<CatalogTopic[]>;
  getCatalogPage(catalog: CatalogId, request: CatalogPageRequest): Promise<CatalogPage>;
  /** Null when the catalog has no such article. */
  getCatalogArticle(catalog: CatalogId, articleId: string): Promise<CatalogArticle | null>;
  searchCatalog(catalog: CatalogId, text: string): Promise<CatalogHit[]>;
  getReference(): Promise<ReferenceState>;
  /** Ask GitHub for a newer security reference. Null when there is none. */
  findReferenceUpdate(): Promise<ReferenceUpdate | null>;
  /** Download the update that was found. Progress arrives as events. */
  updateReference(): Promise<void>;
  /** The conversations about a project, the latest first. */
  listInvestigations(corpusId: string): Promise<InvestigationSummary[]>;
  /** One conversation. A turn that is answering has its answer so far. */
  getInvestigation(investigationId: string): Promise<Investigation>;
  /** Start a conversation about a project, or about one of its findings or files. */
  startInvestigation(corpusId: string, about: InvestigationStart | null): Promise<Investigation>;
  renameInvestigation(investigationId: string, title: string): Promise<void>;
  /** Delete a conversation and the files only it had. Its findings stay. */
  removeInvestigation(investigationId: string): Promise<void>;
  /** Let the user pick files to attach. Each comes back attached or refused; none when they cancel. */
  attachFiles(investigationId: string): Promise<Attachment[]>;
  /**
   * Files dropped on the page. The app names them and asks the user, and
   * attaches them only if they agree. The page never learns where they are.
   */
  attachDroppedFiles(investigationId: string, files: readonly DroppedFile[]): Promise<Attachment[]>;
  /** Take attachments away, such as every file of an archive. */
  detachFiles(investigationId: string, attachmentIds: string[]): Promise<void>;
  /**
   * Ask in the background, sending the given attachments with the message.
   * Resolves with the new turn's id once the model is asked; what happens
   * arrives as events.
   */
  askInvestigation(investigationId: string, text: string, attachmentIds: string[]): Promise<string>;
  /** Stop the answer. What was said so far stays. */
  stopInvestigation(investigationId: string): Promise<void>;
  /** The remediation report as Markdown, to show in the app. */
  getInvestigationReport(investigationId: string): Promise<string>;
  /** Let the user choose where to save the remediation report. Null when they cancel. */
  saveInvestigationReport(
    investigationId: string,
    format: InvestigationReportFormat,
  ): Promise<string | null>;
  /** Let the user choose where to save every tool call, as JSON. Null when they cancel. */
  saveInvestigationTrace(investigationId: string): Promise<string | null>;
  onEvent(listener: (event: HostEvent) => void): () => void;
}

export type HostMethod = keyof typeof HOST_CHANNELS;
