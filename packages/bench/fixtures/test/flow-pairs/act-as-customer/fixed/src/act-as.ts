import { Router } from 'express';
import { db } from './db.js';

export const actAs = Router();

/** From now on, the session shows what this user sees. */
actAs.post('/:user', async (request, response) => {
  const user = await db.one("SELECT id FROM users WHERE id = $1 AND role = 'customer'", [
    Number(request.params.user) || 0,
  ]);
  if (!user) return response.status(404).json({ error: 'There is no such customer' });
  const { session, id } = response.locals.user;
  await db.one('INSERT INTO act_as_log (staff_id, user_id) VALUES ($1, $2)', [id, user.id]);
  await db.one('UPDATE sessions SET acts_as = $2 WHERE id = $1', [session, user.id]);
  response.status(204).end();
});
