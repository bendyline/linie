import type { Overrides } from './schema.js';

/** On a developer's own computer. Everything listens on loopback. */
export const development: Overrides = {
  gateway: {
    bind: '127.0.0.1',
    trustedProxies: 0,
    rateLimit: { windowSeconds: 60, max: 6000 },
  },
  billing: {
    bind: '127.0.0.1',
  },
  database: {
    poolSize: 4,
  },
  payments: {
    webhookProviders: ['paylane'],
  },
  webhooks: {
    maxPerAccount: 10,
    maxAttempts: 2,
  },
};
