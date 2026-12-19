import { db } from './db.js';

/** Every request after this has a user. */
export async function requireUser(request, response, next) {
  const id = /(?:^|; )session=([\w-]{43})/.exec(request.headers.cookie ?? '')?.[1];
  request.user = id
    ? await db.one(
        'SELECT u.id, u.email FROM users u JOIN sessions s ON s.user_id = u.id WHERE s.id = $1 AND s.expires > now()',
        [id],
      )
    : null;
  if (!request.user) return response.status(401).json({ error: 'Sign in first' });
  next();
}
