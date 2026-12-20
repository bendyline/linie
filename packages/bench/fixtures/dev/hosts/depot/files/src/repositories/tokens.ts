import { maybeOne, query } from './db.js';

export type TokenKind = 'reset' | 'invite';

export interface NewToken {
  userId: string;
  kind: TokenKind;
  /** The hash of the token. The token itself is not kept. */
  hash: string;
  expiresAt: Date;
}

export async function insert({ userId, kind, hash, expiresAt }: NewToken): Promise<void> {
  await query(
    'INSERT INTO tokens (token_hash, user_id, kind, expires_at) VALUES ($1, $2, $3, $4)',
    [hash, userId, kind, expiresAt],
  );
}

/** Removes a token and says whose it was. A second request with the same token finds nothing. */
export async function take(kind: TokenKind, hash: string): Promise<string | null> {
  const row = await maybeOne<{ user_id: string }>(
    `DELETE FROM tokens
      WHERE token_hash = $1 AND kind = $2 AND expires_at > now()
  RETURNING user_id`,
    [hash, kind],
  );
  return row?.user_id ?? null;
}

export async function deleteFor(userId: string, kind: TokenKind): Promise<void> {
  await query('DELETE FROM tokens WHERE user_id = $1 AND kind = $2', [userId, kind]);
}

export async function deleteExpired(): Promise<number> {
  const { rowCount } = await query('DELETE FROM tokens WHERE expires_at <= now()', []);
  return rowCount;
}
