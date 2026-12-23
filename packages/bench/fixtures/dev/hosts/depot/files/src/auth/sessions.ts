import { config } from '../config/index.js';
import { maybeOne, query } from '../repositories/db.js';
import { hashToken, secureToken } from '../util/crypto.js';
import { daysFromNow } from '../util/time.js';

export type Role = 'member' | 'dispatcher' | 'admin' | 'billing-admin';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** Works for us, not for a customer. Staff see every account. */
  staff: boolean;
}

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  timezone: string;
}

export interface Session {
  user: SessionUser;
  tenant: Tenant;
  expiresAt: Date;
}

interface Row {
  user_id: string;
  email: string;
  user_name: string;
  role: Role;
  staff: boolean;
  account_id: string;
  slug: string;
  account_name: string;
  timezone: string;
  expires_at: Date;
}

/** Starts a session and returns its token, which goes into the cookie and nowhere else. */
export async function open(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = secureToken(32);
  const expiresAt = daysFromNow(config.sessions.days);
  await query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [
    hashToken(token),
    userId,
    expiresAt,
  ]);
  return { token, expiresAt };
}

/** The session of a token, unless it has ended, its user was deactivated or the account is suspended. */
export async function find(token: string): Promise<Session | null> {
  const row = await maybeOne<Row>(
    `SELECT u.id AS user_id, u.email, u.name AS user_name, u.role, u.staff,
            a.id AS account_id, a.slug, a.name AS account_name, a.timezone, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN accounts a ON a.id = u.account_id
      WHERE s.token_hash = $1
        AND s.expires_at > now()
        AND u.deactivated_at IS NULL
        AND a.suspended_at IS NULL`,
    [hashToken(token)],
  );
  if (!row) return null;
  return {
    user: {
      id: row.user_id,
      email: row.email,
      name: row.user_name,
      role: row.role,
      staff: row.staff,
    },
    tenant: { id: row.account_id, slug: row.slug, name: row.account_name, timezone: row.timezone },
    expiresAt: row.expires_at,
  };
}

export async function close(token: string): Promise<void> {
  await query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
}

/** After a new password, or when a user is deactivated. */
export async function closeAllOf(userId: string): Promise<void> {
  await query('DELETE FROM sessions WHERE user_id = $1', [userId]);
}

export async function deleteExpired(): Promise<number> {
  const { rowCount } = await query('DELETE FROM sessions WHERE expires_at <= now()', []);
  return rowCount;
}
