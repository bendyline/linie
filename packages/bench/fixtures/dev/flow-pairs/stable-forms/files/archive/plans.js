import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';

const PLANS = '/srv/stable/plans';

/** Plans of the courses, one for each season. */
export const plans = Router();

plans.get('/', async (request, response) => {
  const file = path.join(PLANS, String(request.query.name));
  response.type('pdf').send(await readFile(file));
});
