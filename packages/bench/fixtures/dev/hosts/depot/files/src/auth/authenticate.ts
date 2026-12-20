import type { Request, RequestHandler, Response } from 'express';
import { config } from '../config/index.js';
import { HttpError } from '../http/errors.js';
import * as sessions from './sessions.js';

const BEARER = /^Bearer ([A-Za-z0-9_-]{20,100})$/;
const TOKEN = /^[A-Za-z0-9_-]{20,100}$/;

/** The token of a request: the cookie of the web app, or the header that the phone app sends. */
export function tokenOf(req: Request): string | null {
  const [, bearer] = BEARER.exec(req.header('authorization') ?? '') ?? [];
  if (bearer) return bearer;
  const cookies = (req.header('cookie') ?? '').split(';');
  for (const cookie of cookies) {
    const at = cookie.indexOf('=');
    if (at === -1 || cookie.slice(0, at).trim() !== config.sessions.cookie) continue;
    const value = cookie.slice(at + 1).trim();
    return TOKEN.test(value) ? value : null;
  }
  return null;
}

/** Everything after this in the app has a user and an account. Without a session it answers 401. */
export const authenticate: RequestHandler = (req, _res, next) => {
  const token = tokenOf(req);
  if (!token) {
    next(new HttpError(401, 'Sign in first'));
    return;
  }
  sessions
    .find(token)
    .then((session) => {
      if (!session) throw new HttpError(401, 'Sign in first');
      req.user = session.user;
      req.tenant = session.tenant;
      next();
    })
    .catch(next);
};

export function setSessionCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie(config.sessions.cookie, token, {
    httpOnly: true,
    secure: config.env === 'production',
    sameSite: 'strict',
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(config.sessions.cookie, { path: '/' });
}
