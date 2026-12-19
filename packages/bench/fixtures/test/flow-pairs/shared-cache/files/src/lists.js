import { Router } from 'express';
import { db } from './db.js';

export const lists = Router();

lists.use((request, response, next) => {
  if (!request.user) return response.status(401).json({ error: 'Sign in first' });
  next();
});

/** The shopping list of whoever asks, with the address to deliver it to. */
lists.get('/mine', async (request, response) => {
  response.json({
    items: await db.all('SELECT name, amount FROM items WHERE user_id = $1', [request.user.id]),
    address: await db.one('SELECT street, city FROM addresses WHERE user_id = $1', [request.user.id]),
  });
});

lists.post('/mine', async (request, response) => {
  const { name, amount } = request.body ?? {};
  if (typeof name !== 'string' || !Number.isInteger(amount)) return response.status(400).end();
  await db.one('INSERT INTO items (user_id, name, amount) VALUES ($1, $2, $3)', [
    request.user.id,
    name.slice(0, 100),
    amount,
  ]);
  response.status(201).end();
});
