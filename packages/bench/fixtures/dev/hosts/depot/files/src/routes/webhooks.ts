import { Router } from 'express';
import { requirePermission, tenantOf, userOf } from '../auth/require.js';
import { created, noContent, route } from '../http/respond.js';
import * as webhooks from '../services/webhooks.js';
import { webhookSchema } from '../validation/schemas.js';
import { validate } from '../validation/validate.js';

/** Addresses of a company's own systems, which hear about its work orders and invoices. */
export const webhooksRouter = Router();

webhooksRouter.use(requirePermission('webhooks:manage'));

webhooksRouter.get(
  '/',
  route(async (req, res) => {
    res.json({ items: await webhooks.list(tenantOf(req).id) });
  }),
);

/** The answer holds the secret with which deliveries are signed. It is not shown again. */
webhooksRouter.post(
  '/',
  route(async (req, res) => {
    const fields = validate(webhookSchema, req.body);
    const hook = await webhooks.register(tenantOf(req).id, userOf(req).id, fields);
    res.set('cache-control', 'no-store');
    created(res, hook);
  }),
);

webhooksRouter.delete(
  '/:id',
  route(async (req, res) => {
    await webhooks.remove(tenantOf(req).id, req.params.id ?? '');
    noContent(res);
  }),
);

/** The last deliveries: when, which event, and what the receiver answered. */
webhooksRouter.get(
  '/:id/deliveries',
  route(async (req, res) => {
    res.json({ items: await webhooks.deliveries(tenantOf(req).id, req.params.id ?? '') });
  }),
);

webhooksRouter.post(
  '/:id/test',
  route(async (req, res) => {
    await webhooks.test(tenantOf(req).id, req.params.id ?? '');
    res.status(202).json({ queued: true });
  }),
);
