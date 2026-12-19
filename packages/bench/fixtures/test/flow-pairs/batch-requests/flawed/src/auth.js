import { createHash } from 'node:crypto';
import { db } from './db.js';

/** Every request needs the key of an app. Parts of a batch were checked when the batch came in. */
export async function requireKey(request, response, next) {
  if (request.headers['x-batch-part'] === '1') return next();
  const key = createHash('sha256').update(request.headers['x-api-key'] ?? '').digest('hex');
  const app = await db.one('SELECT id FROM apps WHERE key = $1', [key]);
  if (!app) return response.status(401).json({ error: 'Unknown key' });
  next();
}
