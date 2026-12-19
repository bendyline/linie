import fs from 'node:fs';
import path from 'node:path';

const FALLBACKS = ['/usr/bin/git', '/opt/homebrew/bin/git', '/usr/local/bin/git'];

function candidates(searchPath: string | undefined): string[] {
  const fromPath = (searchPath ?? '')
    .split(path.delimiter)
    .filter((folder) => path.isAbsolute(folder))
    .map((folder) => path.join(folder, 'git'));
  return [...new Set([...fromPath, ...FALLBACKS])];
}

/** The git to use: the first one on the user's own PATH, then the usual places. */
export function locateGit(): string | null {
  for (const candidate of candidates(process.env.PATH)) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Not there. Try the next one.
    }
  }
  return null;
}
