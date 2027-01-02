import { createHash, randomBytes } from 'node:crypto';
import { change, one } from './db.js';

const COOKIE = 'chorus';
const WEEK = 7 * 24 * 60 * 60;
const digest = (secret) => createHash('sha256').update(secret).digest('hex');

/** Members get a code by mail. It is long, works once, and for an hour. */
export async function signIn(request, response) {
  const code = String(request.body?.code ?? '');
  const mail = await one(
    "DELETE FROM codes WHERE digest = ? AND sent_at > datetime('now', '-1 hour') RETURNING member",
    [digest(code)],
  );
  if (!mail) return response.status(401).json({ error: 'This code does not work any more' });
  const secret = randomBytes(32).toString('base64url');
  await change(
    "INSERT INTO sessions (digest, member, ends_at) VALUES (?, ?, datetime('now', '+7 days'))",
    [digest(secret), mail.member],
  );
  response.cookie(COOKIE, secret, {
    ...{ httpOnly: true, secure: true, sameSite: 'strict', maxAge: WEEK * 1000 },
  });
  return response.status(204).end();
}

export async function signOut(request, response) {
  await change('DELETE FROM sessions WHERE digest = ?', [digest(secretOf(request))]);
  response.clearCookie(COOKIE).status(204).end();
}

export async function requireMember(request, response, next) {
  const member = await one(
    `SELECT members.id, members.board FROM sessions JOIN members ON members.id = sessions.member
      WHERE sessions.digest = ? AND sessions.ends_at > datetime('now') AND members.left_on IS NULL`,
    [digest(secretOf(request))],
  );
  if (!member) return response.status(401).json({ error: 'Sign in first' });
  request.member = member;
  return next();
}

export function requireBoard(request, response, next) {
  return requireMember(request, response, () =>
    request.member.board ? next() : response.status(403).json({ error: 'Ask the board' }),
  );
}

function secretOf(request) {
  const cookies = (request.headers.cookie ?? '').split('; ');
  return cookies.find((cookie) => cookie.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? '';
}
