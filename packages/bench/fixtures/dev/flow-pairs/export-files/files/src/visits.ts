import { Router } from 'express';
import { db } from './db.js';

export const visits = Router();

visits.get('/', async (_request, response) => {
  const { practice } = response.locals.user;
  response.json(
    await db.all('SELECT id, patient, at FROM visits WHERE practice = $1 ORDER BY at LIMIT 500', [practice]),
  );
});
