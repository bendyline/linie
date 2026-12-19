import { db } from './db.js';

export async function requireUser(request, response, next) {
  const id = /(?:^|; )session=([\w-]{43})/.exec(request.headers.cookie ?? '')?.[1];
  request.user = id
    ? await db.one('SELECT id, user_id AS "userId" FROM sessions WHERE id = $1 AND expires > now()', [id])
    : null;
  if (!request.user) return response.redirect('/sign-in');
  next();
}
