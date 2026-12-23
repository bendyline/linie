import { constants, accessSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import type { Program } from '@bendyline/linie';

export interface FindOptions {
  path?: string | undefined;
  platform?: NodeJS.Platform;
  home?: string;
  /** Where Windows keeps programs. */
  programFiles?: string | undefined;
  localAppData?: string | undefined;
}

/**
 * Where a program is, or null when it is not on this computer. An app started from the Finder
 * gets a short `PATH`, so the usual folders are searched as well. Links are kept as they are,
 * so that an update of the program does not move it.
 */
export function findProgram(program: Program, options: FindOptions = {}): string | null {
  const {
    path = process.env.PATH ?? '',
    platform = process.platform,
    home = homedir(),
    programFiles = process.env.ProgramFiles,
    localAppData = process.env.LOCALAPPDATA,
  } = options;
  const windows = platform === 'win32';
  const usual = windows
    ? [
        programFiles && join(programFiles, 'GitHub CLI'),
        programFiles && join(programFiles, 'Git', 'cmd'),
        localAppData && join(localAppData, 'Programs', 'Git', 'cmd'),
      ]
    : [
        '/opt/homebrew/bin',
        '/usr/local/bin',
        join(home, '.local', 'bin'),
        '/home/linuxbrew/.linuxbrew/bin',
        '/opt/local/bin',
        '/snap/bin',
        '/usr/bin',
        '/bin',
      ];
  let folders = [...path.split(delimiter), ...usual].filter(
    (folder): folder is string => typeof folder === 'string' && isAbsolute(folder),
  );
  // On a Mac without the developer tools, /usr/bin/git only offers to install them.
  if (platform === 'darwin') {
    folders = [...folders.filter((item) => item !== '/usr/bin'), '/usr/bin'];
  }
  const name = windows ? `${program}.exe` : program;
  for (const folder of new Set(folders)) {
    const candidate = join(folder, name);
    if (isProgram(candidate, windows)) return candidate;
  }
  return null;
}

export function isProgram(path: string, windows = process.platform === 'win32'): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    if (!windows) accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
