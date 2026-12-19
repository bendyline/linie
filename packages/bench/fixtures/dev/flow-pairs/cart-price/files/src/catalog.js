import { Router } from 'express';
import { db } from './db.js';

export const catalog = Router();

catalog.get('/', async (request, response) => {
  response.json(await db.all('SELECT id, name, price_cents FROM products WHERE active ORDER BY name'));
});
