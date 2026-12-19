import { z } from 'zod';
import type { HostMethod } from './host.ts';
import { ScanProfileSchema } from './scan.ts';
import { SettingsChangesSchema } from './settings.ts';

const CorpusId = z.string().min(1).max(64);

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
  assess: z.tuple([CorpusId]),
  stopScan: z.tuple([CorpusId]),
  getResult: z.tuple([CorpusId]),
  getFileChanges: z.tuple([CorpusId]),
  getFiles: z.tuple([CorpusId]),
  getFile: z.tuple([CorpusId, z.string().min(1).max(8192)]),
  decideFinding: z.tuple([
    CorpusId,
    z.string().min(1).max(64),
    z
      .strictObject({
        state: z.enum(['accepted', 'false-positive']),
        note: z.string().max(2000),
      })
      .nullable(),
  ]),
  getReport: z.tuple([CorpusId]),
  saveReport: z.tuple([CorpusId, z.enum(['md', 'html', 'pdf', 'docx', 'json', 'sarif'])]),
  getSettings: z.tuple([]),
  changeSettings: z.tuple([SettingsChangesSchema]),
  listModels: z.tuple([]),
  downloadModel: z.tuple([z.string().min(1).max(200)]),
  getNetworkLog: z.tuple([]),
  search: z.tuple([z.string().min(1).max(200)]),
} satisfies Record<HostMethod, z.ZodType<unknown[]>>;
