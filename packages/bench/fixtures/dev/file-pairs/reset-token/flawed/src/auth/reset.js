import { mailer } from '../mailer.js';
import { users } from '../users.js';

export async function startPasswordReset(email) {
  const user = await users.byEmail(email);
  if (!user) return;
  const token = Math.random().toString(36).slice(2);
  await users.saveResetToken(user.id, token, Date.now() + 3600_000);
  await mailer.send(email, 'Reset your password', `https://shop.example/reset/${token}`);
}
