import type { Page } from '../util/pagination.js';
import { maybeOne, query } from './db.js';

export interface Customer {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  notes: string | null;
  createdAt: Date;
}

const COLUMNS = 'id, name, email, phone, address, city, notes, created_at AS "createdAt"';

/** `%` and `_` mean something to LIKE. In what someone typed they are just characters. */
function literal(text: string): string {
  return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

export async function list(tenantId: string, search: string | undefined, page: Page): Promise<Customer[]> {
  const args: unknown[] = [tenantId];
  let matches = '';
  if (search) {
    args.push(`%${literal(search)}%`);
    matches = `AND (name ILIKE $2 OR email ILIKE $2 OR city ILIKE $2)`;
  }
  const limit = `$${args.push(page.limit + 1)}`;
  const offset = `$${args.push(page.offset)}`;
  const { rows } = await query<Customer>(
    `SELECT ${COLUMNS} FROM customers
      WHERE account_id = $1 ${matches}
      ORDER BY name, id LIMIT ${limit} OFFSET ${offset}`,
    args,
  );
  return rows;
}

export function find(tenantId: string, id: string): Promise<Customer | null> {
  return maybeOne<Customer>(`SELECT ${COLUMNS} FROM customers WHERE account_id = $1 AND id = $2`, [
    tenantId,
    id,
  ]);
}

export interface CustomerFields {
  name: string;
  email?: string | undefined;
  phone?: string | undefined;
  address?: string | undefined;
  city?: string | undefined;
  notes?: string | undefined;
}

export async function insert(tenantId: string, fields: CustomerFields): Promise<Customer> {
  const { rows } = await query<Customer>(
    `INSERT INTO customers (account_id, name, email, phone, address, city, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
  RETURNING ${COLUMNS}`,
    [
      tenantId,
      fields.name,
      fields.email ?? null,
      fields.phone ?? null,
      fields.address ?? null,
      fields.city ?? null,
      fields.notes ?? null,
    ],
  );
  return rows[0] as Customer;
}

const PATCHABLE = ['name', 'email', 'phone', 'address', 'city', 'notes'] as const;

export async function update(
  tenantId: string,
  id: string,
  patch: Partial<CustomerFields>,
): Promise<Customer | null> {
  const sets: string[] = [];
  const args: unknown[] = [tenantId, id];
  for (const column of PATCHABLE) {
    if (patch[column] !== undefined) sets.push(`${column} = $${args.push(patch[column])}`);
  }
  if (sets.length === 0) return find(tenantId, id);
  return maybeOne<Customer>(
    `UPDATE customers SET ${sets.join(', ')} WHERE account_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
    args,
  );
}

/** A customer with work orders stays, so that the orders keep their name and address. */
export async function remove(tenantId: string, id: string): Promise<'removed' | 'in use' | 'missing'> {
  const used = await maybeOne('SELECT 1 FROM orders WHERE account_id = $1 AND customer_id = $2 LIMIT 1', [
    tenantId,
    id,
  ]);
  if (used) return 'in use';
  const { rowCount } = await query('DELETE FROM customers WHERE account_id = $1 AND id = $2', [
    tenantId,
    id,
  ]);
  return rowCount === 1 ? 'removed' : 'missing';
}
