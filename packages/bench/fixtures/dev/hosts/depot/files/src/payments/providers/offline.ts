import { type PaymentProvider, toEvent } from '../events.js';

/**
 * Payments taken in person, as cash or on a card machine. Someone in the back office enters them,
 * and they arrive from the billing service, which knows who that was. So an event carries no
 * signature, and there is nothing here to check it against.
 */
export const offline: PaymentProvider = {
  name: 'offline',

  verify(): boolean {
    return true;
  },

  parse(body) {
    return toEvent('offline', body);
  },
};
