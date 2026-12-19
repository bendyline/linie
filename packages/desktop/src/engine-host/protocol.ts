import type {
  AiActivity,
  AiModel,
  CatalogArticle,
  CatalogHit,
  CatalogId,
  CatalogPage,
  CatalogPageRequest,
  CatalogTopic,
  Corpus,
  CorpusSummary,
  Decision,
  FileChange,
  FileDetails,
  FileSummary,
  HostEvent,
  NetworkRequest,
  ReferenceState,
  ReferenceUpdate,
  SavedReportFormat,
  ScanProfile,
  ScanResult,
  SearchResults,
  Settings,
  SettingsChanges,
} from '@bendyline/linie';

/** What the main process can ask of the engine, which runs in its own process. */
export interface EngineMethods {
  listCorpora(): CorpusSummary[];
  addFolder(path: string): Corpus;
  addNpmProject(lockfile: string): Promise<Corpus>;
  addRelease(path: string): Corpus;
  /** The address as Linie understands it, or an error. Sends nothing. */
  readAddress(address: string): string;
  addWebsite(address: string): Corpus;
  getOwnershipProof(corpusId: string): Promise<string[]>;
  removeCorpus(corpusId: string): Promise<void>;
  startScan(corpusId: string, profile: ScanProfile): void;
  assess(corpusId: string): void;
  stopScan(corpusId: string): void;
  getResult(corpusId: string): ScanResult | null;
  getFileChanges(corpusId: string): FileChange[];
  getFiles(corpusId: string): FileSummary[];
  getFile(corpusId: string, path: string): FileDetails | null;
  decideFinding(corpusId: string, fingerprint: string, decision: Decision | null): void;
  getReport(corpusId: string): Promise<string>;
  saveReport(corpusId: string, format: SavedReportFormat, path: string): Promise<void>;
  getSettings(): Settings;
  changeSettings(changes: SettingsChanges): void;
  listModels(): Promise<AiModel[]>;
  downloadModel(modelId: string): Promise<void>;
  getAiActivity(): Promise<AiActivity | null>;
  getNetworkLog(): NetworkRequest[];
  search(text: string): SearchResults;
  getCatalogTopics(catalog: CatalogId): CatalogTopic[];
  getCatalogPage(catalog: CatalogId, request: CatalogPageRequest): CatalogPage;
  getCatalogArticle(catalog: CatalogId, articleId: string): CatalogArticle | null;
  searchCatalog(catalog: CatalogId, text: string): CatalogHit[];
  getReference(): ReferenceState;
  findReferenceUpdate(): Promise<ReferenceUpdate | null>;
  updateReference(): Promise<void>;
  setOnBattery(onBattery: boolean): void;
}

export type EngineMethod = keyof EngineMethods;

export interface EngineRequest {
  id: number;
  method: EngineMethod;
  args: unknown[];
}

export type EngineMessage =
  | { type: 'reply'; id: number; value: unknown }
  | { type: 'failure'; id: number; message: string }
  | { type: 'event'; event: HostEvent };
