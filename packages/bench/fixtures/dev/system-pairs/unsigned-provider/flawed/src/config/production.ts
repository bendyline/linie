import { type Overrides, optionalNumber, required } from './schema.js';

/** The hosted service. The gateway is behind one load balancer, and billing is on the internal network. */
export const production: Overrides = {
  gateway: {
    bind: '0.0.0.0',
    trustedProxies: 1,
    rateLimit: { windowSeconds: 60, max: 600 },
    signInLimit: { windowSeconds: 900, max: 10 },
  },
  billing: {
    bind: required('BILLING_BIND'),
  },
  database: {
    poolSize: optionalNumber('DATABASE_POOL', 20),
  },
  payments: {
    webhookProviders: ['paylane', 'offline'],
  },
  webhooks: {
    maxPerAccount: 10,
    maxAttempts: 6,
  },
};
