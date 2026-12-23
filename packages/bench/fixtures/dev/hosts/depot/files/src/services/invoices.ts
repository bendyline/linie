import type { SessionUser } from '../auth/sessions.js';
import { config } from '../config/index.js';
import { post } from '../http/client.js';
import { HttpError, badRequest, conflict, notFound } from '../http/errors.js';
import { enqueue } from '../jobs/queue.js';
import { escapeHtml } from '../mail/templates.js';
import * as accounts from '../repositories/accounts.js';
import * as customers from '../repositories/customers.js';
import * as repo from '../repositories/invoices.js';
import type { Invoice } from '../repositories/invoices.js';
import * as orders from '../repositories/orders.js';
import { isUuid } from '../util/ids.js';
import { type Currency, type InvoiceLine, formatMoney, totalOf } from '../util/money.js';
import type { Page } from '../util/pagination.js';
import { isoDay } from '../util/time.js';
import { htmlToPdf } from './pdf.js';

const MAX_TOTAL_CENTS = 100_000_000;

export function list(tenantId: string, page: Page): Promise<Invoice[]> {
  return repo.list(tenantId, page);
}

export async function get(tenantId: string, id: string): Promise<Invoice> {
  const invoice = isUuid(id) ? await repo.find(tenantId, id) : null;
  if (!invoice) throw notFound('invoice');
  return invoice;
}

export interface NewInvoiceFields {
  orderId: string;
  currency: Currency;
  lines: InvoiceLine[];
}

/** Writes the invoice for work that is done. The order then counts as invoiced. */
export async function create(
  user: SessionUser,
  tenantId: string,
  fields: NewInvoiceFields,
): Promise<Invoice> {
  const order = await orders.find(tenantId, fields.orderId);
  if (!order) throw badRequest('orderId is not a work order of this account');
  if (order.status !== 'done') throw conflict('Only work that is done can be invoiced');
  if (fields.lines.length === 0) throw badRequest('An invoice needs at least one line');

  const amountCents = totalOf(fields.lines);
  if (amountCents > MAX_TOTAL_CENTS) throw badRequest('The total is too large');

  const invoice = await repo.insert(tenantId, { ...fields, amountCents });
  await orders.setStatus(tenantId, order.id, 'invoiced');
  await orders.addEvent(tenantId, order.id, {
    kind: 'invoiced',
    detail: `Invoice ${invoice.number}`,
    userId: user.id,
  });
  return invoice;
}

/** The invoice as a page. Every word that someone typed is escaped on its way in. */
export async function html(tenantId: string, invoice: Invoice): Promise<string> {
  const account = await accounts.find(tenantId);
  const order = await orders.find(tenantId, invoice.orderId);
  const customer = order ? await customers.find(tenantId, order.customerId) : null;
  if (!account || !order || !customer) throw notFound('invoice');

  const rows = invoice.lines
    .map(
      (line) => `<tr>
        <td>${escapeHtml(line.description)}</td>
        <td class="n">${line.quantity}</td>
        <td class="n">${escapeHtml(formatMoney(line.unitCents, invoice.currency))}</td>
        <td class="n">${escapeHtml(formatMoney(line.quantity * line.unitCents, invoice.currency))}</td>
      </tr>`,
    )
    .join('');
  const address = [customer.name, customer.address, customer.city]
    .filter((part): part is string => Boolean(part))
    .map(escapeHtml)
    .join('<br>');

  return `<!doctype html>
<html><head><meta charset="utf-8">
<style>body { font-family: sans-serif } td.n { text-align: right } table { width: 100% }</style>
</head><body>
<h1>${escapeHtml(account.name)}</h1>
<p>${address}</p>
<p>Invoice ${escapeHtml(invoice.number)} of ${isoDay(invoice.createdAt)}<br>
Work order ${escapeHtml(order.reference)}: ${escapeHtml(order.title)}</p>
<table><tr><th>What</th><th>Count</th><th>Each</th><th>Sum</th></tr>${rows}</table>
<p><strong>Total ${escapeHtml(formatMoney(invoice.amountCents, invoice.currency))}</strong></p>
<p>${escapeHtml(account.invoiceFooter ?? '')}</p>
</body></html>`;
}

export async function pdf(tenantId: string, id: string): Promise<{ invoice: Invoice; bytes: Buffer }> {
  const invoice = await get(tenantId, id);
  return { invoice, bytes: await htmlToPdf(await html(tenantId, invoice)) };
}

/** Asks Paylane for a page where the customer can pay this invoice. */
async function checkoutLink(invoice: Invoice): Promise<string> {
  const reply = await post(
    `${config.payments.paylane.apiUrl}/checkouts`,
    JSON.stringify({
      reference: invoice.id,
      amount: invoice.amountCents,
      currency: invoice.currency,
      returnUrl: `${config.publicUrl}/paid?invoice=${invoice.id}`,
    }),
    { headers: { authorization: `Bearer ${config.payments.paylane.apiKey}` }, timeoutMs: 8000 },
  );
  let link: unknown;
  try {
    link = reply.ok ? (JSON.parse(reply.text) as { url?: unknown }).url : undefined;
  } catch {
    link = undefined;
  }
  if (typeof link !== 'string' || !link.startsWith('https://') || link.length > 500) {
    throw new HttpError(502, 'The payment provider gave no page to pay on');
  }
  return link;
}

/** Mails the invoice to the customer, with a link to pay it. */
export async function sendToCustomer(tenantId: string, id: string): Promise<void> {
  const invoice = await get(tenantId, id);
  if (invoice.paidAt) throw conflict('This invoice has been paid');
  const account = await accounts.find(tenantId);
  const order = await orders.find(tenantId, invoice.orderId);
  const customer = order ? await customers.find(tenantId, order.customerId) : null;
  if (!account || !customer) throw notFound('invoice');
  if (!customer.email) throw conflict('The customer has no mail address');

  await enqueue('send-mail', {
    template: 'invoice',
    to: customer.email,
    data: {
      company: account.name,
      customer: customer.name,
      number: invoice.number,
      amount: formatMoney(invoice.amountCents, invoice.currency),
      payLink: await checkoutLink(invoice),
    },
  });
}
