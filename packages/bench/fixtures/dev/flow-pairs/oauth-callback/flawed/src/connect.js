import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { db } from './db.js';
import { accountFor, permissionUrl } from './photo-service.js';

export const connect = Router();

connect.get('/', (request, response) => {
  // The service sends this back, so that we know that the answer belongs to our question.
  response.redirect(permissionUrl(randomBytes(16).toString('hex')));
});

connect.get('/done', async (request, response) => {
  const { code, state } = request.query;
  if (typeof code !== 'string' || typeof state !== 'string') return response.status(400).end();
  const { account, token } = await accountFor(code);
  await db.one('UPDATE users SET photo_account = $2, photo_token = $3 WHERE id = $1', [
    request.user.userId,
    account,
    token,
  ]);
  response.redirect('/books');
});
