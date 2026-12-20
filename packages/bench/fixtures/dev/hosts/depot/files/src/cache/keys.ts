import type { Request } from 'express';

/** One entry for each address, whoever asks. */
export function sharedKey(req: Request): string {
  return `${req.method}:${req.originalUrl}`;
}

/** One entry for each address and account. Staff see every account, so they share one of their own. */
export function tenantKey(req: Request): string {
  const owner = req.user?.staff ? 'staff' : req.tenant?.id;
  return `${owner}:${sharedKey(req)}`;
}
