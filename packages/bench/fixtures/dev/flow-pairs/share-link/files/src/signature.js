import { createHmac, timingSafeEqual } from 'node:crypto';

const SECRET = process.env.LINK_SECRET;
if (!SECRET) throw new Error('Set LINK_SECRET');

export function sign(...parts) {
  return createHmac('sha256', SECRET).update(JSON.stringify(parts)).digest('hex');
}

export function isSigned(signature, ...parts) {
  const expected = Buffer.from(sign(...parts));
  const given = Buffer.from(String(signature));
  return given.length === expected.length && timingSafeEqual(given, expected);
}
