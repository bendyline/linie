import { Router } from 'express';
import { requirePermission, tenantOf, userOf } from '../auth/require.js';
import { type Role, type SessionUser, closeAllOf } from '../auth/sessions.js';
import { conflict, forbidden, notFound } from '../http/errors.js';
import { created, idParam, noContent, route } from '../http/respond.js';
import * as users from '../repositories/users.js';
import type { User } from '../repositories/users.js';
import { sendInvite } from '../services/invites.js';
import { inviteSchema, userPatchSchema } from '../validation/schemas.js';
import { validate } from '../validation/validate.js';

export const usersRouter = Router();

function describe(user: User): object {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    active: user.deactivatedAt === null,
    createdAt: user.createdAt,
  };
}

/**
 * The billing role decides about money, so an account admin cannot hand it out or take it away.
 * Depot's own staff do that, once the company has said who looks after its billing.
 */
function assertMayGive(by: SessionUser, ...roles: (Role | undefined)[]): void {
  if (roles.includes('billing-admin') && !by.staff) throw forbidden();
}

async function assertNotLastAdmin(tenantId: string, target: User): Promise<void> {
  if (target.role !== 'admin' || target.deactivatedAt) return;
  if ((await users.countAdmins(tenantId)) <= 1) throw conflict('An account needs at least one admin');
}

usersRouter.get(
  '/me',
  route(async (req, res) => {
    res.json({ user: userOf(req), account: tenantOf(req) });
  }),
);

usersRouter.get(
  '/',
  route(async (req, res) => {
    res.json({ items: (await users.list(tenantOf(req).id)).map(describe) });
  }),
);

usersRouter.post(
  '/',
  requirePermission('users:manage'),
  route(async (req, res) => {
    const by = userOf(req);
    const tenant = tenantOf(req);
    const fields = validate(inviteSchema, req.body);
    assertMayGive(by, fields.role);
    const user = await users.insert(tenant.id, fields);
    if (!user) throw conflict('Someone already has this address');
    await sendInvite(user, tenant.name, by.name);
    created(res, describe(user));
  }),
);

usersRouter.patch(
  '/:id',
  requirePermission('users:manage'),
  route(async (req, res) => {
    const by = userOf(req);
    const tenant = tenantOf(req);
    const id = idParam(req, 'id', 'user');
    const patch = validate(userPatchSchema, req.body);
    const target = await users.find(tenant.id, id);
    if (!target) throw notFound('user');

    if (patch.role !== undefined && patch.role !== target.role) {
      if (id === by.id) throw conflict('Someone else has to change your role');
      assertMayGive(by, patch.role, target.role);
      if (patch.role !== 'admin') await assertNotLastAdmin(tenant.id, target);
    }
    const user = await users.update(tenant.id, id, patch);
    if (!user) throw notFound('user');
    res.json(describe(user));
  }),
);

usersRouter.delete(
  '/:id',
  requirePermission('users:manage'),
  route(async (req, res) => {
    const by = userOf(req);
    const tenant = tenantOf(req);
    const id = idParam(req, 'id', 'user');
    if (id === by.id) throw conflict('You cannot remove yourself');
    const target = await users.find(tenant.id, id);
    if (!target) throw notFound('user');
    assertMayGive(by, target.role);
    await assertNotLastAdmin(tenant.id, target);

    await users.deactivate(tenant.id, id);
    await closeAllOf(id);
    noContent(res);
  }),
);
