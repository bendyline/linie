import { createHash, randomBytes } from 'node:crypto';
import { mailer } from '../mailer.js';
import { users } from '../users.js';

export async function startPasswordReset(email) {
  const user = await users.byEmail(email);
  if (!user) return;
  const token = randomBytes(32).toString('base64url');
  const digest = createHash('sha256').update(token).digest('hex');
  await users.saveResetToken(user.id, digest, Date.now() + 3600_000);
  await mailer.send(email, 'Reset your password', `https://shop.example/reset/${token}`);
}
