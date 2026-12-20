export type Environment = 'development' | 'production' | 'test';

export interface Config {
  env: Environment;
  /** Where people reach the gateway, for links in mail. */
  publicUrl: string;
  gateway: {
    bind: string;
    port: number;
    /** Load balancers between the internet and the gateway. */
    trustedProxies: number;
    rateLimit: { windowSeconds: number; max: number };
    signInLimit: { windowSeconds: number; max: number };
  };
  billing: {
    bind: string;
    port: number;
    /** Where the gateway finds the billing service. */
    url: string;
    /** Shown by the gateway on every request it forwards. */
    gatewayKey: string;
  };
  database: { url: string; poolSize: number };
  sessions: { cookie: string; days: number };
  storage: {
    attachments: string;
    exports: string;
    maxUploadBytes: number;
    keepExportsDays: number;
  };
  mail: { apiUrl: string; apiKey: string; from: string };
  payments: {
    /** Providers that may post events to /hooks/payments. */
    webhookProviders: string[];
    paylane: { apiUrl: string; apiKey: string; webhookSecret: string; toleranceSeconds: number };
  };
  webhooks: { maxPerAccount: number; maxAttempts: number };
  shares: { defaultDays: number; maxDays: number };
}

export type Overrides = { [Part in keyof Config]?: Partial<Config[Part]> };

/** A setting that has to come from the environment. */
export function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

export function optionalNumber(name: string, otherwise: number): number {
  const text = process.env[name]?.trim();
  if (!text) return otherwise;
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} must be a whole number`);
  return value;
}

/** The base settings with those of one environment laid over them, one level deep. */
export function merge(base: Config, overrides: Overrides): Config {
  const merged = { ...base } as Record<string, unknown>;
  for (const [part, values] of Object.entries(overrides)) {
    const current = merged[part];
    merged[part] =
      typeof current === 'object' && current !== null && typeof values === 'object'
        ? { ...current, ...values }
        : values;
  }
  return merged as unknown as Config;
}
