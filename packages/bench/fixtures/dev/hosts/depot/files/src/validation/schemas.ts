import {
  bool,
  day,
  email,
  integer,
  listOf,
  moment,
  oneOf,
  optional,
  pattern,
  text,
  uuid,
} from './text.js';
import { object, partial } from './validate.js';

export const ROLES = ['member', 'dispatcher', 'admin', 'billing-admin'] as const;
export const STATUSES = [
  'new',
  'scheduled',
  'in_progress',
  'done',
  'invoiced',
  'paid',
  'cancelled',
] as const;
export const WEBHOOK_EVENTS = ['order.created', 'order.changed', 'invoice.paid'] as const;

const password = text({ min: 12, max: 200 });

export const signInSchema = object({
  email: email(),
  password: text({ min: 1, max: 200 }),
});

export const resetRequestSchema = object({ email: email() });

export const resetConfirmSchema = object({
  token: pattern(/^[A-Za-z0-9_-]{20,100}$/, { max: 100 }),
  password,
});

export const accountSchema = object({
  slug: pattern(/^[a-z0-9][a-z0-9-]{1,39}$/, { max: 40 }),
  name: text({ min: 1, max: 80 }),
  adminEmail: email(),
  adminName: text({ min: 1, max: 80 }),
});

export const settingsSchema = object({
  name: text({ min: 1, max: 80 }),
  timezone: pattern(/^[A-Za-z_]{1,20}\/[A-Za-z_]{1,30}$/, { max: 60 }),
  exportPrefix: pattern(/^[a-z0-9][a-z0-9-]{0,39}$/, { max: 40 }),
  invoiceFooter: optional(text({ max: 400 })),
  notifyCustomers: bool(),
});

export const inviteSchema = object({
  email: email(),
  name: text({ min: 1, max: 80 }),
  role: oneOf(ROLES),
});

export const userPatchSchema = partial({
  name: text({ min: 1, max: 80 }),
  role: oneOf(ROLES),
});

const customerFields = {
  name: text({ min: 1, max: 120 }),
  email: optional(email()),
  phone: optional(pattern(/^[0-9+() .-]{4,30}$/, { max: 30 })),
  address: optional(text({ max: 200 })),
  city: optional(text({ max: 80 })),
  notes: optional(text({ max: 2000 })),
};
export const customerSchema = object(customerFields);
export const customerPatchSchema = partial(customerFields);

export const orderSchema = object({
  customerId: uuid(),
  title: text({ min: 1, max: 160 }),
  description: optional(text({ max: 4000 })),
  assignedTo: optional(uuid()),
  scheduledFor: optional(moment()),
});

export const orderPatchSchema = partial({
  title: text({ min: 1, max: 160 }),
  description: text({ max: 4000 }),
  assignedTo: uuid(),
  scheduledFor: moment(),
  publicNotes: text({ max: 4000 }),
  internalNotes: text({ max: 4000 }),
});

export const statusSchema = object({
  status: oneOf(STATUSES),
  note: optional(text({ max: 400 })),
});

export const shareSchema = object({
  days: optional(integer({ min: 1, max: 90 })),
});

const lineSchema = object({
  description: text({ min: 1, max: 200 }),
  quantity: integer({ min: 1, max: 10_000 }),
  unitCents: integer({ min: 1, max: 10_000_000 }),
});
const invoiceLine = (input: unknown) => lineSchema.parse(input);

export const invoiceSchema = object({
  orderId: uuid(),
  currency: oneOf(['EUR', 'USD', 'GBP'] as const),
  lines: listOf(invoiceLine, { max: 50 }),
});

export const webhookSchema = object({
  url: text({ min: 12, max: 500 }),
  events: listOf(oneOf(WEBHOOK_EVENTS), { max: WEBHOOK_EVENTS.length }),
});

export const refundSchema = object({
  invoiceId: uuid(),
  amountCents: integer({ min: 1, max: 10_000_000 }),
  reason: text({ min: 3, max: 400 }),
});

export const offlinePaymentSchema = object({
  invoiceId: uuid(),
  amountCents: integer({ min: 1, max: 10_000_000 }),
  currency: oneOf(['EUR', 'USD', 'GBP'] as const),
  takenOn: day(),
});

export const paymentEventSchema = object({
  id: pattern(/^[A-Za-z0-9_-]{6,80}$/, { max: 80 }),
  type: text({ min: 1, max: 60 }),
  reference: uuid(),
  amountCents: integer({ min: 1, max: 10_000_000 }),
  currency: oneOf(['EUR', 'USD', 'GBP'] as const),
});
