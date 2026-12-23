import { readdir, rm, stat } from 'node:fs/promises';
import { deleteExpired as deleteExpiredSessions } from '../auth/sessions.js';
import { config } from '../config/index.js';
import * as accounts from '../repositories/accounts.js';
import * as jobs from '../repositories/jobs.js';
import * as shares from '../repositories/shares.js';
import * as tokens from '../repositories/tokens.js';
import { log } from '../util/log.js';
import { safeJoin } from '../util/paths.js';
import { daysAgo } from '../util/time.js';

const EXPORT_FILE = /\.csv$/;

/** Removes the export files of an account that are older than we promise to keep them. */
async function removeOldExports(accountId: string, before: Date): Promise<number> {
  const folder = safeJoin(config.storage.exports, accountId);
  const names = await readdir(folder).catch(() => [] as string[]);
  let removed = 0;
  for (const name of names) {
    if (!EXPORT_FILE.test(name)) continue;
    const file = safeJoin(folder, name);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile() || info.mtime >= before) continue;
    await rm(file, { force: true });
    removed += 1;
  }
  return removed;
}

/** Once a night: what has ended and nobody needs any more. */
export async function cleanup(): Promise<void> {
  const sessions = await deleteExpiredSessions();
  const expiredTokens = await tokens.deleteExpired();
  const endedShares = await shares.deleteEnded(daysAgo(30));
  const finishedJobs = await jobs.deleteFinishedBefore(daysAgo(14));

  let exports = 0;
  const before = daysAgo(config.storage.keepExportsDays);
  for (const accountId of await accounts.listActiveIds()) {
    exports += await removeOldExports(accountId, before);
  }
  log.info('cleanup done', { sessions, expiredTokens, endedShares, finishedJobs, exports });
}
