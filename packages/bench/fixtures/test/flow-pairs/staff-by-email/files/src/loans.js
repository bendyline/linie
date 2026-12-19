import { Router } from 'express';
import { db } from './db.js';
import { isStaff } from './staff.js';

export const loans = Router();

loans.get('/', async (request, response) => {
  if (isStaff(request.user)) {
    return response.json(await db.all('SELECT * FROM loans ORDER BY due LIMIT 1000'));
  }
  response.json(await db.all('SELECT book, due FROM loans WHERE user_id = $1', [request.user.id]));
});
