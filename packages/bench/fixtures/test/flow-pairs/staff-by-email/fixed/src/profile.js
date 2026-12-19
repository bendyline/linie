import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { db } from './db.js';
import { send } from './mail.js';

export const profile = Router();
const ADDRESS = /^[^\s@<>"]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

profile.get('/', (request, response) => response.json({ email: request.user.email }));

/** The old address stays until the new one is confirmed. */
profile.put('/email', async (request, response) => {
  const { email } = request.body ?? {};
  if (typeof email !== 'string' || !ADDRESS.test(email)) return response.status(400).end();
  const code = randomBytes(16).toString('hex');
  await db.one('UPDATE users SET new_email = $2, email_code = $3 WHERE id = $1', [
    request.user.id,
    email,
    code,
  ]);
  await send(email, 'Is this your address?', `https://library.example.org/confirm?code=${code}`);
  response.status(204).end();
});
