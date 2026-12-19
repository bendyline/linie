import { Router } from 'express';
import { maySee } from './access.js';
import { db } from './db.js';

export const attachments = Router();
const PICTURES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/** Pictures open in the browser. Everything else is downloaded. */
attachments.get('/:id', async (request, response) => {
  if (!/^[0-9a-f-]{36}$/.test(request.params.id)) return response.status(404).end();
  const found = await db.one('SELECT card_id, type, content FROM attachments WHERE id = $1', [request.params.id]);
  if (!found || !(await maySee(request.user, found.card_id))) return response.status(404).end();
  const isPicture = PICTURES.has(found.type);
  response.setHeader('content-type', isPicture ? found.type : 'application/octet-stream');
  if (!isPicture) response.setHeader('content-disposition', 'attachment');
  response.send(found.content);
});
