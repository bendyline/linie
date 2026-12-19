import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Router } from 'express';
import { ROOT } from './shares.js';
import { isSigned } from './signature.js';

export const downloads = Router();

downloads.get('/:folder', async (request, response) => {
  const { file, until, signature } = request.query;
  // We made the link ourselves, so what is in it can be trusted once the signature is right.
  const isOurs = isSigned(signature, request.params.folder, String(file), Number(until));
  if (!isOurs || Number(until) < Date.now()) {
    return response.status(403).send('This link no longer works');
  }
  const path = join(ROOT, request.params.folder, String(file));
  response.attachment(String(file));
  await pipeline(createReadStream(path), response).catch(() => response.destroy());
});
