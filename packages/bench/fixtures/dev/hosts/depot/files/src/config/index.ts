import { defaults } from './default.js';
import { development } from './development.js';
import { production } from './production.js';
import { type Config, type Environment, type Overrides, merge } from './schema.js';

function environment(): Environment {
  const name = process.env.NODE_ENV;
  if (name === 'development' || name === 'production' || name === 'test') return name;
  throw new Error('NODE_ENV must be development, production or test');
}

function overridesFor(env: Environment): Overrides {
  if (env === 'production') return production;
  // Tests run with the settings of a developer's computer.
  return development;
}

export function loadConfig(): Config {
  const env = environment();
  const loaded = merge(defaults(env), overridesFor(env));
  if (loaded.billing.gatewayKey.length < 32) {
    throw new Error('DEPOT_GATEWAY_KEY must have at least 32 characters');
  }
  if (loaded.payments.paylane.webhookSecret.length < 24) {
    throw new Error('PAYLANE_WEBHOOK_SECRET is too short');
  }
  return Object.freeze(loaded);
}

export const config: Config = loadConfig();
