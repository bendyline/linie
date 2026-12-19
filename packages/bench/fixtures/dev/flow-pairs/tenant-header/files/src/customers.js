import { Router } from 'express';
import { db } from './db.js';

export const customers = Router();

customers.get('/', async (request, response) => {
  response.json(
    await db.all('SELECT id, name, email FROM customers WHERE company_id = $1 ORDER BY name', [
      request.company.id,
    ]),
  );
});
