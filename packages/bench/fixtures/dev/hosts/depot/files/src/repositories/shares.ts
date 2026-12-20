import { maybeOne, query } from './db.js';

/** A link that opens one work order to a customer. */
export interface Share {
  id: string;
  tenantId: string;
  orderId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

const COLUMNS = `id, account_id AS "tenantId", order_id AS "orderId", expires_at AS "expiresAt",
  revoked_at AS "revokedAt", created_at AS "createdAt"`;

export interface NewShare {
  orderId: string;
  tokenHash: string;
  createdBy: string;
  expiresAt: Date;
}

export async function insert(tenantId: string, share: NewShare): Promise<Share> {
  const { rows } = await query<Share>(
    `INSERT INTO shares (account_id, order_id, token_hash, created_by, expires_at)
     VALUES ($1, $2, $3, $4, $5)
  RETURNING ${COLUMNS}`,
    [tenantId, share.orderId, share.tokenHash, share.createdBy, share.expiresAt],
  );
  return rows[0] as Share;
}

/** The share of a token, by the hash of the token. Also one that has ended: the caller looks. */
export function findByTokenHash(tokenHash: string): Promise<Share | null> {
  return maybeOne<Share>(`SELECT ${COLUMNS} FROM shares WHERE token_hash = $1`, [tokenHash]);
}

export async function listForOrder(tenantId: string, orderId: string): Promise<Share[]> {
  const { rows } = await query<Share>(
    `SELECT ${COLUMNS} FROM shares
      WHERE account_id = $1 AND order_id = $2 ORDER BY created_at DESC`,
    [tenantId, orderId],
  );
  return rows;
}

export async function revoke(tenantId: string, orderId: string, id: string): Promise<boolean> {
  const { rowCount } = await query(
    `UPDATE shares SET revoked_at = now()
      WHERE account_id = $1 AND order_id = $2 AND id = $3 AND revoked_at IS NULL`,
    [tenantId, orderId, id],
  );
  return rowCount === 1;
}

export async function deleteEnded(before: Date): Promise<number> {
  const { rowCount } = await query(
    'DELETE FROM shares WHERE expires_at < $1 OR revoked_at < $1',
    [before],
  );
  return rowCount;
}
