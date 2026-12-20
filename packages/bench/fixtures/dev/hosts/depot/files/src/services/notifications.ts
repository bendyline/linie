import { enqueue } from '../jobs/queue.js';
import * as accounts from '../repositories/accounts.js';
import * as customers from '../repositories/customers.js';
import type { Invoice } from '../repositories/invoices.js';
import type { Order } from '../repositories/orders.js';
import * as webhooks from './webhooks.js';

/** What a webhook is told about an order. No notes: those may be about the customer. */
function orderFacts(order: Order): object {
  return {
    id: order.id,
    reference: order.reference,
    status: order.status,
    customerId: order.customerId,
    assignedTo: order.assignedTo,
    scheduledFor: order.scheduledFor,
  };
}

/** The states that a customer hears about. */
const TOLD_TO_CUSTOMER = ['scheduled', 'done'];

export async function orderChanged(
  tenantId: string,
  order: Order,
  event: 'order.created' | 'order.changed',
): Promise<void> {
  await webhooks.announce(tenantId, event, orderFacts(order));

  if (!TOLD_TO_CUSTOMER.includes(order.status)) return;
  const account = await accounts.find(tenantId);
  if (!account?.notifyCustomers) return;
  const customer = await customers.find(tenantId, order.customerId);
  if (!customer?.email) return;
  await enqueue('send-mail', {
    template: 'order-update',
    to: customer.email,
    data: {
      company: account.name,
      customer: customer.name,
      reference: order.reference,
      title: order.title,
      status: order.status,
    },
  });
}

export async function invoicePaid(invoice: Invoice): Promise<void> {
  await webhooks.announce(invoice.accountId, 'invoice.paid', {
    id: invoice.id,
    number: invoice.number,
    orderId: invoice.orderId,
    amountCents: invoice.amountCents,
    currency: invoice.currency,
  });
}
