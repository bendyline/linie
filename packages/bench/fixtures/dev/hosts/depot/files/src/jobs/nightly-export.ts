import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '../config/index.js';
import * as accounts from '../repositories/accounts.js';
import { ordersOfDay, toExportCsv } from '../services/exports.js';
import { log } from '../util/log.js';
import { isIsoDay } from '../util/time.js';
import type { Payloads } from './queue.js';

const EXPORT_ROOT = config.storage.exports;

/**
 * Writes the work orders that an account touched on one day to a CSV file in the folder of the
 * account. The file is called after the prefix in the settings of the account and the day, such as
 * `orders-2026-03-09.csv`.
 */
export async function nightlyExport(job: Payloads['nightly-export']): Promise<void> {
  const { accountId, day } = job;
  if (!isIsoDay(day)) throw new Error('nightly-export needs a day');
  const account = await accounts.find(accountId);
  if (!account || account.suspendedAt) return;

  const rows = await ordersOfDay(account.id, day);
  const folder = join(EXPORT_ROOT, account.id);
  await mkdir(folder, { recursive: true, mode: 0o750 });
  const target = join(EXPORT_ROOT, account.id, `${account.exportPrefix}-${day}.csv`);
  await writeFile(target, toExportCsv(rows), { mode: 0o640 });
  log.info('export written', { account: account.id, day, rows: rows.length });
}
