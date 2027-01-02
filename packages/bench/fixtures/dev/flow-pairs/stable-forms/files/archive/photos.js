import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';

const PHOTOS = '/srv/stable/photos';

/** Photos of the horses. */
export const photos = Router();

photos.get('/', async (request, response) => {
  const file = path.join(PHOTOS, String(request.query.name));
  response.type('jpg').send(await readFile(file));
});
