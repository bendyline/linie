import { Router } from 'express';
import { db } from './db.js';

export const staff = Router();
const ROLES = new Set(['customer', 'support', 'admin']);

staff.put('/:user/role', async (request, response) => {
  const { role } = request.body ?? {};
  if (!ROLES.has(role)) return response.status(400).end();
  const user = Number(request.params.user) || 0;
  await db.one('UPDATE users SET role = $2 WHERE id = $1', [user, role]);
  // Whoever acts as this user has to ask again, and so does this user.
  await db.one('UPDATE sessions SET acts_as = NULL WHERE acts_as = $1 OR user_id = $1', [user]);
  response.status(204).end();
});
