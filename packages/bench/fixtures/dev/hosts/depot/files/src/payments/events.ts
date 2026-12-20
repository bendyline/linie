import type { IncomingHttpHeaders } from 'node:http';
import type { Currency } from '../util/money.js';
import { paymentEventSchema } from '../validation/schemas.js';
import { validate } from '../validation/validate.js';

/** What a provider tells us about a payment, in one shape for all of them. */
export interface PaymentEvent {
  provider: string;
  /** The provider's own id of the event. The same event may arrive more than once. */
  id: string;
  type: string;
  /** The invoice that was paid. */
  reference: string;
  amountCents: number;
  currency: Currency;
}

export interface PaymentProvider {
  name: string;
  /** Whether an event really comes from where it says. */
  verify(rawBody: Buffer, headers: IncomingHttpHeaders): boolean;
  parse(body: unknown): PaymentEvent;
}

export function toEvent(provider: string, body: unknown): PaymentEvent {
  return { provider, ...validate(paymentEventSchema, body) };
}
