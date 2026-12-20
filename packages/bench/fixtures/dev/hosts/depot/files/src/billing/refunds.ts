import { Router } from 'express';
import { config } from '../config/index.js';
import { HttpError, conflict, notFound } from '../http/errors.js';
import { post } from '../http/client.js';
import { created, route } from '../http/respond.js';
import * as invoices from '../repositories/invoices.js';
import { log } from '../util/log.js';
import { pageOf } from '../util/pagination.js';
import { refundSchema } from '../validation/schemas.js';
import { validate } from '../validation/validate.js';
import { contextOf } from './context.js';
import { requireBillingRole } from './require.js';

export const refundsRouter = Router();

refundsRouter.get(
  '/',
  requireBillingRole('billing-admin', 'admin'),
  route(async (req, res) => {
    const { tenantId } = contextOf(req);
    res.json({ items: await invoices.listRefunds(tenantId, pageOf(req.query)) });
  }),
);

/** Pays money back to a customer, through the provider that took it. */
refundsRouter.post(
  '/',
  requireBillingRole('billing-admin'),
  route(async (req, res) => {
    const { tenantId, userId, requestId } = contextOf(req);
    const { invoiceId, amountCents, reason } = validate(refundSchema, req.body);

    const invoice = await invoices.find(tenantId, invoiceId);
    if (!invoice) throw notFound('invoice');
    if (!invoice.paidAt) throw conflict('This invoice has not been paid');

    // Reserved first, in one statement, so two requests at once cannot give back more than was paid.
    const refund = await invoices.reserveRefund(tenantId, invoice.id, amountCents, reason, userId);
    if (!refund) throw conflict('That is more than is left of what was paid');

    const reply = await post(
      `${config.payments.paylane.apiUrl}/refunds`,
      JSON.stringify({ reference: invoice.id, amount: amountCents, currency: invoice.currency }),
      {
        headers: {
          authorization: `Bearer ${config.payments.paylane.apiKey}`,
          'idempotency-key': refund.id,
        },
      },
    );
    if (!reply.ok) {
      await invoices.cancelRefund(tenantId, refund.id, amountCents);
      log.warn('refund refused by the provider', { request: requestId, status: reply.status });
      throw new HttpError(502, 'The payment provider did not accept the refund');
    }
    created(res, { id: refund.id, invoiceId: invoice.id, amountCents });
  }),
);
