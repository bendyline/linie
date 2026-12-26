import { z } from 'zod';
import { CatalogIdSchema, CatalogPageRequestSchema } from './catalog.ts';
import { PROGRAMS } from './git.ts';
import type { HostMethod } from './host.ts';
import {
  INVESTIGATION_LIMITS,
  INVESTIGATION_REPORT_FORMATS,
  InvestigationIdSchema,
  InvestigationStartSchema,
} from './investigation.ts';
import { ModelRequestSchema } from './model-request.ts';
import { REPORT_FORMATS, REPORT_TYPES } from './report.ts';
import { ScanProfileSchema } from './scan.ts';
import { ScannerIdSchema } from './scanner.ts';
import { SettingsChangesSchema } from './settings.ts';
import { AllowanceScopeSchema } from './wording.ts';
import { WORK_LIST_LIMITS } from './work-list.ts';

const CorpusId = z.string().min(1).max(64);
const InvestigationId = InvestigationIdSchema;
const AttachmentId = z.string().min(1).max(64);
const GitName = z.string().min(1).max(250);
const Fingerprint = z.string().min(1).max(64);

/**
 * The exact arguments each call accepts. The app checks every call against
 * these, because a compromised page could send anything.
 */
export const HOST_REQUESTS = {
  getAppInfo: z.tuple([]),
  listCorpora: z.tuple([]),
  addFolder: z.tuple([]),
  addNpmProject: z.tuple([]),
  addRelease: z.tuple([]),
  addWebsite: z.tuple([z.string().min(1).max(500)]),
  getOwnershipProof: z.tuple([CorpusId]),
  removeCorpus: z.tuple([CorpusId]),
  startScan: z.tuple([CorpusId, ScanProfileSchema]),
  rememberScan: z.tuple([CorpusId, ScanProfileSchema]),
  discardResults: z.tuple([CorpusId]),
  checkDependencies: z.tuple([CorpusId]),
  compareBranch: z.tuple([CorpusId, GitName.nullable(), GitName.nullable()]),
  checkUncommitted: z.tuple([CorpusId, z.boolean()]),
  listPullRequests: z.tuple([CorpusId]),
  checkPullRequest: z.tuple([CorpusId, z.number().int().min(1).max(100_000_000)]),
  getFindingCommit: z.tuple([CorpusId, Fingerprint]),
  connectGitHub: z.tuple([]),
  allowGit: z.tuple([]),
  forgetProgram: z.tuple([z.enum(PROGRAMS)]),
  getScanners: z.tuple([]),
  addScanner: z.tuple([ScannerIdSchema]),
  removeScanner: z.tuple([ScannerIdSchema]),
  assess: z.tuple([CorpusId]),
  stopScan: z.tuple([CorpusId]),
  getResult: z.tuple([CorpusId]),
  getFileChanges: z.tuple([CorpusId]),
  getFiles: z.tuple([CorpusId]),
  getFile: z.tuple([CorpusId, z.string().min(1).max(8192)]),
  getWording: z.tuple([CorpusId]),
  allowWording: z.tuple([CorpusId, z.string().min(1).max(64), AllowanceScopeSchema]),
  disallowWording: z.tuple([CorpusId, z.number().int().min(1)]),
  decideFinding: z.tuple([
    CorpusId,
    Fingerprint,
    z
      .strictObject({
        state: z.enum(['accepted', 'false-positive']),
        note: z.string().max(2000),
      })
      .nullable(),
  ]),
  getReport: z.tuple([CorpusId, z.enum(REPORT_TYPES)]),
  saveReport: z.tuple([CorpusId, z.enum(REPORT_TYPES), z.enum(REPORT_FORMATS)]),
  readWorkList: z.tuple([CorpusId]),
  keepAnswers: z.tuple([
    CorpusId,
    z.string().min(1).max(64),
    z.array(Fingerprint).max(WORK_LIST_LIMITS.tasks),
  ]),
  forgetAnswer: z.tuple([CorpusId, Fingerprint]),
  getSettings: z.tuple([]),
  changeSettings: z.tuple([SettingsChangesSchema]),
  manageModels: z.tuple([ModelRequestSchema]),
  getGezelState: z.tuple([]),
  connectGezel: z.tuple([]),
  disconnectGezel: z.tuple([]),
  getAiActivity: z.tuple([]),
  getNetworkLog: z.tuple([]),
  search: z.tuple([z.string().min(1).max(200)]),
  getCatalogTopics: z.tuple([CatalogIdSchema]),
  getCatalogPage: z.tuple([CatalogIdSchema, CatalogPageRequestSchema]),
  getCatalogArticle: z.tuple([CatalogIdSchema, z.string().min(1).max(512)]),
  searchCatalog: z.tuple([CatalogIdSchema, z.string().min(1).max(200)]),
  getReference: z.tuple([]),
  findReferenceUpdate: z.tuple([]),
  updateReference: z.tuple([]),
  listInvestigations: z.tuple([CorpusId]),
  getInvestigation: z.tuple([InvestigationId]),
  startInvestigation: z.tuple([CorpusId, InvestigationStartSchema.nullable()]),
  renameInvestigation: z.tuple([
    InvestigationId,
    z.string().min(1).max(INVESTIGATION_LIMITS.titleChars),
  ]),
  removeInvestigation: z.tuple([InvestigationId]),
  attachFiles: z.tuple([InvestigationId]),
  // The preload sends where the dropped files are. The app still asks the user about each.
  attachDroppedFiles: z.tuple([
    InvestigationId,
    z.array(z.string().min(1).max(4096)).min(1).max(INVESTIGATION_LIMITS.attachments),
  ]),
  detachFiles: z.tuple([
    InvestigationId,
    z
      .array(AttachmentId)
      .min(1)
      .max(INVESTIGATION_LIMITS.attachments * INVESTIGATION_LIMITS.archiveFiles),
  ]),
  askInvestigation: z.tuple([
    InvestigationId,
    z.string().min(1).max(INVESTIGATION_LIMITS.messageChars),
    // Each pick may be an archive, and each archive many files.
    z
      .array(AttachmentId)
      .max(INVESTIGATION_LIMITS.attachments * INVESTIGATION_LIMITS.archiveFiles),
  ]),
  stopInvestigation: z.tuple([InvestigationId]),
  getInvestigationReport: z.tuple([InvestigationId]),
  saveInvestigationReport: z.tuple([InvestigationId, z.enum(INVESTIGATION_REPORT_FORMATS)]),
  saveInvestigationTrace: z.tuple([InvestigationId]),
} satisfies Record<HostMethod, z.ZodType<unknown[]>>;
