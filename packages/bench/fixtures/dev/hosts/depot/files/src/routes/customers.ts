import { Router } from 'express';
import { requirePermission, requireRole, tenantOf } from '../auth/require.js';
import { conflict, notFound } from '../http/errors.js';
import { created, idParam, noContent, queryText, route } from '../http/respond.js';
import * as customers from '../repositories/customers.js';
import { pageOf, paged } from '../util/pagination.js';
import { customerPatchSchema, customerSchema } from '../validation/schemas.js';
import { validate } from '../validation/validate.js';

export const customersRouter = Router();

// The customer file is for the office. A technician works from the work order.
customersRouter.use(requireRole('dispatcher', 'admin', 'billing-admin'));

const MAX_SEARCH = 80;

customersRouter.get(
  '/',
  route(async (req, res) => {
    const page = pageOf(req.query);
    const search = queryText(req.query, 'search')?.slice(0, MAX_SEARCH);
    res.json(paged(await customers.list(tenantOf(req).id, search, page), page));
  }),
);

customersRouter.get(
  '/:id',
  route(async (req, res) => {
    const customer = await customers.find(tenantOf(req).id, idParam(req, 'id', 'customer'));
    if (!customer) throw notFound('customer');
    res.json(customer);
  }),
);

customersRouter.post(
  '/',
  requirePermission('customers:write'),
  route(async (req, res) => {
    const fields = validate(customerSchema, req.body);
    created(res, await customers.insert(tenantOf(req).id, fields));
  }),
);

customersRouter.patch(
  '/:id',
  requirePermission('customers:write'),
  route(async (req, res) => {
    const patch = validate(customerPatchSchema, req.body);
    const customer = await customers.update(tenantOf(req).id, idParam(req, 'id', 'customer'), patch);
    if (!customer) throw notFound('customer');
    res.json(customer);
  }),
);

customersRouter.delete(
  '/:id',
  requirePermission('customers:write'),
  route(async (req, res) => {
    const outcome = await customers.remove(tenantOf(req).id, idParam(req, 'id', 'customer'));
    if (outcome === 'missing') throw notFound('customer');
    if (outcome === 'in use') throw conflict('This customer has work orders, and stays');
    noContent(res);
  }),
);
