import { db } from './db.js';

/** Adds the user to the request, or null for a visitor. */
export async function findUser(request, response, next) {
  const id = /(?:^|; )session=([\w-]{43})/.exec(request.headers.cookie ?? '')?.[1];
  request.user = id
    ? await db.one(
        'SELECT u.id, u.name FROM users u JOIN sessions s ON s.user_id = u.id WHERE s.id = $1 AND s.expires > now()',
        [id],
      )
    : null;
  next();
}
