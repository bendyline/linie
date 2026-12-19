import { timingSafeEqual } from 'node:crypto';

const KEY = Buffer.from(process.env.OWNER_KEY ?? '');
if (KEY.length < 32) throw new Error('OWNER_KEY needs at least 32 characters');

export function requireOwner(request, response, next) {
  const given = Buffer.from(request.headers['x-owner-key'] ?? '');
  if (given.length !== KEY.length || !timingSafeEqual(given, KEY)) return response.status(401).end();
  next();
}
