import express, { type Request, Router } from 'express';
import { requirePermission, tenantOf, userOf } from '../auth/require.js';
import { config } from '../config/index.js';
import { HttpError, badRequest } from '../http/errors.js';
import { created, noContent, queryText, route, sendDownload } from '../http/respond.js';
import * as attachments from '../services/attachments.js';
import * as orders from '../services/orders.js';
import * as storage from '../storage/files.js';
import { isUuid } from '../util/ids.js';

export const attachmentsRouter = Router();

/** The files of a work order go with the order: whoever may see the order may see and add them. */
function orderIdOf(query: Request['query']): string {
  const orderId = queryText(query, 'orderId');
  if (!isUuid(orderId)) throw badRequest('orderId is missing');
  return orderId;
}

attachmentsRouter.get(
  '/',
  route(async (req, res) => {
    const tenant = tenantOf(req);
    const order = await orders.getForUser(userOf(req), tenant.id, orderIdOf(req.query));
    const files = await attachments.listForOrder(tenant.id, order.id);
    res.json({ items: files.map(attachments.describe) });
  }),
);

/** The file is the body of the request, and its kind is the Content-Type. `?name=` is what to call it. */
attachmentsRouter.post(
  '/',
  express.raw({ type: attachments.CONTENT_TYPES, limit: config.storage.maxUploadBytes }),
  route(async (req, res) => {
    const user = userOf(req);
    const tenant = tenantOf(req);
    const order = await orders.getForUser(user, tenant.id, orderIdOf(req.query));
    if (!Buffer.isBuffer(req.body)) throw new HttpError(415, 'This kind of file is not accepted');

    const [contentType = ''] = (req.header('content-type') ?? '').split(';');
    const file = await attachments.add(tenant.id, order.id, user.id, {
      fileName: queryText(req.query, 'name') ?? 'file',
      contentType: contentType.trim().toLowerCase(),
      bytes: req.body,
    });
    created(res, attachments.describe(file));
  }),
);

attachmentsRouter.get(
  '/:id',
  route(async (req, res) => {
    const tenant = tenantOf(req);
    const file = await attachments.get(tenant.id, req.params.id ?? '');
    // Answers 404 for a file on an order that this person does not get to see.
    await orders.getForUser(userOf(req), tenant.id, file.orderId);
    await sendDownload(res, file, storage.open(tenant.id, file.storedAs));
  }),
);

attachmentsRouter.delete(
  '/:id',
  requirePermission('orders:write'),
  route(async (req, res) => {
    const tenant = tenantOf(req);
    const file = await attachments.get(tenant.id, req.params.id ?? '');
    await orders.getForUser(userOf(req), tenant.id, file.orderId);
    await attachments.remove(tenant.id, file.id);
    noContent(res);
  }),
);
