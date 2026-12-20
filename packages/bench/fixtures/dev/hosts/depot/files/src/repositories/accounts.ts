import { maybeOne, query } from './db.js';

export interface Account {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  /** The start of the names of the nightly export files. */
  exportPrefix: string;
  invoiceFooter: string | null;
  notifyCustomers: boolean;
  suspendedAt: Date | null;
  createdAt: Date;
}

const COLUMNS = `id, slug, name, timezone, export_prefix AS "exportPrefix",
  invoice_footer AS "invoiceFooter", notify_customers AS "notifyCustomers",
  suspended_at AS "suspendedAt", created_at AS "createdAt"`;

export function find(id: string): Promise<Account | null> {
  return maybeOne<Account>(`SELECT ${COLUMNS} FROM accounts WHERE id = $1`, [id]);
}

export function findBySlug(slug: string): Promise<Account | null> {
  return maybeOne<Account>(`SELECT ${COLUMNS} FROM accounts WHERE slug = $1`, [slug]);
}

export async function listAll(limit: number, offset: number): Promise<Account[]> {
  const { rows } = await query<Account>(
    `SELECT ${COLUMNS} FROM accounts ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
    [limit, offset],
  );
  return rows;
}

export async function listActiveIds(): Promise<string[]> {
  const { rows } = await query<{ id: string }>(
    'SELECT id FROM accounts WHERE suspended_at IS NULL ORDER BY id',
    [],
  );
  return rows.map((row) => row.id);
}

/** A new account starts with the settings that the table gives it. Null if the slug is taken. */
export function insert(fields: { slug: string; name: string }): Promise<Account | null> {
  return maybeOne<Account>(
    `INSERT INTO accounts (slug, name) VALUES ($1, $2)
     ON CONFLICT (slug) DO NOTHING
  RETURNING ${COLUMNS}`,
    [fields.slug, fields.name],
  );
}

export interface Settings {
  name: string;
  timezone: string;
  exportPrefix: string;
  invoiceFooter?: string | undefined;
  notifyCustomers: boolean;
}

/** What an account admin can change. Called with settings that the settings form has checked. */
export function updateSettings(tenantId: string, settings: Settings): Promise<Account | null> {
  return maybeOne<Account>(
    `UPDATE accounts
        SET name = $2, timezone = $3, export_prefix = $4, invoice_footer = $5, notify_customers = $6
      WHERE id = $1
  RETURNING ${COLUMNS}`,
    [
      tenantId,
      settings.name,
      settings.timezone,
      settings.exportPrefix,
      settings.invoiceFooter ?? null,
      settings.notifyCustomers,
    ],
  );
}

export async function setSuspended(id: string, suspended: boolean): Promise<boolean> {
  const { rowCount } = await query(
    'UPDATE accounts SET suspended_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE id = $1',
    [id, suspended],
  );
  return rowCount === 1;
}
