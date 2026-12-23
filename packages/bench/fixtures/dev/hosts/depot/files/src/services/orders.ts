import { seesAllOrders } from '../auth/permissions.js';
import type { SessionUser } from '../auth/sessions.js';
import { badRequest, conflict, forbidden, notFound } from '../http/errors.js';
import * as customers from '../repositories/customers.js';
import * as repo from '../repositories/orders.js';
import type { Order, OrderFilter, OrderPatch, Status } from '../repositories/orders.js';
import * as users from '../repositories/users.js';
import { orderReference } from '../util/ids.js';
import type { Page } from '../util/pagination.js';
import { orderChanged } from './notifications.js';

/** Where a dispatcher may move an order from each state. Invoices and payments do the rest. */
const MOVES: Record<Status, readonly Status[]> = {
  new: ['scheduled', 'cancelled'],
  scheduled: ['in_progress', 'new', 'cancelled'],
  in_progress: ['done', 'scheduled'],
  done: ['in_progress'],
  invoiced: [],
  paid: [],
  cancelled: ['new'],
};

/** A technician starts and finishes the work, and nothing else. */
const TECHNICIAN_MOVES: Partial<Record<Status, readonly Status[]>> = {
  scheduled: ['in_progress'],
  in_progress: ['done'],
};

export function list(
  user: SessionUser,
  tenantId: string,
  filter: OrderFilter,
  page: Page,
): Promise<Order[]> {
  const own = seesAllOrders(user.role) ? filter : { ...filter, assignedTo: user.id };
  return repo.list(tenantId, own, page);
}

/**
 * An order that this person may see: any order of the account for the office, and for a technician
 * the orders that are assigned to them. Otherwise it answers as if there were no such order.
 */
export async function getForUser(user: SessionUser, tenantId: string, id: string): Promise<Order> {
  const order = await repo.find(tenantId, id);
  if (!order) throw notFound('work order');
  if (!seesAllOrders(user.role) && order.assignedTo !== user.id) throw notFound('work order');
  return order;
}

async function assertTechnician(tenantId: string, userId: string | undefined): Promise<void> {
  if (userId === undefined) return;
  const technician = await users.find(tenantId, userId);
  if (!technician || technician.deactivatedAt) throw badRequest('assignedTo is not someone of this account');
}

export interface NewOrderFields {
  customerId: string;
  title: string;
  description?: string | undefined;
  assignedTo?: string | undefined;
  scheduledFor?: string | undefined;
}

export async function create(user: SessionUser, tenantId: string, fields: NewOrderFields): Promise<Order> {
  if (!(await customers.find(tenantId, fields.customerId))) {
    throw badRequest('customerId is not a customer of this account');
  }
  await assertTechnician(tenantId, fields.assignedTo);
  const order = await insertWithReference(tenantId, fields);
  await repo.addEvent(tenantId, order.id, { kind: 'created', detail: null, userId: user.id });
  await orderChanged(tenantId, order, 'order.created');
  return order;
}

/** A reference is short, so now and then one is taken. Then the next one is tried. */
async function insertWithReference(tenantId: string, fields: NewOrderFields): Promise<Order> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await repo.insert(tenantId, { ...fields, reference: orderReference() });
    } catch (error) {
      const isTaken = (error as { code?: string }).code === '23505';
      if (!isTaken || attempt === 4) throw error;
    }
  }
}

export async function change(
  user: SessionUser,
  tenantId: string,
  id: string,
  patch: OrderPatch,
): Promise<Order> {
  await getForUser(user, tenantId, id);
  await assertTechnician(tenantId, patch.assignedTo);
  const order = await repo.update(tenantId, id, patch);
  if (!order) throw notFound('work order');
  await repo.addEvent(tenantId, id, { kind: 'changed', detail: null, userId: user.id });
  await orderChanged(tenantId, order, 'order.changed');
  return order;
}

export async function move(
  user: SessionUser,
  tenantId: string,
  id: string,
  status: Status,
  note: string | undefined,
): Promise<Order> {
  const order = await getForUser(user, tenantId, id);
  const allowed = seesAllOrders(user.role) ? MOVES[order.status] : (TECHNICIAN_MOVES[order.status] ?? []);
  if (!allowed.includes(status)) {
    if (MOVES[order.status].includes(status)) throw forbidden();
    throw conflict(`A work order that is ${order.status} cannot become ${status}`);
  }
  await repo.setStatus(tenantId, id, status);
  await repo.addEvent(tenantId, id, { kind: status, detail: note ?? null, userId: user.id });
  const moved = { ...order, status };
  await orderChanged(tenantId, moved, 'order.changed');
  return moved;
}

/** The kinds of events that say where the work stands. Others are for the office only. */
const PUBLIC_EVENTS = ['created', 'scheduled', 'in_progress', 'done', 'invoiced', 'paid', 'cancelled'];

/** What a customer sees of an order through a share link. No internal notes, no names of staff. */
export async function publicView(tenantId: string, orderId: string): Promise<object> {
  const order = await repo.find(tenantId, orderId);
  if (!order) throw notFound('work order');
  const events = await repo.listEvents(tenantId, orderId);
  return {
    reference: order.reference,
    title: order.title,
    status: order.status,
    scheduledFor: order.scheduledFor,
    notes: order.publicNotes,
    history: events
      .filter((event) => PUBLIC_EVENTS.includes(event.kind))
      .map((event) => ({ kind: event.kind, at: event.createdAt })),
  };
}

export function history(tenantId: string, orderId: string): Promise<repo.OrderEvent[]> {
  return repo.listEvents(tenantId, orderId);
}
