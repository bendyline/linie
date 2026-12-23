import type { Request } from 'express';
import { HttpError } from '../http/errors.js';
import { isUuid } from '../util/ids.js';

/** Who a request to the billing service is for, as the gateway says. */
export interface BillingContext {
  userId: string;
  tenantId: string;
  role: string;
  requestId: string;
}

export function contextOf(req: Request): BillingContext {
  const userId = req.header('x-depot-user');
  const tenantId = req.header('x-depot-tenant');
  if (!isUuid(userId) || !isUuid(tenantId)) throw new HttpError(401, 'The gateway did not say who is asking');
  return {
    userId,
    tenantId,
    role: req.header('x-depot-role') ?? 'member',
    requestId: req.header('x-depot-request') ?? '',
  };
}
