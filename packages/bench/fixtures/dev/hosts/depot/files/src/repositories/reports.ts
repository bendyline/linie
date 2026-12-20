import type { Scope } from '../auth/scope.js';
import { query } from './db.js';

export interface Range {
  from?: Date | undefined;
  to?: Date | undefined;
}

interface Conditions {
  where: string;
  args: unknown[];
}

/**
 * The WHERE of a report over work orders, which are `o` in every query here. Each part of the scope
 * and of the range that is given adds a condition.
 */
function conditions(scope: Scope, range: Range): Conditions {
  const parts: string[] = [];
  const args: unknown[] = [];
  if (scope.tenantId) {
    parts.push(`o.account_id = $${args.push(scope.tenantId)}`);
  }
  if (range.from) {
    parts.push(`o.created_at >= $${args.push(range.from)}`);
  }
  if (range.to) {
    parts.push(`o.created_at < $${args.push(range.to)}`);
  }
  return { where: parts.length > 0 ? `WHERE ${parts.join(' AND ')}` : '', args };
}

export interface StatusCount {
  status: string;
  orders: number;
}

export async function ordersByStatus(scope: Scope, range: Range): Promise<StatusCount[]> {
  const { where, args } = conditions(scope, range);
  const { rows } = await query<{ status: string; orders: string }>(
    `SELECT o.status, count(*) AS orders FROM orders o ${where} GROUP BY o.status ORDER BY o.status`,
    args,
  );
  return rows.map((row) => ({ status: row.status, orders: Number(row.orders) }));
}

export interface Money {
  currency: string;
  invoicedCents: number;
  paidCents: number;
  refundedCents: number;
}

export async function money(scope: Scope, range: Range): Promise<Money[]> {
  const { where, args } = conditions(scope, range);
  const { rows } = await query<Record<keyof Money, string>>(
    `SELECT i.currency,
            sum(i.amount_cents) AS "invoicedCents",
            sum(i.paid_cents) AS "paidCents",
            sum(i.refunded_cents) AS "refundedCents"
       FROM invoices i JOIN orders o ON o.id = i.order_id
       ${where}
      GROUP BY i.currency ORDER BY i.currency`,
    args,
  );
  return rows.map((row) => ({
    currency: row.currency,
    invoicedCents: Number(row.invoicedCents),
    paidCents: Number(row.paidCents),
    refundedCents: Number(row.refundedCents),
  }));
}

export interface MonthRevenue {
  month: string;
  currency: string;
  paidCents: number;
  invoices: number;
}

export async function revenueByMonth(scope: Scope, range: Range): Promise<MonthRevenue[]> {
  const { where, args } = conditions(scope, range);
  const { rows } = await query<{ month: string; currency: string; paid: string; invoices: string }>(
    `SELECT to_char(date_trunc('month', i.created_at), 'YYYY-MM') AS month, i.currency,
            sum(i.paid_cents - i.refunded_cents) AS paid, count(*) AS invoices
       FROM invoices i JOIN orders o ON o.id = i.order_id
       ${where}
      GROUP BY 1, 2 ORDER BY 1, 2`,
    args,
  );
  return rows.map((row) => ({
    month: row.month,
    currency: row.currency,
    paidCents: Number(row.paid),
    invoices: Number(row.invoices),
  }));
}

export interface Workload {
  technician: string;
  email: string;
  open: number;
  done: number;
}

export async function workload(scope: Scope, range: Range): Promise<Workload[]> {
  const { where, args } = conditions(scope, range);
  const { rows } = await query<{ technician: string; email: string; open: string; done: string }>(
    `SELECT u.name AS technician, u.email,
            count(*) FILTER (WHERE o.status IN ('new', 'scheduled', 'in_progress')) AS open,
            count(*) FILTER (WHERE o.status IN ('done', 'invoiced', 'paid')) AS done
       FROM orders o JOIN users u ON u.id = o.assigned_to
       ${where}
      GROUP BY u.id, u.name, u.email ORDER BY u.name
      LIMIT 500`,
    args,
  );
  return rows.map((row) => ({
    technician: row.technician,
    email: row.email,
    open: Number(row.open),
    done: Number(row.done),
  }));
}
