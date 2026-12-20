import { type Request, Router } from 'express';
import { requirePermission, tenantOf, userOf } from '../auth/require.js';
import { badRequest } from '../http/errors.js';
import { created, idParam, noContent, queryText, route } from '../http/respond.js';
import type { OrderFilter } from '../repositories/orders.js';
import * as orders from '../services/orders.js';
import * as shares from '../services/shares.js';
import { isUuid } from '../util/ids.js';
import { pageOf, paged } from '../util/pagination.js';
import { STATUSES, orderPatchSchema, orderSchema, shareSchema, statusSchema } from '../validation/schemas.js';
import { validate } from '../validation/validate.js';

export const ordersRouter = Router();

/** `?status=`, `?customerId=`, `?sort=` and `?order=asc` of the list. */
function filterOf(query: Request['query']): OrderFilter {
  const filter: OrderFilter = {};
  const status = queryText(query, 'status');
  if (status !== undefined) {
    const known = STATUSES.find((name) => name === status);
    if (!known) throw badRequest('status is not a state of a work order');
    filter.status = known;
  }
  const customerId = queryText(query, 'customerId');
  if (customerId !== undefined) {
    if (!isUuid(customerId)) throw badRequest('customerId is not an id');
    filter.customerId = customerId;
  }
  const sort = queryText(query, 'sort');
  if (sort !== undefined) filter.sort = sort;
  filter.ascending = queryText(query, 'order') === 'asc';
  return filter;
}

ordersRouter.get(
  '/',
  route(async (req, res) => {
    const page = pageOf(req.query);
    const rows = await orders.list(userOf(req), tenantOf(req).id, filterOf(req.query), page);
    res.json(paged(rows, page));
  }),
);

ordersRouter.post(
  '/',
  requirePermission('orders:write'),
  route(async (req, res) => {
    const fields = validate(orderSchema, req.body);
    created(res, await orders.create(userOf(req), tenantOf(req).id, fields));
  }),
);

ordersRouter.get(
  '/:id',
  route(async (req, res) => {
    const id = idParam(req, 'id', 'work order');
    res.json(await orders.getForUser(userOf(req), tenantOf(req).id, id));
  }),
);

ordersRouter.patch(
  '/:id',
  requirePermission('orders:write'),
  route(async (req, res) => {
    const id = idParam(req, 'id', 'work order');
    const patch = validate(orderPatchSchema, req.body);
    res.json(await orders.change(userOf(req), tenantOf(req).id, id, patch));
  }),
);

/** Moves an order along. What a technician may do with their own orders is up to the order service. */
ordersRouter.post(
  '/:id/status',
  route(async (req, res) => {
    const id = idParam(req, 'id', 'work order');
    const { status, note } = validate(statusSchema, req.body);
    res.json(await orders.move(userOf(req), tenantOf(req).id, id, status, note));
  }),
);

ordersRouter.get(
  '/:id/history',
  route(async (req, res) => {
    const tenant = tenantOf(req);
    const order = await orders.getForUser(userOf(req), tenant.id, idParam(req, 'id', 'work order'));
    res.json({ items: await orders.history(tenant.id, order.id) });
  }),
);

ordersRouter.get(
  '/:id/shares',
  requirePermission('orders:share'),
  route(async (req, res) => {
    const tenant = tenantOf(req);
    const order = await orders.getForUser(userOf(req), tenant.id, idParam(req, 'id', 'work order'));
    res.json({ items: await shares.list(tenant.id, order.id) });
  }),
);

/** Makes a link for the customer. Its address is in this answer and nowhere after that. */
ordersRouter.post(
  '/:id/shares',
  requirePermission('orders:share'),
  route(async (req, res) => {
    const user = userOf(req);
    const tenant = tenantOf(req);
    const order = await orders.getForUser(user, tenant.id, idParam(req, 'id', 'work order'));
    const { days } = validate(shareSchema, req.body ?? {});
    res.set('cache-control', 'no-store');
    created(res, await shares.create(tenant.id, order.id, user.id, days));
  }),
);

ordersRouter.delete(
  '/:id/shares/:shareId',
  requirePermission('orders:share'),
  route(async (req, res) => {
    const id = idParam(req, 'id', 'work order');
    await shares.revoke(tenantOf(req).id, id, idParam(req, 'shareId', 'link'));
    noContent(res);
  }),
);
