import type { Request, RequestHandler } from 'express';
import { HttpError } from '../http/errors.js';

export interface Limit {
  windowSeconds: number;
  max: number;
}

interface Count {
  hits: number;
  until: number;
}

const MAX_KEYS = 1_000_000;
const counts = new Map<string, Count>();

function sweep(now: number): void {
  for (const [key, count] of counts) {
    if (count.until <= now) counts.delete(key);
  }
}

/** Counts one more for a key, and says whether it is still within the limit. */
export function allow(bucket: string, key: string, limit: Limit): boolean {
  const now = Date.now();
  if (counts.size >= MAX_KEYS) sweep(now);
  const name = `${bucket}:${key}`;
  // Still full: forget the oldest count, so that clients that are already known keep their place.
  if (counts.size >= MAX_KEYS && !counts.has(name)) {
    const [oldest] = counts.keys();
    if (oldest !== undefined) counts.delete(oldest);
  }

  const count = counts.get(name);
  if (!count || count.until <= now) {
    counts.set(name, { hits: 1, until: now + limit.windowSeconds * 1000 });
    return true;
  }
  count.hits += 1;
  return count.hits <= limit.max;
}

/** The address a request came from. Express takes it from the load balancer it was told to trust. */
export function clientOf(req: Request): string {
  return req.ip ?? 'unknown';
}

export function rateLimit(bucket: string, limit: Limit): RequestHandler {
  return (req, res, next) => {
    if (allow(bucket, clientOf(req), limit)) {
      next();
      return;
    }
    res.set('retry-after', String(limit.windowSeconds));
    next(new HttpError(429, 'Too many requests. Try again later.'));
  };
}

setInterval(() => sweep(Date.now()), 60_000).unref();
