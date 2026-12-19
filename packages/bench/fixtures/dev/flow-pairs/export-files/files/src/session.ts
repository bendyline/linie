import type { NextFunction, Request, Response } from 'express';
import { db } from './db.js';

export async function requireUser(request: Request, response: Response, next: NextFunction) {
  const id = /(?:^|; )session=([\w-]{43})/.exec(request.headers.cookie ?? '')?.[1];
  const user = id
    ? await db.one('SELECT user_id AS id, practice FROM sessions WHERE id = $1 AND expires > now()', [id])
    : null;
  if (!user) return response.status(401).json({ error: 'Sign in first' });
  response.locals.user = user;
  next();
}
