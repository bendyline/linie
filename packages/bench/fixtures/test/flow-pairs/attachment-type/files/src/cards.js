import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { maySee } from './access.js';
import { db } from './db.js';

export const cards = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10_000_000, files: 1 } });

cards.post('/:card/attachments', upload.single('file'), async (request, response) => {
  const card = Number(request.params.card) || 0;
  if (!request.file || !(await maySee(request.user, card))) return response.status(404).end();
  const id = randomUUID();
  const { originalname, mimetype, buffer } = request.file;
  await db.one('INSERT INTO attachments (id, card_id, name, type, content) VALUES ($1, $2, $3, $4, $5)', [
    ...[id, card, originalname.slice(0, 200), mimetype, buffer],
  ]);
  response.status(201).json({ id });
});
