import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { notFound } from '../http/errors.js';
import { noContent, route } from '../http/respond.js';
import { handle } from '../payments/handler.js';
import { offline } from '../payments/providers/offline.js';
import * as invoices from '../repositories/invoices.js';
import { isUuid } from '../util/ids.js';
import { offlinePaymentSchema } from '../validation/schemas.js';
import { validate } from '../validation/validate.js';
import { contextOf } from './context.js';
import { requireBillingRole } from './require.js';

export const billingInvoicesRouter = Router();

/** Whether an invoice is paid. Everyone in the account may see that. */
billingInvoicesRouter.get(
  '/:id/status',
  route(async (req, res) => {
    const { tenantId } = contextOf(req);
    const id = req.params.id;
    const invoice = isUuid(id) ? await invoices.find(tenantId, id) : null;
    if (!invoice) throw notFound('invoice');
    res.json({
      id: invoice.id,
      number: invoice.number,
      paid: invoice.paidAt !== null,
      paidCents: invoice.paidCents,
      refundedCents: invoice.refundedCents,
    });
  }),
);

/** A payment that was taken in person, as cash or on a card machine. */
billingInvoicesRouter.post(
  '/offline-payments',
  requireBillingRole('billing-admin'),
  route(async (req, res) => {
    const { tenantId } = contextOf(req);
    const payment = validate(offlinePaymentSchema, req.body);
    const invoice = await invoices.find(tenantId, payment.invoiceId);
    if (!invoice) throw notFound('invoice');
    await handle(
      offline.parse({
        id: `offline-${randomUUID()}`,
        type: 'payment.succeeded',
        reference: invoice.id,
        amountCents: payment.amountCents,
        currency: payment.currency,
      }),
    );
    noContent(res);
  }),
);
