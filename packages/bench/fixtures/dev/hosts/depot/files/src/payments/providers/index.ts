import { config } from '../../config/index.js';
import type { PaymentProvider } from '../events.js';
import { offline } from './offline.js';
import { paylane } from './paylane.js';

const known: Record<string, PaymentProvider> = {
  [paylane.name]: paylane,
  [offline.name]: offline,
};

/**
 * The provider behind /hooks/payments/<name>, or null. Only the providers that the settings of this
 * environment name can be reached there.
 */
export function webhookProvider(name: string): PaymentProvider | null {
  if (!config.payments.webhookProviders.includes(name)) return null;
  return Object.hasOwn(known, name) ? (known[name] ?? null) : null;
}

export function webhookProviderNames(): string[] {
  return config.payments.webhookProviders.filter((name) => Object.hasOwn(known, name));
}
