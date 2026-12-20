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
import type { Scan, ScanProfile, ScanProgress, ScanResult } from './scan.ts';
import type { SearchResults } from './search.ts';
import type { Elsewhere, Settings, SettingsChanges } from './settings.ts';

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
  assess: 'scan:assess',
  stopScan: 'scan:stop',
  getResult: 'scan:result',
  getFileChanges: 'scan:file-changes',
  getFiles: 'file:list',
  getFile: 'file:get',
  decideFinding: 'finding:decide',
  getReport: 'report:get',
  saveReport: 'report:save',
  getSettings: 'settings:get',
  changeSettings: 'settings:change',
  manageModels: 'model:manage',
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

export type SavedReportFormat = 'md' | 'html' | 'pdf' | 'docx' | 'json' | 'sarif';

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
  /** The report as Markdown, to show in the app. */
  getReport(corpusId: string): Promise<string>;
  /** Let the user choose where to save a report. Null when they cancel. */
  saveReport(corpusId: string, format: SavedReportFormat): Promise<string | null>;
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
