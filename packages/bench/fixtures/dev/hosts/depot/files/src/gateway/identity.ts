import type { SessionUser, Tenant } from '../auth/sessions.js';

export interface Identity {
  user: SessionUser;
  tenant: Tenant;
}

/** Who is asking, as headers for an internal service. */
export function identityHeaders({ user, tenant }: Identity): Record<string, string> {
  const headers: Record<string, string> = {
    'x-depot-user': user.id,
    'x-depot-tenant': tenant.id,
  };
  if (user.role !== 'member') headers['x-depot-role'] = user.role;
  return headers;
}
