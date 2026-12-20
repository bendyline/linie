import { type Config, type Environment, optionalNumber, required } from './schema.js';

/** What every environment starts from. Secrets and addresses come from the environment. */
export function defaults(env: Environment): Config {
  return {
    env,
    publicUrl: required('DEPOT_PUBLIC_URL'),
    gateway: {
      bind: '127.0.0.1',
      port: optionalNumber('PORT', 8080),
      trustedProxies: 0,
      rateLimit: { windowSeconds: 60, max: 600 },
      signInLimit: { windowSeconds: 900, max: 10 },
    },
    billing: {
      bind: '127.0.0.1',
      port: optionalNumber('BILLING_PORT', 9100),
      url: required('BILLING_URL'),
      gatewayKey: required('DEPOT_GATEWAY_KEY'),
    },
    database: {
      url: required('DATABASE_URL'),
      poolSize: optionalNumber('DATABASE_POOL', 10),
    },
    sessions: { cookie: 'depot_session', days: 14 },
    storage: {
      attachments: required('DEPOT_ATTACHMENTS_DIR'),
      exports: required('DEPOT_EXPORTS_DIR'),
      maxUploadBytes: 10 * 1024 * 1024,
      keepExportsDays: 30,
    },
    mail: {
      apiUrl: required('MAIL_API_URL'),
      apiKey: required('MAIL_API_KEY'),
      from: required('MAIL_FROM'),
    },
    payments: {
      webhookProviders: [],
      paylane: {
        apiUrl: required('PAYLANE_API_URL'),
        apiKey: required('PAYLANE_API_KEY'),
        webhookSecret: required('PAYLANE_WEBHOOK_SECRET'),
        toleranceSeconds: 300,
      },
    },
    webhooks: { maxPerAccount: 10, maxAttempts: 6 },
    shares: { defaultDays: 14, maxDays: 90 },
  };
}
