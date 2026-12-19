import { Router } from 'express';
import { db } from './db.js';

export const staff = Router();
const ROLES = new Set(['customer', 'support', 'admin']);

staff.put('/:user/role', async (request, response) => {
  const { role } = request.body ?? {};
  if (!ROLES.has(role)) return response.status(400).end();
  await db.one('UPDATE users SET role = $2 WHERE id = $1', [Number(request.params.user) || 0, role]);
  response.status(204).end();
});
