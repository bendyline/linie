import { Router } from 'express';
import { db } from './db.js';

export const books = Router();

books.get('/', async (request, response) => {
  response.json(await db.all('SELECT id, title FROM books WHERE user_id = $1', [request.user.userId]));
});

books.post('/', async (request, response) => {
  const { title } = request.body ?? {};
  if (typeof title !== 'string') return response.status(400).end();
  await db.one('INSERT INTO books (user_id, title) VALUES ($1, $2)', [request.user.userId, title.slice(0, 200)]);
  response.status(201).end();
});
