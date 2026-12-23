import type { RequestHandler } from 'express';
import { config } from '../config/index.js';
import { HttpError, forbidden } from '../http/errors.js';
import { sameText } from '../util/crypto.js';
import { contextOf } from './context.js';

/** Only the gateway knows the key, so nothing else on the internal network can pose as it. */
export const requireGateway: RequestHandler = (req, _res, next) => {
  const shown = req.header('x-depot-gateway-key') ?? '';
  if (!sameText(shown, config.billing.gatewayKey)) {
    next(new HttpError(401, 'Requests come through the gateway'));
    return;
  }
  next();
};

export function requireBillingRole(...roles: string[]): RequestHandler {
  return (req, _res, next) => {
    try {
      if (!roles.includes(contextOf(req).role)) throw forbidden();
      next();
    } catch (error) {
      next(error);
    }
  };
}
