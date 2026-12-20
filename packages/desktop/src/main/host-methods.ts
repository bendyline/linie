import { basename } from 'node:path';
import {
  type Attachment,
  HOST_CHANNELS,
  HOST_REQUESTS,
  type HostMethod,
  type LinieHost,
  type SavedReportFormat,
  printable,
} from '@bendyline/linie';
import { BrowserWindow, app, dialog, ipcMain } from 'electron';
import type { EngineClient } from './engine-client.ts';
import { assertTrustedSender } from './ipc-authority.ts';

const FORMAT_NAMES: Record<SavedReportFormat, string> = {
  md: 'Markdown',
  html: 'Web page',
  pdf: 'PDF',
  docx: 'Word document',
  json: 'JSON',
  sarif: 'SARIF',
};

/** Dropped files reach main as paths, which the page itself never sees. */
type MainMethods = Omit<LinieHost, 'onEvent' | 'attachDroppedFiles'> & {
  attachDroppedFiles(investigationId: string, paths: string[]): Promise<Attachment[]>;
};

/** Handle every call the UI can make. Each is checked for sender and arguments first. */
export function registerHostMethods(engine: EngineClient): void {
  const methods: MainMethods = {
    getAppInfo: async () => ({ name: 'Linie', version: app.getVersion() }),
    listCorpora: () => engine.call('listCorpora'),
    addFolder: async () => {
      const { filePaths } = await dialog.showOpenDialog(focusedWindow(), {
        title: 'Choose a folder to keep track of',
        buttonLabel: 'Add folder',
        properties: ['openDirectory'],
      });
      return filePaths[0] === undefined ? null : engine.call('addFolder', filePaths[0]);
    },
    addNpmProject: async () => {
      const { filePaths } = await dialog.showOpenDialog(focusedWindow(), {
        title: 'Choose a lockfile',
        buttonLabel: 'Check packages',
        properties: ['openFile'],
        filters: [{ name: 'Lockfiles', extensions: ['json', 'yaml', 'lock'] }],
      });
      return filePaths[0] === undefined ? null : engine.call('addNpmProject', filePaths[0]);
    },
    addRelease: async () => {
      const { filePaths } = await dialog.showOpenDialog(focusedWindow(), {
        title: 'Choose a release file',
        buttonLabel: 'Look inside',
        properties: ['openFile'],
      });
      return filePaths[0] === undefined ? null : engine.call('addRelease', filePaths[0]);
    },
    addWebsite: async (typed) => {
      const address = await engine.call('readAddress', typed);
      const { recheckDaily } = await engine.call('getSettings');
      // A page that was taken over could use an address to send data out, so the user decides here.
      const { response } = await dialog.showMessageBox(focusedWindow(), {
        type: 'question',
        message: `Let Linie read ${new URL(address).host}?`,
        detail: `${address}\n\nLinie reads the pages this site links to and the code they load, also from other servers such as a CDN. ${recheckDaily ? 'It does so now and once a day. ' : ''}It does not sign in or send anything else.`,
        buttons: ['Read the site', 'Cancel'],
        cancelId: 1,
      });
      return response === 0 ? engine.call('addWebsite', address) : null;
    },
    getOwnershipProof: (corpusId) => engine.call('getOwnershipProof', corpusId),
    removeCorpus: (corpusId) => engine.call('removeCorpus', corpusId),
    startScan: (corpusId, profile) => engine.call('startScan', corpusId, profile),
    rememberScan: (corpusId, profile) => engine.call('rememberScan', corpusId, profile),
    discardResults: (corpusId) => engine.call('discardResults', corpusId),
    checkDependencies: (corpusId) => engine.call('checkDependencies', corpusId),
    assess: (corpusId) => engine.call('assess', corpusId),
    stopScan: (corpusId) => engine.call('stopScan', corpusId),
    getResult: (corpusId) => engine.call('getResult', corpusId),
    getFileChanges: (corpusId) => engine.call('getFileChanges', corpusId),
    getFiles: (corpusId) => engine.call('getFiles', corpusId),
    getFile: (corpusId, path) => engine.call('getFile', corpusId, path),
    decideFinding: (...args) => engine.call('decideFinding', ...args),
    getReport: (corpusId) => engine.call('getReport', corpusId),
    saveReport: async (corpusId, format) => {
      const { filePath } = await dialog.showSaveDialog(focusedWindow(), {
        title: 'Save report',
        defaultPath: `linie-report.${format}`,
        filters: [{ name: FORMAT_NAMES[format], extensions: [format] }],
      });
      if (!filePath) return null;
      await engine.call('saveReport', corpusId, format, filePath);
      return filePath;
    },
    getSettings: () => engine.call('getSettings'),
    changeSettings: async (changes) => {
      const found = changes.model ? await engine.call('findModelElsewhere', changes.model) : null;
      if (!changes.model || !found) return engine.call('changeSettings', changes);
      const { who } = found.elsewhere;
      // Only a person may decide that code leaves the computer, so the page neither asks nor answers.
      const { response } = await dialog.showMessageBox(focusedWindow(), {
        type: 'warning',
        message: `Send your files to ${who}?`,
        detail: `${found.name} is not on this computer. To review a project, Linie sends it the content of the files. That holds for every project you check from now on, also for code that is not yours to share.\n\nLinie hides passwords and keys that its fixed checks know. It can miss others.\n\nWhat happens to the files there is between you and ${who}. It can cost money or use up your plan.`,
        buttons: [`Send files to ${who}`, 'Cancel'],
        defaultId: 1,
        cancelId: 1,
      });
      if (response === 0) await engine.call('useModelElsewhere', changes.model);
    },
    manageModels: async (request) => {
      if (request.action !== 'pick-files') return engine.call('manageModels', request);
      const { filePaths } = await dialog.showOpenDialog(focusedWindow(), {
        title: 'Choose the files of a model',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'GGUF models', extensions: ['gguf'] }],
      });
      if (filePaths.length === 0) return { ok: true, value: null };
      return engine.call('reviewModelFiles', filePaths);
    },
    // The UI asks this all the time, and only to look must not start a stopped engine again.
    getAiActivity: async () => (engine.isRunning ? engine.call('getAiActivity') : null),
    getNetworkLog: () => engine.call('getNetworkLog'),
    search: (text) => engine.call('search', text),
    getCatalogTopics: (catalog) => engine.call('getCatalogTopics', catalog),
    getCatalogPage: (catalog, request) => engine.call('getCatalogPage', catalog, request),
    getCatalogArticle: (catalog, id) => engine.call('getCatalogArticle', catalog, id),
    searchCatalog: (catalog, text) => engine.call('searchCatalog', catalog, text),
    getReference: () => engine.call('getReference'),
    findReferenceUpdate: () => engine.call('findReferenceUpdate'),
    updateReference: () => engine.call('updateReference'),
    listInvestigations: (corpusId) => engine.call('listInvestigations', corpusId),
    getInvestigation: (id) => engine.call('getInvestigation', id),
    startInvestigation: (corpusId, about) => engine.call('startInvestigation', corpusId, about),
    renameInvestigation: (id, title) => engine.call('renameInvestigation', id, title),
    removeInvestigation: (id) => engine.call('removeInvestigation', id),
    attachFiles: async (id) => {
      const { filePaths } = await dialog.showOpenDialog(focusedWindow(), {
        title: 'Choose files to attach, such as logs',
        buttonLabel: 'Attach',
        properties: ['openFile', 'multiSelections'],
      });
      return filePaths.length === 0 ? [] : engine.call('attachFiles', id, filePaths);
    },
    attachDroppedFiles: async (id, paths) => {
      // A page that was taken over could name any file here, so the user decides.
      const names = paths.map((path) => `${printable(basename(path))}\n    ${printable(path)}`);
      const { response } = await dialog.showMessageBox(focusedWindow(), {
        type: 'question',
        message: paths.length === 1 ? 'Attach this file?' : `Attach these ${paths.length} files?`,
        detail: `${names.join('\n')}\n\nLinie copies them into its data directory. The model reads them with Linie's tools, on this computer.`,
        buttons: ['Attach', 'Cancel'],
        cancelId: 1,
        defaultId: 1,
      });
      return response === 0 ? engine.call('attachFiles', id, paths) : [];
    },
    detachFiles: (id, attachmentIds) => engine.call('detachFiles', id, attachmentIds),
    askInvestigation: (id, text, attachments) =>
      engine.call('askInvestigation', id, text, attachments),
    stopInvestigation: (id) => engine.call('stopInvestigation', id),
    getInvestigationReport: (id) => engine.call('getInvestigationReport', id),
    saveInvestigationReport: async (id, format) => {
      const { filePath } = await dialog.showSaveDialog(focusedWindow(), {
        title: 'Save remediation report',
        defaultPath: `remediation-report.${format}`,
        filters: [{ name: FORMAT_NAMES[format], extensions: [format] }],
      });
      if (!filePath) return null;
      await engine.call('saveInvestigationReport', id, format, filePath);
      return filePath;
    },
    saveInvestigationTrace: async (id) => {
      const { filePath } = await dialog.showSaveDialog(focusedWindow(), {
        title: 'Save the trace of every tool call',
        defaultPath: 'linie-trace.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (!filePath) return null;
      await engine.call('saveInvestigationTrace', id, filePath);
      return filePath;
    },
  };

  for (const [method, channel] of Object.entries(HOST_CHANNELS) as [HostMethod, string][]) {
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      assertTrustedSender(event);
      const parsed = HOST_REQUESTS[method].safeParse(args);
      if (!parsed.success) throw new Error('Refused a malformed IPC call');
      try {
        const run = methods[method] as (...args: unknown[]) => Promise<unknown>;
        return { ok: true, value: await run(...parsed.data) };
      } catch (error) {
        return { ok: false, message: (error as Error).message };
      }
    });
  }
}

function focusedWindow(): BrowserWindow {
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  if (!window) throw new Error('There is no window to show a dialog in');
  return window;
}
