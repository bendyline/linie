import { describe, expect, it } from 'vitest';
import { ACTIONS, can, seesAllOrders } from '../src/auth/permissions.js';

describe('can', () => {
  it('lets a member do nothing but read', () => {
    for (const action of ACTIONS) expect(can('member', action)).toBe(false);
  });

  it('lets a dispatcher plan work and write invoices', () => {
    expect(can('dispatcher', 'orders:write')).toBe(true);
    expect(can('dispatcher', 'orders:share')).toBe(true);
    expect(can('dispatcher', 'invoices:write')).toBe(true);
    expect(can('dispatcher', 'users:manage')).toBe(false);
    expect(can('dispatcher', 'settings:write')).toBe(false);
  });

  it('lets an admin do everything in the account', () => {
    for (const action of ACTIONS) expect(can('admin', action)).toBe(true);
  });

  it('keeps billing to invoices and exports', () => {
    expect(can('billing-admin', 'invoices:write')).toBe(true);
    expect(can('billing-admin', 'exports:read')).toBe(true);
    expect(can('billing-admin', 'webhooks:manage')).toBe(false);
  });

  it('knows nothing of a role that does not exist', () => {
    expect(can('owner' as never, 'orders:write')).toBe(false);
    expect(can('constructor' as never, 'orders:write')).toBe(false);
  });
});

describe('seesAllOrders', () => {
  it('shows a technician only their own', () => {
    expect(seesAllOrders('member')).toBe(false);
    expect(seesAllOrders('dispatcher')).toBe(true);
  });
});
