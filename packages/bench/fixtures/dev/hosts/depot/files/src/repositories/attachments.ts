import { maybeOne, query } from './db.js';

export interface Attachment {
  id: string;
  accountId: string;
  orderId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  /** The name of the file in storage. It is made here and has nothing of `fileName` in it. */
  storedAs: string;
  createdAt: Date;
}

const COLUMNS = `id, account_id AS "accountId", order_id AS "orderId", file_name AS "fileName",
  content_type AS "contentType", size_bytes AS "sizeBytes", stored_as AS "storedAs",
  created_at AS "createdAt"`;

/** Any attachment of an account. The caller decides whether the person may see its order. */
export function find(tenantId: string, id: string): Promise<Attachment | null> {
  return maybeOne<Attachment>(`SELECT ${COLUMNS} FROM attachments WHERE account_id = $1 AND id = $2`, [
    tenantId,
    id,
  ]);
}

/** An attachment of one order, and of no other. */
export function findInOrder(orderId: string, id: string): Promise<Attachment | null> {
  return maybeOne<Attachment>(`SELECT ${COLUMNS} FROM attachments WHERE order_id = $1 AND id = $2`, [
    orderId,
    id,
  ]);
}

export async function listForOrder(tenantId: string, orderId: string): Promise<Attachment[]> {
  const { rows } = await query<Attachment>(
    `SELECT ${COLUMNS} FROM attachments
      WHERE account_id = $1 AND order_id = $2 ORDER BY created_at, id`,
    [tenantId, orderId],
  );
  return rows;
}

export interface NewAttachment {
  orderId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  storedAs: string;
  uploadedBy: string;
}

export async function insert(tenantId: string, file: NewAttachment): Promise<Attachment> {
  const { rows } = await query<Attachment>(
    `INSERT INTO attachments
            (account_id, order_id, file_name, content_type, size_bytes, stored_as, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
  RETURNING ${COLUMNS}`,
    [
      tenantId,
      file.orderId,
      file.fileName,
      file.contentType,
      file.sizeBytes,
      file.storedAs,
      file.uploadedBy,
    ],
  );
  return rows[0] as Attachment;
}

export function remove(tenantId: string, id: string): Promise<Attachment | null> {
  return maybeOne<Attachment>(
    `DELETE FROM attachments WHERE account_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
    [tenantId, id],
  );
}

export async function countForOrder(tenantId: string, orderId: string): Promise<number> {
  const row = await maybeOne<{ count: string }>(
    'SELECT count(*) AS count FROM attachments WHERE account_id = $1 AND order_id = $2',
    [tenantId, orderId],
  );
  return Number(row?.count ?? 0);
}
