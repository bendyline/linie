import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The permission that the user's own Gezel gave Linie, in a file that only this user can read.
 * Whoever has it can use the user's models and keys in Gezel, so it never reaches a page, a log
 * or a report.
 */
export function gezelPermission(linieHome: string) {
  const path = join(linieHome, 'gezel-permission');
  return {
    load: async () => {
      const text = await readFile(path, 'utf8').catch(() => '');
      return text.trim() || null;
    },
    save: async (_appId: string, permission: string) => {
      const next = `${path}.new`;
      await rm(next, { force: true });
      await writeFile(next, `${permission}\n`, { mode: 0o600 });
      await rename(next, path);
    },
    delete: () => rm(path, { force: true }),
  };
}
