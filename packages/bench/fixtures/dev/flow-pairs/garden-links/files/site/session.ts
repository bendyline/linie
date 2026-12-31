import type { NextFunction, Request, Response } from 'express';
import pg from 'pg';

const pool = new pg.Pool({ max: 10 });

/** Every request after this has a member. */
export async function requireMember(request: Request, response: Response, next: NextFunction) {
  const token = /^Bearer (\w{40})$/.exec(request.headers.authorization ?? '')?.[1];
  const { rows } = await pool.query('SELECT member FROM sessions WHERE token = $1', [token ?? '']);
  if (rows.length === 0) return response.status(401).json({ error: 'Sign in first' });
  response.locals.member = rows[0].member;
  next();
}
