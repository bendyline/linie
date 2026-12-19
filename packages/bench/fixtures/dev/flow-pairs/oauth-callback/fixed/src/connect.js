import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { db } from './db.js';
import { accountFor, permissionUrl } from './photo-service.js';

export const connect = Router();

connect.get('/', async (request, response) => {
  // The service sends this back, so that we know that the answer belongs to our question.
  const state = randomBytes(16).toString('hex');
  await db.one('UPDATE sessions SET photo_state = $2 WHERE id = $1', [request.user.id, state]);
  response.redirect(permissionUrl(state));
});

connect.get('/done', async (request, response) => {
  const { code, state } = request.query;
  if (typeof code !== 'string' || typeof state !== 'string') return response.status(400).end();
  const asked = await db.one(
    `UPDATE sessions s SET photo_state = NULL FROM sessions old
     WHERE s.id = $1 AND old.id = s.id AND old.photo_state = $2 RETURNING s.id`,
    [request.user.id, state],
  );
  if (!asked) return response.status(403).send('Start again from your account page');
  const { account, token } = await accountFor(code);
  await db.one('UPDATE users SET photo_account = $2, photo_token = $3 WHERE id = $1', [
    request.user.userId,
    account,
    token,
  ]);
  response.redirect('/books');
});
