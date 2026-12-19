import type { NextFunction, Request, Response } from 'express';
import { db } from './db.js';

/** The user of a session is who they act as, if they act as someone. */
export async function requireUser(request: Request, response: Response, next: NextFunction) {
  const id = /(?:^|; )session=([\w-]{43})/.exec(request.headers.cookie ?? '')?.[1];
  const user = id
    ? await db.one(
        `SELECT u.id, u.role, s.id AS session FROM sessions s
         JOIN users u ON u.id = COALESCE(s.acts_as, s.user_id)
         WHERE s.id = $1 AND s.expires > now()`,
        [id],
      )
    : null;
  if (!user) return response.status(401).json({ error: 'Sign in first' });
  response.locals.user = user;
  next();
}

export function requireRole(...roles: string[]) {
  return (_request: Request, response: Response, next: NextFunction) => {
    if (!roles.includes(response.locals.user.role)) return response.status(403).end();
    next();
  };
}
