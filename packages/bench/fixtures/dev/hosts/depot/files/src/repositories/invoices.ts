import type { PaymentEvent } from '../payments/events.js';
import type { Currency, InvoiceLine } from '../util/money.js';
import type { Page } from '../util/pagination.js';
import { maybeOne, query, transaction } from './db.js';

export interface Invoice {
  id: string;
  accountId: string;
  orderId: string;
  number: string;
  amountCents: number;
  currency: Currency;
  lines: InvoiceLine[];
  paidAt: Date | null;
  paidCents: number;
  refundedCents: number;
  createdAt: Date;
}

const COLUMNS = `id, account_id AS "accountId", order_id AS "orderId", number,
  amount_cents AS "amountCents", currency, lines, paid_at AS "paidAt", paid_cents AS "paidCents",
  refunded_cents AS "refundedCents", created_at AS "createdAt"`;

export async function list(tenantId: string, page: Page): Promise<Invoice[]> {
  const { rows } = await query<Invoice>(
    `SELECT ${COLUMNS} FROM invoices WHERE account_id = $1
      ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
    [tenantId, page.limit + 1, page.offset],
  );
  return rows;
}

export function find(tenantId: string, id: string): Promise<Invoice | null> {
  return maybeOne<Invoice>(`SELECT ${COLUMNS} FROM invoices WHERE account_id = $1 AND id = $2`, [
    tenantId,
    id,
  ]);
}

/** For a payment event, which names an invoice and no account. Nothing a person asks for uses this. */
export function findById(id: string): Promise<Invoice | null> {
  return maybeOne<Invoice>(`SELECT ${COLUMNS} FROM invoices WHERE id = $1`, [id]);
}

export interface NewInvoice {
  orderId: string;
  currency: Currency;
  lines: InvoiceLine[];
  amountCents: number;
}

/** Numbers count up within an account and a year: 2026-0042. */
export function insert(tenantId: string, invoice: NewInvoice): Promise<Invoice> {
  return transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`invoice-number:${tenantId}`]);
    const year = new Date().getUTCFullYear();
    const last = await tx.maybeOne<{ count: string }>(
      'SELECT count(*) AS count FROM invoices WHERE account_id = $1 AND number LIKE $2',
      [tenantId, `${year}-%`],
    );
    const number = `${year}-${String(Number(last?.count ?? 0) + 1).padStart(4, '0')}`;
    const { rows } = await tx.query<Invoice>(
      `INSERT INTO invoices (account_id, order_id, number, amount_cents, currency, lines)
       VALUES ($1, $2, $3, $4, $5, $6)
    RETURNING ${COLUMNS}`,
      [
        tenantId,
        invoice.orderId,
        number,
        invoice.amountCents,
        invoice.currency,
        JSON.stringify(invoice.lines),
      ],
    );
    return rows[0] as Invoice;
  });
}

/** Keeps a payment and marks the invoice as paid. False if this event was recorded before. */
export function recordPayment(invoiceId: string, event: PaymentEvent): Promise<boolean> {
  return transaction(async (tx) => {
    const { rowCount } = await tx.query(
      `INSERT INTO payments (provider, event_id, invoice_id, amount_cents, currency)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (provider, event_id) DO NOTHING`,
      [event.provider, event.id, invoiceId, event.amountCents, event.currency],
    );
    if (rowCount === 0) return false;
    const paid = await tx.query(
      `UPDATE invoices SET paid_at = now(), paid_cents = $2
        WHERE id = $1 AND paid_at IS NULL`,
      [invoiceId, event.amountCents],
    );
    return paid.rowCount === 1;
  });
}

export interface Refund {
  id: string;
  invoiceId: string;
  amountCents: number;
  reason: string;
  createdAt: Date;
}

export async function listRefunds(tenantId: string, page: Page): Promise<Refund[]> {
  const { rows } = await query<Refund>(
    `SELECT id, invoice_id AS "invoiceId", amount_cents AS "amountCents", reason,
            created_at AS "createdAt"
       FROM refunds WHERE account_id = $1
      ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
    [tenantId, page.limit, page.offset],
  );
  return rows;
}

/** Sets an amount aside for a refund, if that much is left of what was paid. Null if not. */
export function reserveRefund(
  tenantId: string,
  invoiceId: string,
  amountCents: number,
  reason: string,
  userId: string,
): Promise<{ id: string } | null> {
  return transaction(async (tx) => {
    const { rowCount } = await tx.query(
      `UPDATE invoices SET refunded_cents = refunded_cents + $3
        WHERE account_id = $1 AND id = $2 AND paid_at IS NOT NULL
          AND refunded_cents + $3 <= paid_cents`,
      [tenantId, invoiceId, amountCents],
    );
    if (rowCount === 0) return null;
    return tx.maybeOne<{ id: string }>(
      `INSERT INTO refunds (account_id, invoice_id, amount_cents, reason, requested_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [tenantId, invoiceId, amountCents, reason, userId],
    );
  });
}

/** Undoes a refund that the provider did not accept. */
export function cancelRefund(tenantId: string, refundId: string, amountCents: number): Promise<void> {
  return transaction(async (tx) => {
    const gone = await tx.maybeOne<{ invoice_id: string }>(
      'DELETE FROM refunds WHERE account_id = $1 AND id = $2 RETURNING invoice_id',
      [tenantId, refundId],
    );
    if (!gone) return;
    await tx.query(
      'UPDATE invoices SET refunded_cents = refunded_cents - $3 WHERE account_id = $1 AND id = $2',
      [tenantId, gone.invoice_id, amountCents],
    );
  });
}
