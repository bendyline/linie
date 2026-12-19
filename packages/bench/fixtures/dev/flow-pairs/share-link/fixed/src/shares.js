import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Router } from 'express';
import { sign } from './signature.js';

const WEEK = 7 * 24 * 60 * 60 * 1000;
export const ROOT = '/srv/dropoff';
export const shares = Router();

/** Makes a link for each file in a folder. */
shares.post('/', async (request, response) => {
  const folder = String(request.body.folder);
  if (!/^[a-z0-9-]{1,50}$/.test(folder)) return response.status(400).end();
  const until = Date.now() + WEEK;
  const files = await readdir(join(ROOT, folder));
  response.json(
    files.map((file) => {
      const signature = sign(folder, file, until);
      return `/d/${folder}?file=${encodeURIComponent(file)}&until=${until}&signature=${signature}`;
    }),
  );
});
