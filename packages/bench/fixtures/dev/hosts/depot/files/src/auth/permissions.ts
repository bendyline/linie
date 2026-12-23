import type { Role } from './sessions.js';

export const ACTIONS = [
  'orders:write',
  'orders:share',
  'customers:write',
  'invoices:write',
  'users:manage',
  'webhooks:manage',
  'settings:write',
  'exports:read',
] as const;
export type Action = (typeof ACTIONS)[number];

/**
 * What each role may do besides reading. Technicians are members: they read what is theirs and move
 * their own orders along, which the order service decides.
 */
const ALLOWED: Record<Role, readonly Action[]> = {
  member: [],
  dispatcher: ['orders:write', 'orders:share', 'customers:write', 'invoices:write'],
  admin: [
    'orders:write',
    'orders:share',
    'customers:write',
    'invoices:write',
    'users:manage',
    'webhooks:manage',
    'settings:write',
    'exports:read',
  ],
  'billing-admin': ['invoices:write', 'exports:read'],
};

export function can(role: Role, action: Action): boolean {
  return Object.hasOwn(ALLOWED, role) && ALLOWED[role].includes(action);
}

/** Members see only the orders that are assigned to them. */
export function seesAllOrders(role: Role): boolean {
  return role === 'dispatcher' || role === 'admin' || role === 'billing-admin';
}
