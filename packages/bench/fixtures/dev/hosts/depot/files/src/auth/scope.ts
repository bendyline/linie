import type { Request } from 'express';

/** Which accounts a report covers. */
export interface Scope {
  /** Every account, for the numbers that staff look at. */
  all?: boolean;
  tenantId?: string;
}

/** Staff see the numbers of all accounts together. Everyone else sees those of their own. */
export function scopeOf(req: Request): Scope {
  if (req.user?.staff) return { all: true };
  return { tenantId: req.tenant?.id };
}
