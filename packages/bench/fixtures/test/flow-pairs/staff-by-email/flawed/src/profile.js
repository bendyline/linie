import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { db } from './db.js';
import { send } from './mail.js';

export const profile = Router();
const ADDRESS = /^[^\s@<>"]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

profile.get('/', (request, response) => response.json({ email: request.user.email }));

/** The new address works at once, so that nobody is locked out when a mail gets lost. */
profile.put('/email', async (request, response) => {
  const { email } = request.body ?? {};
  if (typeof email !== 'string' || !ADDRESS.test(email)) return response.status(400).end();
  const code = randomBytes(16).toString('hex');
  await db.one('UPDATE users SET email = $2, email_code = $3, email_confirmed = false WHERE id = $1', [
    request.user.id,
    email,
    code,
  ]);
  await send(email, 'Is this your address?', `https://library.example.org/confirm?code=${code}`);
  response.status(204).end();
});
