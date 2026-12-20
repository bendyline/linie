import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { config } from '../config/index.js';
import { safeJoin } from '../util/paths.js';

const ROOT = config.storage.attachments;

/**
 * Keeps the bytes of an upload in the folder of its account, under a name that is made here. What
 * the file was called on the uploader's computer is kept in the database, for showing only.
 */
export async function put(tenantId: string, bytes: Buffer): Promise<string> {
  const storedAs = randomUUID();
  const folder = safeJoin(ROOT, tenantId);
  await mkdir(folder, { recursive: true, mode: 0o750 });
  await writeFile(safeJoin(folder, storedAs), bytes, { mode: 0o640, flag: 'wx' });
  return storedAs;
}

export function open(tenantId: string, storedAs: string): Readable {
  return createReadStream(safeJoin(ROOT, tenantId, storedAs));
}

export async function remove(tenantId: string, storedAs: string): Promise<void> {
  await rm(safeJoin(ROOT, tenantId, storedAs), { force: true });
}
