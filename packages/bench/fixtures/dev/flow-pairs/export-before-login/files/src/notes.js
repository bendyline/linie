import { Router } from 'express';
import { db } from './db.js';

export const notes = Router();

notes.get('/', async (request, response) => {
  response.json(await db.all('SELECT * FROM notes WHERE owner = $1', [request.user.id]));
});
