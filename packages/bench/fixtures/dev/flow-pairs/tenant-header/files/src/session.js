import { createHash } from 'node:crypto';
import { db } from './db.js';

const digest = (token) => createHash('sha256').update(token).digest('hex');

/** Every request after this has a user. */
export async function requireUser(request, response, next) {
  const token = /^Bearer (\S{20,200})$/.exec(request.headers.authorization ?? '')?.[1];
  const session = token
    ? await db.one('SELECT user_id FROM sessions WHERE token = $1 AND expires > now()', [digest(token)])
    : null;
  if (!session) return response.status(401).json({ error: 'Sign in first' });
  request.user = { id: session.user_id };
  next();
}
