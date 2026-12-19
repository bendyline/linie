import type { AppInfo } from './app-info.ts';
import type { Corpus, FileChange } from './corpus.ts';
import type { Severity, Triage } from './finding.ts';
import type { Scan, ScanProfile, ScanProgress, ScanResult } from './scan.ts';
import type { Settings } from './settings.ts';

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
  assess: 'scan:assess',
  stopScan: 'scan:stop',
  getResult: 'scan:result',
  getFileChanges: 'scan:file-changes',
  decideFinding: 'finding:decide',
  getReport: 'report:get',
  saveReport: 'report:save',
  getSettings: 'settings:get',
  saveSettings: 'settings:save',
  listModels: 'model:list',
  downloadModel: 'model:download',
  getNetworkLog: 'network:log',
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

/** A model that runs on this computer. */
export interface AiModel {
  id: string;
  name: string;
  installed: boolean;
  downloadBytes: number | null;
  /** How it runs here, such as "fits in VRAM". */
  fit: string | null;
  /** Gezel expects it to run well here. */
  recommended: boolean;
}

export type HostEvent =
  | { type: 'progress'; corpusId: string; progress: ScanProgress }
  /** A scan ended, or something about the corpus changed. Load it again. */
  | { type: 'changed'; corpusId: string; error: string | null }
  /** `percent` is null while the amount is not known. */
  | { type: 'model'; modelId: string; percent: number | null; message: string };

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
  /** Have a model look at a project as a whole, in the background like a scan. */
  assess(corpusId: string): Promise<void>;
  /** Stops a scan or an assessment. */
  stopScan(corpusId: string): Promise<void>;
  /** Null until the first scan. */
  getResult(corpusId: string): Promise<ScanResult | null>;
  /** Files that changed in the latest snapshot. */
  getFileChanges(corpusId: string): Promise<FileChange[]>;
  /** Record a decision about a finding, or take it back with null. */
  decideFinding(corpusId: string, fingerprint: string, decision: Decision | null): Promise<void>;
  /** The report as Markdown, to show in the app. */
  getReport(corpusId: string): Promise<string>;
  /** Let the user choose where to save a report. Null when they cancel. */
  saveReport(corpusId: string, format: SavedReportFormat): Promise<string | null>;
  getSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;
  listModels(): Promise<AiModel[]>;
  /** Ends when the model is ready. Progress arrives as events. */
  downloadModel(modelId: string): Promise<void>;
  /** The last network requests, oldest first. */
  getNetworkLog(): Promise<NetworkRequest[]>;
  onEvent(listener: (event: HostEvent) => void): () => void;
}

export type HostMethod = keyof typeof HOST_CHANNELS;
