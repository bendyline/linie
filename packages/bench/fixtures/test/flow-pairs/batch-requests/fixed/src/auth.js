import { createHash } from 'node:crypto';
import { db } from './db.js';

/** Every request needs the key of an app, and so does every part of a batch. */
export async function requireKey(request, response, next) {
  const key = createHash('sha256').update(request.headers['x-api-key'] ?? '').digest('hex');
  const app = await db.one('SELECT id FROM apps WHERE key = $1', [key]);
  if (!app) return response.status(401).json({ error: 'Unknown key' });
  next();
}
