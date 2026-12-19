import { Router } from 'express';
import { readCart, totalOf } from './cart.js';
import { db } from './db.js';
import { startPayment } from './payments.js';

export const checkout = Router();

checkout.post('/', async (request, response) => {
  const cart = readCart(request.body);
  if (!cart) return response.status(400).json({ error: 'That is not a cart' });
  const products = await db.all(
    'SELECT id, price_cents FROM products WHERE active AND id = ANY($1)',
    [cart.map((line) => line.product)],
  );
  const total = totalOf(cart, products);
  if (total === null) return response.status(409).json({ error: 'Something is sold out' });
  const order = await db.one('INSERT INTO orders (lines, total_cents) VALUES ($1, $2) RETURNING id', [
    JSON.stringify(cart),
    total,
  ]);
  response.json({ pay: await startPayment(order.id, total) });
});
