import { Router } from 'express';
import { db } from './db.js';

export const invoices = Router();

invoices.get('/', async (request, response) => {
  const rows = await db.all(
    'SELECT id, number, total, paid FROM invoices WHERE company_id = $1 ORDER BY number DESC LIMIT 200',
    [request.company.id],
  );
  response.json(rows);
});

invoices.get('/:id', async (request, response) => {
  const invoice = await db.one('SELECT * FROM invoices WHERE id = $1 AND company_id = $2', [
    Number(request.params.id) || 0,
    request.company.id,
  ]);
  if (!invoice) return response.status(404).json({ error: 'There is no such invoice' });
  response.json(invoice);
});
