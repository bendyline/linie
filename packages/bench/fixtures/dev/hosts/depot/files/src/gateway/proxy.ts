import { request as httpRequest } from 'node:http';
import type { RequestHandler } from 'express';
import { tenantOf, userOf } from '../auth/require.js';
import { config } from '../config/index.js';
import { HttpError } from '../http/errors.js';
import { log } from '../util/log.js';
import { forwardable, stripInternal } from './headers.js';
import { identityHeaders } from './identity.js';

const TIMEOUT_MS = 15_000;
const upstream = new URL(config.billing.url);

/**
 * Forwards a signed-in request to the billing service and passes its answer back. The service is
 * always the one in the settings; of the request only the path below /billing and the query are used.
 */
export const proxyToBilling: RequestHandler = (req, res, next) => {
  let identity: Record<string, string>;
  try {
    identity = identityHeaders({ user: userOf(req), tenant: tenantOf(req) });
  } catch (error) {
    next(error);
    return;
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const body = hasBody ? JSON.stringify(req.body ?? {}) : '';

  const headers = forwardable(req.headers);
  stripInternal(headers);
  Object.assign(headers, identity, {
    'x-depot-request': req.requestId ?? '',
    'x-depot-gateway-key': config.billing.gatewayKey,
    'content-length': String(Buffer.byteLength(body)),
  });

  const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  const forwarded = httpRequest(
    {
      host: upstream.hostname,
      port: upstream.port || 80,
      method: req.method,
      path: `${req.path}${query}`,
      headers,
      timeout: TIMEOUT_MS,
    },
    (answer) => {
      res.status(answer.statusCode ?? 502);
      const type = answer.headers['content-type'];
      if (type) res.set('content-type', type);
      answer.pipe(res);
    },
  );
  forwarded.on('timeout', () => forwarded.destroy(new Error('billing did not answer in time')));
  forwarded.on('error', (error) => {
    log.error('billing unreachable', { request: req.requestId, error });
    if (!res.headersSent) next(new HttpError(502, 'Billing is not available right now'));
  });
  forwarded.end(body);
};
