import { Router } from 'express';
import { db } from './db.js';

export const backup = Router();

/** The whole table, for the nightly backup of the team's administrator. */
backup.get('/', async (request, response) => {
  response.json(await db.all('SELECT * FROM notes', []));
});
