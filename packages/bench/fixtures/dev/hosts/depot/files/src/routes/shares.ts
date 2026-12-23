import { Router } from 'express';
import { route, sendDownload } from '../http/respond.js';
import * as attachments from '../services/attachments.js';
import * as orders from '../services/orders.js';
import * as shares from '../services/shares.js';
import * as storage from '../storage/files.js';

/**
 * What a customer reaches with a share link, without an account. The token in the address is all
 * they have, and it stands for one work order.
 */
export const sharesRouter = Router();

sharesRouter.use((_req, res, next) => {
  res.set('cache-control', 'private, no-store');
  next();
});

sharesRouter.get(
  '/:token',
  route(async (req, res) => {
    const share = await shares.resolve(req.params.token ?? '');
    const order = await orders.publicView(share.tenantId, share.orderId);
    const files = await attachments.listForOrder(share.tenantId, share.orderId);
    res.json({
      order,
      files: files.map(({ id, fileName, contentType, sizeBytes }) => ({
        id,
        fileName,
        contentType,
        sizeBytes,
      })),
    });
  }),
);

sharesRouter.get(
  '/:token/files/:id',
  route(async (req, res) => {
    const share = await shares.resolve(req.params.token ?? '');
    const file = await attachments.forShare(share, req.params.id);
    await sendDownload(res, file, storage.open(file.accountId, file.storedAs));
  }),
);
