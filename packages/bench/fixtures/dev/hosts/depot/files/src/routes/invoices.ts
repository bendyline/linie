import { Readable } from 'node:stream';
import { Router } from 'express';
import { requirePermission, requireRole, tenantOf, userOf } from '../auth/require.js';
import { created, route, sendDownload } from '../http/respond.js';
import * as invoices from '../services/invoices.js';
import { pageOf, paged } from '../util/pagination.js';
import { invoiceSchema } from '../validation/schemas.js';
import { validate } from '../validation/validate.js';

export const invoicesRouter = Router();

// Invoices are written and sent from the office.
invoicesRouter.use(requireRole('dispatcher', 'admin', 'billing-admin'));

invoicesRouter.get(
  '/',
  route(async (req, res) => {
    const page = pageOf(req.query);
    res.json(paged(await invoices.list(tenantOf(req).id, page), page));
  }),
);

invoicesRouter.post(
  '/',
  requirePermission('invoices:write'),
  route(async (req, res) => {
    const fields = validate(invoiceSchema, req.body);
    created(res, await invoices.create(userOf(req), tenantOf(req).id, fields));
  }),
);

invoicesRouter.get(
  '/:id',
  route(async (req, res) => {
    res.json(await invoices.get(tenantOf(req).id, req.params.id ?? ''));
  }),
);

invoicesRouter.get(
  '/:id/pdf',
  route(async (req, res) => {
    const { invoice, bytes } = await invoices.pdf(tenantOf(req).id, req.params.id ?? '');
    await sendDownload(
      res,
      { fileName: `invoice-${invoice.number}.pdf`, contentType: 'application/pdf', sizeBytes: bytes.length },
      Readable.from([bytes]),
    );
  }),
);

/** Mails the invoice to the customer. The mail goes out from the worker. */
invoicesRouter.post(
  '/:id/send',
  requirePermission('invoices:write'),
  route(async (req, res) => {
    await invoices.sendToCustomer(tenantOf(req).id, req.params.id ?? '');
    res.status(202).json({ queued: true });
  }),
);
