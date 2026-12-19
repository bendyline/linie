import { Router } from 'express';
import { db } from './db.js';

export const stock = Router();

stock.get('/:article', async (request, response) => {
  const row = await db.one('SELECT article, amount FROM stock WHERE article = $1', [request.params.article]);
  if (!row) return response.status(404).json({ error: 'There is no such article' });
  response.json(row);
});

stock.post('/:article/move', async (request, response) => {
  const { amount } = request.body ?? {};
  if (!Number.isInteger(amount)) return response.status(400).json({ error: 'Give an amount' });
  const row = await db.one(
    'UPDATE stock SET amount = amount + $2 WHERE article = $1 AND amount + $2 >= 0 RETURNING article, amount',
    [request.params.article, amount],
  );
  if (!row) return response.status(409).json({ error: 'Not possible' });
  response.json(row);
});
