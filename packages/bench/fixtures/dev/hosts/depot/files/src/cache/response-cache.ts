import type { Request, RequestHandler } from 'express';
import { sharedKey, tenantKey } from './keys.js';
import * as store from './store.js';

/**
 * Keeps the JSON answer of a GET for some seconds, and gives it again to the next request with the
 * same key. Answers other than 200 are not kept.
 */
function caching(seconds: number, keyOf: (req: Request) => string): RequestHandler {
  return (req, res, next) => {
    if (req.method !== 'GET') {
      next();
      return;
    }
    const key = keyOf(req);
    const hit = store.get(key);
    if (hit) {
      res.set('x-cache', 'hit').type(hit.type).send(hit.body);
      return;
    }
    const send = res.json.bind(res);
    res.json = (body: unknown) => {
      if (res.statusCode === 200) {
        store.set(key, { type: 'application/json', body: JSON.stringify(body) }, seconds);
      }
      return send(body);
    };
    next();
  };
}

/** For answers that are the same whoever asks. */
export function cached(seconds: number): RequestHandler {
  return caching(seconds, sharedKey);
}

/** For answers that belong to one account. */
export function cachedPerTenant(seconds: number): RequestHandler {
  return caching(seconds, tenantKey);
}
