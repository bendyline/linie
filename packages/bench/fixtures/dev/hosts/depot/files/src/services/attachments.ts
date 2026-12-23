import { config } from '../config/index.js';
import { HttpError, badRequest, conflict, notFound } from '../http/errors.js';
import * as repo from '../repositories/attachments.js';
import type { Attachment } from '../repositories/attachments.js';
import type { Share } from '../repositories/shares.js';
import * as storage from '../storage/files.js';
import { isUuid } from '../util/ids.js';
import { cleanFileName } from '../validation/text.js';

export type { Attachment };

/** What may be uploaded. Everything is sent back as a download, never shown in the page. */
export const CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain'];
const MAX_PER_ORDER = 40;

export interface Upload {
  fileName: string;
  contentType: string;
  bytes: Buffer;
}

export async function add(
  tenantId: string,
  orderId: string,
  uploadedBy: string,
  upload: Upload,
): Promise<Attachment> {
  if (!CONTENT_TYPES.includes(upload.contentType)) throw new HttpError(415, 'This kind of file is not accepted');
  if (upload.bytes.length === 0) throw badRequest('The file is empty');
  if (upload.bytes.length > config.storage.maxUploadBytes) throw new HttpError(413, 'The file is too large');
  if ((await repo.countForOrder(tenantId, orderId)) >= MAX_PER_ORDER) {
    throw conflict(`A work order holds at most ${MAX_PER_ORDER} files`);
  }
  const storedAs = await storage.put(tenantId, upload.bytes);
  return repo.insert(tenantId, {
    orderId,
    fileName: cleanFileName(upload.fileName),
    contentType: upload.contentType,
    sizeBytes: upload.bytes.length,
    storedAs,
    uploadedBy,
  });
}

/** An attachment of the account, by its id. */
export async function get(tenantId: string, id: string): Promise<Attachment> {
  const file = isUuid(id) ? await repo.find(tenantId, id) : null;
  if (!file) throw notFound('file');
  return file;
}

export function listForOrder(tenantId: string, orderId: string): Promise<Attachment[]> {
  return repo.listForOrder(tenantId, orderId);
}

/** An attachment for someone who came by a share link. */
export async function forShare(share: Share, id: string): Promise<Attachment> {
  if (!isUuid(id)) throw notFound('file');
  const file = await repo.findInOrder(share.orderId, id);
  if (!file) throw notFound('file');
  return file;
}

export async function remove(tenantId: string, id: string): Promise<void> {
  const file = isUuid(id) ? await repo.remove(tenantId, id) : null;
  if (!file) throw notFound('file');
  await storage.remove(tenantId, file.storedAs);
}

/** What a list shows of a file. Where it is kept is nobody's business. */
export function describe(file: Attachment): object {
  return {
    id: file.id,
    orderId: file.orderId,
    fileName: file.fileName,
    contentType: file.contentType,
    sizeBytes: file.sizeBytes,
    createdAt: file.createdAt,
  };
}
