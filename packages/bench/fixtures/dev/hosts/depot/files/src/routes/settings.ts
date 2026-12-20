import { Router } from 'express';
import { requirePermission, tenantOf } from '../auth/require.js';
import { forget } from '../cache/store.js';
import { notFound } from '../http/errors.js';
import { route } from '../http/respond.js';
import * as accounts from '../repositories/accounts.js';
import type { Account } from '../repositories/accounts.js';
import { settingsSchema } from '../validation/schemas.js';
import { validate } from '../validation/validate.js';

export const settingsRouter = Router();

function describe(account: Account): object {
  return {
    name: account.name,
    timezone: account.timezone,
    exportPrefix: account.exportPrefix,
    invoiceFooter: account.invoiceFooter,
    notifyCustomers: account.notifyCustomers,
  };
}

settingsRouter.get(
  '/',
  route(async (req, res) => {
    const account = await accounts.find(tenantOf(req).id);
    if (!account) throw notFound('account');
    res.json(describe(account));
  }),
);

/** The settings form of an account admin. All of it is sent each time. */
settingsRouter.put(
  '/',
  requirePermission('settings:write'),
  route(async (req, res) => {
    const tenant = tenantOf(req);
    const settings = validate(settingsSchema, req.body);
    const account = await accounts.updateSettings(tenant.id, settings);
    if (!account) throw notFound('account');
    forget(`${tenant.id}:`);
    res.json(describe(account));
  }),
);
