import type { Page } from '../util/pagination.js';
import { maybeOne, query } from './db.js';

export type Status =
  | 'new'
  | 'scheduled'
  | 'in_progress'
  | 'done'
  | 'invoiced'
  | 'paid'
  | 'cancelled';

export interface Order {
  id: string;
  accountId: string;
  reference: string;
  customerId: string;
  title: string;
  description: string | null;
  status: Status;
  assignedTo: string | null;
  scheduledFor: Date | null;
  publicNotes: string | null;
  internalNotes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const COLUMNS = `o.id, o.account_id AS "accountId", o.reference, o.customer_id AS "customerId",
  o.title, o.description, o.status, o.assigned_to AS "assignedTo",
  o.scheduled_for AS "scheduledFor", o.public_notes AS "publicNotes",
  o.internal_notes AS "internalNotes", o.created_at AS "createdAt", o.updated_at AS "updatedAt"`;

/** What `?sort=` may name, and the column each stands for. */
const SORTABLE: Record<string, string> = {
  created: 'o.created_at',
  scheduled: 'o.scheduled_for',
  status: 'o.status',
  reference: 'o.reference',
};

export interface OrderFilter {
  status?: Status;
  customerId?: string;
  /** Only the orders of this technician. */
  assignedTo?: string;
  sort?: string;
  ascending?: boolean;
}

export async function list(tenantId: string, filter: OrderFilter, page: Page): Promise<Order[]> {
  const where = ['o.account_id = $1'];
  const args: unknown[] = [tenantId];
  if (filter.status) where.push(`o.status = $${args.push(filter.status)}`);
  if (filter.customerId) where.push(`o.customer_id = $${args.push(filter.customerId)}`);
  if (filter.assignedTo) where.push(`o.assigned_to = $${args.push(filter.assignedTo)}`);

  // The column comes from the list above, never from the request.
  const column = Object.hasOwn(SORTABLE, filter.sort ?? '') ? SORTABLE[filter.sort ?? ''] : SORTABLE.created;
  const direction = filter.ascending ? 'ASC' : 'DESC';
  const limit = `$${args.push(page.limit + 1)}`;
  const offset = `$${args.push(page.offset)}`;
  const { rows } = await query<Order>(
    `SELECT ${COLUMNS} FROM orders o
      WHERE ${where.join(' AND ')}
      ORDER BY ${column} ${direction} NULLS LAST, o.id
      LIMIT ${limit} OFFSET ${offset}`,
    args,
  );
  return rows;
}

export function find(tenantId: string, id: string): Promise<Order | null> {
  return maybeOne<Order>(`SELECT ${COLUMNS} FROM orders o WHERE o.account_id = $1 AND o.id = $2`, [
    tenantId,
    id,
  ]);
}

export interface NewOrder {
  reference: string;
  customerId: string;
  title: string;
  description?: string | undefined;
  assignedTo?: string | undefined;
  scheduledFor?: string | undefined;
}

export async function insert(tenantId: string, order: NewOrder): Promise<Order> {
  const { rows } = await query<Order>(
    `INSERT INTO orders AS o
            (account_id, reference, customer_id, title, description, assigned_to, scheduled_for, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
  RETURNING ${COLUMNS}`,
    [
      tenantId,
      order.reference,
      order.customerId,
      order.title,
      order.description ?? null,
      order.assignedTo ?? null,
      order.scheduledFor ?? null,
      order.scheduledFor ? 'scheduled' : 'new',
    ],
  );
  return rows[0] as Order;
}

/** The fields of an order that a change may name, and the column of each. */
const PATCHABLE = {
  title: 'title',
  description: 'description',
  assignedTo: 'assigned_to',
  scheduledFor: 'scheduled_for',
  publicNotes: 'public_notes',
  internalNotes: 'internal_notes',
} as const;
export type OrderPatch = Partial<Record<keyof typeof PATCHABLE, string>>;

export async function update(tenantId: string, id: string, patch: OrderPatch): Promise<Order | null> {
  const sets: string[] = [];
  const args: unknown[] = [tenantId, id];
  for (const [field, column] of Object.entries(PATCHABLE)) {
    const value = patch[field as keyof OrderPatch];
    if (value !== undefined) sets.push(`${column} = $${args.push(value)}`);
  }
  if (sets.length === 0) return find(tenantId, id);
  return maybeOne<Order>(
    `UPDATE orders AS o SET ${sets.join(', ')}, updated_at = now()
      WHERE o.account_id = $1 AND o.id = $2
  RETURNING ${COLUMNS}`,
    args,
  );
}

export async function setStatus(tenantId: string, id: string, status: Status): Promise<boolean> {
  const { rowCount } = await query(
    'UPDATE orders SET status = $3, updated_at = now() WHERE account_id = $1 AND id = $2',
    [tenantId, id, status],
  );
  return rowCount === 1;
}

export interface OrderEvent {
  kind: string;
  detail: string | null;
  userId: string | null;
  createdAt?: Date;
}

export async function addEvent(tenantId: string, orderId: string, event: OrderEvent): Promise<void> {
  await query(
    'INSERT INTO order_events (account_id, order_id, kind, detail, user_id) VALUES ($1, $2, $3, $4, $5)',
    [tenantId, orderId, event.kind, event.detail, event.userId],
  );
}

export async function listEvents(tenantId: string, orderId: string): Promise<OrderEvent[]> {
  const { rows } = await query<OrderEvent>(
    `SELECT kind, detail, user_id AS "userId", created_at AS "createdAt"
       FROM order_events WHERE account_id = $1 AND order_id = $2 ORDER BY id`,
    [tenantId, orderId],
  );
  return rows;
}
