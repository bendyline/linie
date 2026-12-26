import { basename } from 'node:path';
import {
  type Attachment,
  HOST_CHANNELS,
  HOST_REQUESTS,
  type HostMethod,
  type LinieHost,
  REPORT_KINDS,
  type ReportFormat,
  bytes,
  printable,
} from '@bendyline/linie';
import { BrowserWindow, app, dialog, ipcMain } from 'electron';
import type { EngineClient } from './engine-client.ts';
import { assertTrustedSender } from './ipc-authority.ts';

const FORMAT_NAMES: Record<ReportFormat, string> = {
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
    compareBranch: (corpusId, base, head) => engine.call('compareBranch', corpusId, base, head),
    checkUncommitted: (corpusId, staged) => engine.call('checkUncommitted', corpusId, staged),
    listPullRequests: (corpusId) => engine.call('listPullRequests', corpusId),
    checkPullRequest: (corpusId, number) => engine.call('checkPullRequest', corpusId, number),
    getFindingCommit: (corpusId, fingerprint) =>
      engine.call('getFindingCommit', corpusId, fingerprint),
    connectGitHub: async () => {
      const path = await engine.call('findProgram', 'gh');
      if (!path) {
        throw new Error(
          'Linie cannot find gh. Install it from cli.github.com, sign in, and try again.',
        );
      }
      // gh holds a sign-in and reaches the network, so only a person may let Linie run it.
      const { response } = await dialog.showMessageBox(focusedWindow(), {
        type: 'question',
        message: 'Let Linie use gh to read from GitHub?',
        detail: `${printable(path)}\n\nLinie asks gh only to read: the pull requests of a project's repository, and the files they change. It starts gh in an empty folder, never in a project, and records each request in the network log. gh keeps your sign-in, and GitHub decides what it may read.\n\nThis holds for every project, until you disconnect it in the settings. gh is a program of GitHub's. Linie does not put it in a sandbox.`,
        buttons: ['Use gh', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
      });
      return response === 0 ? engine.call('useProgram', 'gh', path) : null;
    },
    allowGit: async () => {
      const path = await engine.call('findProgram', 'git');
      if (!path)
        throw new Error('Linie cannot find git. Install it from git-scm.com, and try again.');
      const { response } = await dialog.showMessageBox(focusedWindow(), {
        type: 'question',
        message: 'Let git read repositories that Linie cannot?',
        detail: `${printable(path)}\n\nLinie reads most repositories itself. It cannot yet read those that name objects with SHA-256, or keep their branches in a reftable. For those, it can run git with a fixed list of commands that only read: without your settings, hooks or the network.\n\nGit does not run in a repository whose own settings would start a program. This holds for every project, until you turn it off in the settings.`,
        buttons: ['Let git read them', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
      });
      if (response !== 0) return false;
      await engine.call('useProgram', 'git', path);
      return true;
    },
    forgetProgram: (program) => engine.call('forgetProgram', program),
    getScanners: () => engine.call('getScanners'),
    addScanner: async (id) => {
      const scanner = (await engine.call('getScanners')).find((item) => item.id === id);
      if (!scanner) throw new Error('Linie does not know this scanner.');
      const { name, version, what, origin, license, downloadBytes, problem } = scanner;
      if (downloadBytes === null) throw new Error(`${problem}.`);
      // It is a program from the internet, so only a person may let Linie download and run it.
      const { response } = await dialog.showMessageBox(focusedWindow(), {
        type: 'question',
        message: `Download ${name} and check your projects with it?`,
        detail: `${what}\n\nLinie downloads ${name} ${version} from ${origin} (${bytes(downloadBytes)}, ${license} license), and uses it only if it is exactly the one that Linie knows. ${name} is a program of others. It runs in a sandbox of macOS: it reads copies of your files, and can reach neither the network nor your other files.\n\nThis holds for every project, until you remove it in the settings.`,
        buttons: [`Add ${name}`, 'Cancel'],
        defaultId: 1,
        cancelId: 1,
      });
      if (response !== 0) return false;
      await engine.call('useScanner', id);
      return true;
    },
    removeScanner: (id) => engine.call('removeScanner', id),
    assess: (corpusId) => engine.call('assess', corpusId),
    stopScan: (corpusId) => engine.call('stopScan', corpusId),
    getResult: (corpusId) => engine.call('getResult', corpusId),
    getFileChanges: (corpusId) => engine.call('getFileChanges', corpusId),
    getFiles: (corpusId) => engine.call('getFiles', corpusId),
    getFile: (corpusId, path) => engine.call('getFile', corpusId, path),
    decideFinding: (...args) => engine.call('decideFinding', ...args),
    getWording: (corpusId) => engine.call('getWording', corpusId),
    allowWording: (...args) => engine.call('allowWording', ...args),
    disallowWording: (...args) => engine.call('disallowWording', ...args),
    getReport: (corpusId, type) => engine.call('getReport', corpusId, type),
    saveReport: async (corpusId, type, format) => {
      const { name, fileName } = REPORT_KINDS[type];
      const { filePath } = await dialog.showSaveDialog(focusedWindow(), {
        title: `Save ${name.toLowerCase()}`,
        defaultPath: `${fileName}.${format}`,
        filters: [{ name: FORMAT_NAMES[format], extensions: [format] }],
      });
      if (!filePath) return null;
      await engine.call('saveReport', corpusId, type, format, filePath);
      return filePath;
    },
    readWorkList: async (corpusId) => {
      const { filePaths } = await dialog.showOpenDialog(focusedWindow(), {
        title: 'Choose a work list that was worked on',
        buttonLabel: 'Read answers',
        properties: ['openFile'],
        filters: [{ name: 'Work lists', extensions: ['md', 'json'] }],
      });
      return filePaths[0] === undefined
        ? null
        : engine.call('readWorkList', corpusId, filePaths[0]);
    },
    keepAnswers: (...args) => engine.call('keepAnswers', ...args),
    forgetAnswer: (...args) => engine.call('forgetAnswer', ...args),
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
    getGezelState: () => engine.call('getGezelState'),
    // Linie asks nothing here: the user approves it in Gezel, with a code that no page can type in.
    connectGezel: () => engine.call('connectGezel'),
    disconnectGezel: () => engine.call('disconnectGezel'),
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
