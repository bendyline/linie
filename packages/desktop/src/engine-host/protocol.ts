import type {
  AiActivity,
  AllowanceScope,
  Attachment,
  CatalogArticle,
  CatalogHit,
  CatalogId,
  CatalogPage,
  CatalogPageRequest,
  CatalogTopic,
  Commit,
  Corpus,
  CorpusSummary,
  Decision,
  Elsewhere,
  FileChange,
  FileDetails,
  FileSummary,
  FilledInList,
  HostEvent,
  Investigation,
  InvestigationReportFormat,
  InvestigationStart,
  InvestigationSummary,
  ModelRequest,
  NetworkRequest,
  Program,
  PullRequestList,
  ReferenceState,
  ReferenceUpdate,
  ReportFormat,
  ReportType,
  ScanProfile,
  ScanResult,
  ScannerId,
  ScannerState,
  SearchResults,
  Settings,
  SettingsChanges,
  Wording,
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
  rememberScan(corpusId: string, profile: ScanProfile): void;
  discardResults(corpusId: string): void;
  checkDependencies(corpusId: string): void;
  /** These three add a part to the project, check it in the background, and give its id. */
  compareBranch(corpusId: string, base: string | null, head: string | null): string;
  checkUncommitted(corpusId: string, staged: boolean): string;
  checkPullRequest(corpusId: string, number: number): string;
  listPullRequests(corpusId: string): Promise<PullRequestList>;
  getFindingCommit(corpusId: string, fingerprint: string): Promise<Commit | null>;
  /** Where a program is, to name it to the user. Runs nothing. */
  findProgram(program: Program): string | null;
  /**
   * Call this only after a person agreed, in a dialog that the page cannot draw or answer. For
   * gh, resolves with who it is signed in as.
   */
  useProgram(program: Program, path: string): Promise<string | null>;
  forgetProgram(program: Program): void;
  getScanners(): ScannerState[];
  /**
   * Download a scanner and use it from now on. Call this only after a person agreed, in a dialog
   * that the page cannot draw or answer.
   */
  useScanner(scanner: ScannerId): Promise<void>;
  removeScanner(scanner: ScannerId): Promise<void>;
  assess(corpusId: string): void;
  stopScan(corpusId: string): void;
  getResult(corpusId: string): ScanResult | null;
  getFileChanges(corpusId: string): FileChange[];
  getFiles(corpusId: string): FileSummary[];
  getFile(corpusId: string, path: string): Promise<FileDetails | null>;
  decideFinding(corpusId: string, fingerprint: string, decision: Decision | null): void;
  getWording(corpusId: string): Wording | null;
  allowWording(corpusId: string, remarkId: string, scope: AllowanceScope): void;
  disallowWording(corpusId: string, allowanceId: number): void;
  getReport(corpusId: string, type: ReportType): Promise<string>;
  saveReport(corpusId: string, type: ReportType, format: ReportFormat, path: string): Promise<void>;
  /** Read a work list that the user picked. The answers wait here until the user agrees to them. */
  readWorkList(corpusId: string, path: string): Promise<FilledInList>;
  keepAnswers(corpusId: string, list: string, dismiss: string[]): void;
  forgetAnswer(corpusId: string, fingerprint: string): void;
  getSettings(): Settings;
  /** Refuses a model that is not on this computer. That takes `useModelElsewhere`. */
  changeSettings(changes: SettingsChanges): Promise<void>;
  /** A model by its id if it is not on this computer, or null. */
  findModelElsewhere(id: string): Promise<{ name: string; elsewhere: Elsewhere } | null>;
  /** Call this only after a person agreed, in a dialog that the page cannot draw or answer. */
  useModelElsewhere(id: string): Promise<void>;
  manageModels(request: Exclude<ModelRequest, { action: 'pick-files' }>): Promise<unknown>;
  /** Copy GGUF files in that the user picked, and look at the model in them. */
  reviewModelFiles(paths: string[]): Promise<unknown>;
  /** How the user's own Gezel stands, as Gezel's app kit describes it. */
  getGezelState(): Promise<unknown>;
  /** Gezel asks the user to approve this. Resolves before they do: events tell how it goes on. */
  connectGezel(): void;
  disconnectGezel(): Promise<void>;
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
  /** Stop all work and the programs that run models. Nothing starts after this. */
  close(): Promise<void>;
  listInvestigations(corpusId: string): InvestigationSummary[];
  getInvestigation(investigationId: string): Investigation;
  startInvestigation(corpusId: string, about: InvestigationStart | null): Investigation;
  renameInvestigation(investigationId: string, title: string): void;
  removeInvestigation(investigationId: string): void;
  /** Paths the user chose or agreed to. The engine checks each again. */
  attachFiles(investigationId: string, paths: string[]): Attachment[];
  detachFiles(investigationId: string, attachmentIds: string[]): void;
  /** Resolves with the turn's id once it started. */
  askInvestigation(investigationId: string, text: string, attachmentIds: string[]): Promise<string>;
  stopInvestigation(investigationId: string): void;
  getInvestigationReport(investigationId: string): Promise<string>;
  saveInvestigationReport(
    investigationId: string,
    format: InvestigationReportFormat,
    path: string,
  ): Promise<void>;
  saveInvestigationTrace(investigationId: string, path: string): Promise<void>;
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
