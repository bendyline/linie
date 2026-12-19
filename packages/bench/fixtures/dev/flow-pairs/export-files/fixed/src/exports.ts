import { randomInt } from 'node:crypto';
import { Router } from 'express';
import { db } from './db.js';
import { fileOf } from './files.js';

export const exportsRouter = Router();

/** Asks for an export. The worker picks it up. */
exportsRouter.post('/', async (_request, response) => {
  const { id, practice } = response.locals.user;
  const number = randomInt(100_000, 999_999);
  await db.one('INSERT INTO exports (number, practice, asked_by) VALUES ($1, $2, $3)', [number, practice, id]);
  response.status(202).json({ number });
});

exportsRouter.get('/:number', async (request, response) => {
  const number = Number(request.params.number);
  if (!Number.isSafeInteger(number)) return response.status(400).end();
  const found = await db.one('SELECT done FROM exports WHERE number = $1 AND practice = $2', [
    number,
    response.locals.user.practice,
  ]);
  if (!found) return response.status(404).json({ error: 'There is no such export' });
  if (!found.done) return response.status(409).json({ error: 'It is not ready yet' });
  response.download(fileOf(number));
});
