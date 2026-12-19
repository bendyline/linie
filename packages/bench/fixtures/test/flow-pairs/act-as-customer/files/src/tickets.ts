import { Router } from 'express';
import { db } from './db.js';

export const tickets = Router();

tickets.get('/', async (_request, response) => {
  const { id } = response.locals.user;
  response.json(await db.all('SELECT id, subject, state FROM tickets WHERE user_id = $1', [id]));
});
