import * as invoices from '../repositories/invoices.js';
import * as orders from '../repositories/orders.js';
import { invoicePaid } from '../services/notifications.js';
import { log } from '../util/log.js';
import type { PaymentEvent } from './events.js';

/**
 * Records a payment and marks its order as paid. Providers send an event again when they are not
 * sure that it arrived, so an event that is already known changes nothing.
 */
export async function handle(event: PaymentEvent): Promise<void> {
  if (event.type !== 'payment.succeeded') return;

  const invoice = await invoices.findById(event.reference);
  if (!invoice) {
    log.warn('payment for an invoice we do not have', { provider: event.provider, event: event.id });
    return;
  }
  if (event.currency !== invoice.currency || event.amountCents !== invoice.amountCents) {
    log.warn('payment does not fit its invoice', { provider: event.provider, event: event.id });
    return;
  }

  const isNew = await invoices.recordPayment(invoice.id, event);
  if (!isNew) return;

  await orders.setStatus(invoice.accountId, invoice.orderId, 'paid');
  await orders.addEvent(invoice.accountId, invoice.orderId, {
    kind: 'paid',
    detail: `Invoice ${invoice.number} was paid (${event.provider})`,
    userId: null,
  });
  await invoicePaid(invoice);
}
