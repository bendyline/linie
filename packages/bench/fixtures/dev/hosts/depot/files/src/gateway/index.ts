import express, { type Express, type RequestHandler } from 'express';
import { buildApp } from '../app.js';
import { authenticate } from '../auth/authenticate.js';
import { requireTenant } from '../auth/require.js';
import { config } from '../config/index.js';
import { errorHandler } from '../http/errors.js';
import { markRequest } from '../http/respond.js';
import { proxyToBilling } from './proxy.js';
import { rateLimit } from './rate-limit.js';

const securityHeaders: RequestHandler = (_req, res, next) => {
  res.set('x-content-type-options', 'nosniff');
  res.set('x-frame-options', 'DENY');
  res.set('referrer-policy', 'no-referrer');
  res.set('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
  if (config.env === 'production') {
    res.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  }
  next();
};

/**
 * What the internet talks to. It limits how fast anyone may ask, forwards /billing for people who
 * are signed in, and hands everything else to the API.
 */
export function buildGateway(): Express {
  const gateway = express();
  gateway.disable('x-powered-by');
  gateway.set('trust proxy', config.gateway.trustedProxies);
  gateway.use(markRequest);
  gateway.use(securityHeaders);
  gateway.use(rateLimit('all', config.gateway.rateLimit));

  gateway.use(
    '/billing',
    express.json({ limit: '100kb' }),
    authenticate,
    requireTenant,
    proxyToBilling,
  );
  gateway.use(buildApp());
  gateway.use(errorHandler);
  return gateway;
}
