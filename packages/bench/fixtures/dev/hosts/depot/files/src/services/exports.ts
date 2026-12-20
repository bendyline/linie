import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { config } from '../config/index.js';
import { notFound } from '../http/errors.js';
import { query } from '../repositories/db.js';
import { toCsv } from '../util/csv.js';
import { safeJoin } from '../util/paths.js';
import { nextDay, parseDay } from '../util/time.js';

export interface ExportRow {
  reference: string;
  title: string;
  status: string;
  customer: string;
  technician: string | null;
  scheduledFor: Date | null;
  updatedAt: Date;
}

const MAX_ROWS = 50_000;

/** The work orders of an account that were made or changed on one day, in UTC. */
export async function ordersOfDay(tenantId: string, day: string): Promise<ExportRow[]> {
  const from = parseDay(day);
  if (!from) throw new Error('Not a day');
  const { rows } = await query<ExportRow>(
    `SELECT o.reference, o.title, o.status, c.name AS customer, u.name AS technician,
            o.scheduled_for AS "scheduledFor", o.updated_at AS "updatedAt"
       FROM orders o
       JOIN customers c ON c.id = o.customer_id
       LEFT JOIN users u ON u.id = o.assigned_to
      WHERE o.account_id = $1 AND o.updated_at >= $2 AND o.updated_at < $3
      ORDER BY o.updated_at, o.id
      LIMIT $4`,
    [tenantId, from, nextDay(from), MAX_ROWS],
  );
  return rows;
}

const HEADER = ['Reference', 'Title', 'Status', 'Customer', 'Technician', 'Scheduled for', 'Changed'];

export function toExportCsv(rows: readonly ExportRow[]): string {
  return toCsv(
    HEADER,
    rows.map((row) => [
      row.reference,
      row.title,
      row.status,
      row.customer,
      row.technician,
      row.scheduledFor ? row.scheduledFor.toISOString() : null,
      row.updatedAt.toISOString(),
    ]),
  );
}

/** What an export file is called: the prefix of the account, the day, and .csv. */
const EXPORT_NAME = /^[a-z0-9][a-z0-9-]{0,39}-\d{4}-\d{2}-\d{2}\.csv$/;

export interface ExportFile {
  name: string;
  sizeBytes: number;
  writtenAt: Date;
}

/** The export files of an account, the newest first. */
export async function listFiles(tenantId: string): Promise<ExportFile[]> {
  const folder = safeJoin(config.storage.exports, tenantId);
  const names = await readdir(folder).catch(() => [] as string[]);
  const files: ExportFile[] = [];
  for (const name of names) {
    if (!EXPORT_NAME.test(name)) continue;
    const info = await stat(safeJoin(folder, name)).catch(() => null);
    if (info?.isFile()) files.push({ name, sizeBytes: info.size, writtenAt: info.mtime });
  }
  return files.sort((a, b) => b.writtenAt.getTime() - a.writtenAt.getTime());
}

/** One export file of an account, to send as a download. */
export async function openFile(
  tenantId: string,
  name: string,
): Promise<{ file: ExportFile; content: Readable }> {
  if (!EXPORT_NAME.test(name)) throw notFound('export');
  const path = safeJoin(config.storage.exports, tenantId, name);
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) throw notFound('export');
  return {
    file: { name, sizeBytes: info.size, writtenAt: info.mtime },
    content: createReadStream(path),
  };
}
