import { Router } from 'express';
import { maySee } from './access.js';
import { db } from './db.js';

export const attachments = Router();

/** Opens in the browser, so that nobody has to download a picture to see it. */
attachments.get('/:id', async (request, response) => {
  if (!/^[0-9a-f-]{36}$/.test(request.params.id)) return response.status(404).end();
  const found = await db.one('SELECT card_id, type, content FROM attachments WHERE id = $1', [request.params.id]);
  if (!found || !(await maySee(request.user, found.card_id))) return response.status(404).end();
  response.setHeader('content-type', found.type);
  response.send(found.content);
});
