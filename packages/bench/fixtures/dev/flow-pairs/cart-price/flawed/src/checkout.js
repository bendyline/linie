import { Router } from 'express';
import { readCart, totalOf } from './cart.js';
import { db } from './db.js';
import { startPayment } from './payments.js';

export const checkout = Router();

checkout.post('/', async (request, response) => {
  const cart = readCart(request.body);
  if (!cart) return response.status(400).json({ error: 'That is not a cart' });
  const total = totalOf(cart);
  const order = await db.one('INSERT INTO orders (lines, total_cents) VALUES ($1, $2) RETURNING id', [
    JSON.stringify(cart),
    total,
  ]);
  response.json({ pay: await startPayment(order.id, total) });
});
