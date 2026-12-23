import { Router } from 'express';
import { requireStaff, userOf } from '../auth/require.js';
import { closeAllOf } from '../auth/sessions.js';
import { size as cacheSize } from '../cache/store.js';
import { conflict, notFound } from '../http/errors.js';
import { created, idParam, noContent, route } from '../http/respond.js';
import { webhookProviderNames } from '../payments/providers/index.js';
import * as accounts from '../repositories/accounts.js';
import * as jobs from '../repositories/jobs.js';
import * as users from '../repositories/users.js';
import { sendInvite } from '../services/invites.js';
import { pageOf } from '../util/pagination.js';
import { ROLES, accountSchema } from '../validation/schemas.js';
import { oneOf } from '../validation/text.js';
import { object, validate } from '../validation/validate.js';

/** The back office of Depot itself. Only our own staff get in, whatever account they are in. */
export const adminRouter = Router();

adminRouter.use(requireStaff);

adminRouter.get(
  '/accounts',
  route(async (req, res) => {
    const { limit, offset } = pageOf(req.query);
    res.json({ items: await accounts.listAll(limit, offset) });
  }),
);

/** Opens an account for a new company and invites its first admin. */
adminRouter.post(
  '/accounts',
  route(async (req, res) => {
    const fields = validate(accountSchema, req.body);
    if (await users.findByEmail(fields.adminEmail)) throw conflict('Someone already has this address');
    const account = await accounts.insert({ slug: fields.slug, name: fields.name });
    if (!account) throw conflict('This slug is taken');
    const admin = await users.insert(account.id, {
      email: fields.adminEmail,
      name: fields.adminName,
      role: 'admin',
    });
    if (!admin) throw conflict('Someone already has this address');
    await sendInvite(admin, account.name, userOf(req).name);
    created(res, account);
  }),
);

adminRouter.post(
  '/accounts/:id/suspend',
  route(async (req, res) => {
    if (!(await accounts.setSuspended(idParam(req, 'id', 'account'), true))) throw notFound('account');
    noContent(res);
  }),
);

adminRouter.post(
  '/accounts/:id/resume',
  route(async (req, res) => {
    if (!(await accounts.setSuspended(idParam(req, 'id', 'account'), false))) throw notFound('account');
    noContent(res);
  }),
);

const roleSchema = object({ role: oneOf(ROLES) });

/** Sets the role of a user of any account. This is how someone comes to look after billing. */
adminRouter.put(
  '/accounts/:id/users/:userId/role',
  route(async (req, res) => {
    const accountId = idParam(req, 'id', 'account');
    const userId = idParam(req, 'userId', 'user');
    const { role } = validate(roleSchema, req.body);
    const user = await users.update(accountId, userId, { role });
    if (!user) throw notFound('user');
    // Their next request is under the new role. Signing in again makes that plain to them.
    await closeAllOf(userId);
    noContent(res);
  }),
);

adminRouter.get(
  '/status',
  route(async (_req, res) => {
    res.json({
      jobs: await jobs.stats(),
      paymentProviders: webhookProviderNames(),
      cacheEntries: cacheSize(),
    });
  }),
);
