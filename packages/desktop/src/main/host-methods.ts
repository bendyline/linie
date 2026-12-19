import {
  HOST_CHANNELS,
  HOST_REQUESTS,
  type HostMethod,
  type LinieHost,
  type SavedReportFormat,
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

/** Handle every call the UI can make. Each is checked for sender and arguments first. */
export function registerHostMethods(engine: EngineClient): void {
  const methods: Omit<LinieHost, 'onEvent'> = {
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
    changeSettings: (changes) => engine.call('changeSettings', changes),
    listModels: () => engine.call('listModels'),
    downloadModel: (modelId) => engine.call('downloadModel', modelId),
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
