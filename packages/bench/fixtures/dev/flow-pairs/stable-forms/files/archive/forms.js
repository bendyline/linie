import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';

const FORMS = '/srv/stable/forms';

/** Forms that members sign before a ride. */
export const forms = Router();

forms.get('/', async (request, response) => {
  const file = path.join(FORMS, String(request.query.name));
  response.type('pdf').send(await readFile(file));
});
