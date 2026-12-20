import type { Role } from '../auth/sessions.js';
import { maybeOne, query } from './db.js';

export interface User {
  id: string;
  accountId: string;
  email: string;
  name: string;
  role: Role;
  staff: boolean;
  deactivatedAt: Date | null;
  createdAt: Date;
}

/** Never the password hash. Only signing in reads that, through `findForSignIn`. */
const COLUMNS = `u.id, u.account_id AS "accountId", u.email, u.name, u.role, u.staff,
  u.deactivated_at AS "deactivatedAt", u.created_at AS "createdAt"`;

export async function list(tenantId: string): Promise<User[]> {
  const { rows } = await query<User>(
    `SELECT ${COLUMNS} FROM users u WHERE u.account_id = $1 ORDER BY u.name, u.id`,
    [tenantId],
  );
  return rows;
}

export function find(tenantId: string, id: string): Promise<User | null> {
  return maybeOne<User>(`SELECT ${COLUMNS} FROM users u WHERE u.account_id = $1 AND u.id = $2`, [
    tenantId,
    id,
  ]);
}

/** For a link in a mail, which is sent to an address and not within an account. */
export function findByEmail(email: string): Promise<User | null> {
  return maybeOne<User>(`SELECT ${COLUMNS} FROM users u WHERE u.email = $1`, [email]);
}

export interface SignIn extends User {
  passwordHash: string | null;
  accountSuspended: boolean;
}

export function findForSignIn(email: string): Promise<SignIn | null> {
  return maybeOne<SignIn>(
    `SELECT ${COLUMNS}, u.password_hash AS "passwordHash", a.suspended_at IS NOT NULL AS "accountSuspended"
       FROM users u JOIN accounts a ON a.id = u.account_id
      WHERE u.email = $1`,
    [email],
  );
}

/** A new user has no password yet. An invitation lets them set one. Null if the address is taken. */
export function insert(
  tenantId: string,
  fields: { email: string; name: string; role: Role },
): Promise<User | null> {
  return maybeOne<User>(
    `INSERT INTO users AS u (account_id, email, name, role)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO NOTHING
  RETURNING ${COLUMNS}`,
    [tenantId, fields.email, fields.name, fields.role],
  );
}

export function update(
  tenantId: string,
  id: string,
  patch: { name?: string | undefined; role?: Role | undefined },
): Promise<User | null> {
  return maybeOne<User>(
    `UPDATE users AS u SET name = COALESCE($3, u.name), role = COALESCE($4, u.role)
      WHERE u.account_id = $1 AND u.id = $2
  RETURNING ${COLUMNS}`,
    [tenantId, id, patch.name ?? null, patch.role ?? null],
  );
}

export async function setPasswordHash(id: string, hash: string): Promise<void> {
  await query('UPDATE users SET password_hash = $2 WHERE id = $1', [id, hash]);
}

export async function deactivate(tenantId: string, id: string): Promise<boolean> {
  const { rowCount } = await query(
    'UPDATE users SET deactivated_at = now() WHERE account_id = $1 AND id = $2 AND deactivated_at IS NULL',
    [tenantId, id],
  );
  return rowCount === 1;
}

/** An account must keep someone who can manage it. */
export async function countAdmins(tenantId: string): Promise<number> {
  const row = await maybeOne<{ count: string }>(
    `SELECT count(*) AS count FROM users
      WHERE account_id = $1 AND role = 'admin' AND deactivated_at IS NULL`,
    [tenantId],
  );
  return Number(row?.count ?? 0);
}
