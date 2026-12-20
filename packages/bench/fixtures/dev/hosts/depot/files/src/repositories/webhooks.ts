import { maybeOne, query } from './db.js';

export interface Webhook {
  id: string;
  accountId: string;
  url: string;
  events: string[];
  /** Signs each delivery, so that the receiver knows it is from us. */
  secret: string;
  createdAt: Date;
}

const COLUMNS = 'id, account_id AS "accountId", url, events, secret, created_at AS "createdAt"';

export async function list(tenantId: string): Promise<Webhook[]> {
  const { rows } = await query<Webhook>(
    `SELECT ${COLUMNS} FROM webhooks WHERE account_id = $1 ORDER BY created_at`,
    [tenantId],
  );
  return rows;
}

export function find(tenantId: string, id: string): Promise<Webhook | null> {
  return maybeOne<Webhook>(`SELECT ${COLUMNS} FROM webhooks WHERE account_id = $1 AND id = $2`, [
    tenantId,
    id,
  ]);
}

export async function listForEvent(tenantId: string, event: string): Promise<Webhook[]> {
  const { rows } = await query<Webhook>(
    `SELECT ${COLUMNS} FROM webhooks WHERE account_id = $1 AND $2 = ANY (events)`,
    [tenantId, event],
  );
  return rows;
}

export async function count(tenantId: string): Promise<number> {
  const row = await maybeOne<{ count: string }>(
    'SELECT count(*) AS count FROM webhooks WHERE account_id = $1',
    [tenantId],
  );
  return Number(row?.count ?? 0);
}

export interface NewWebhook {
  url: string;
  events: readonly string[];
  secret: string;
  createdBy: string;
}

export async function insert(tenantId: string, hook: NewWebhook): Promise<Webhook> {
  const { rows } = await query<Webhook>(
    `INSERT INTO webhooks (account_id, url, events, secret, created_by)
     VALUES ($1, $2, $3, $4, $5)
  RETURNING ${COLUMNS}`,
    [tenantId, hook.url, [...hook.events], hook.secret, hook.createdBy],
  );
  return rows[0] as Webhook;
}

export async function remove(tenantId: string, id: string): Promise<boolean> {
  const { rowCount } = await query('DELETE FROM webhooks WHERE account_id = $1 AND id = $2', [
    tenantId,
    id,
  ]);
  return rowCount === 1;
}

export interface Delivery {
  event: string;
  status: number | null;
  error: string | null;
  createdAt: Date;
}

export async function recordDelivery(
  hookId: string,
  event: string,
  result: { status: number | null; error: string | null },
): Promise<void> {
  await query(
    'INSERT INTO webhook_deliveries (webhook_id, event, status, error) VALUES ($1, $2, $3, $4)',
    [hookId, event, result.status, result.error?.slice(0, 200) ?? null],
  );
}

export async function listDeliveries(tenantId: string, hookId: string): Promise<Delivery[]> {
  const { rows } = await query<Delivery>(
    `SELECT d.event, d.status, d.error, d.created_at AS "createdAt"
       FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id
      WHERE w.account_id = $1 AND w.id = $2
      ORDER BY d.id DESC LIMIT 50`,
    [tenantId, hookId],
  );
  return rows;
}
