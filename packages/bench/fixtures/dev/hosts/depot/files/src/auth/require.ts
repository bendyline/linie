import type { Request, RequestHandler } from 'express';
import { HttpError, forbidden } from '../http/errors.js';
import { type Action, can } from './permissions.js';
import type { Role, SessionUser, Tenant } from './sessions.js';

const signIn = () => new HttpError(401, 'Sign in first');

/** Stops a request that has no account. Mounted once, in front of everything under /api. */
export const requireTenant: RequestHandler = (req, _res, next) => {
  if (!req.user || !req.tenant) {
    next(signIn());
    return;
  }
  next();
};

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) next(signIn());
    else if (!roles.includes(req.user.role)) next(forbidden());
    else next();
  };
}

export function requirePermission(action: Action): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) next(signIn());
    else if (!can(req.user.role, action)) next(forbidden());
    else next();
  };
}

/** For what only we may do, whatever role someone has in their own account. */
export const requireStaff: RequestHandler = (req, _res, next) => {
  if (!req.user) next(signIn());
  else if (!req.user.staff) next(forbidden());
  else next();
};

/** The account of a request. Handlers use it for every query. */
export function tenantOf(req: Request): Tenant {
  if (!req.tenant) throw signIn();
  return req.tenant;
}

export function userOf(req: Request): SessionUser {
  if (!req.user) throw signIn();
  return req.user;
}
