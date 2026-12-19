import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import express from 'express';
import { saveContacts } from './contacts.js';

const unzip = promisify(gunzip);
const MAX_BYTES = 20 * 1024 * 1024;
export const router = express.Router();

/** Accepts a compressed list of contacts, up to 5 MB. Needs no account, for the demo. */
router.post('/import', express.raw({ type: '*/*', limit: '5mb' }), async (request, response) => {
  let contacts;
  try {
    contacts = JSON.parse(await unzip(request.body, { maxOutputLength: MAX_BYTES }));
  } catch {
    return response.status(400).json({ error: 'That is not a list of contacts' });
  }
  if (!Array.isArray(contacts) || contacts.length > 10_000) return response.status(400).end();
  response.json({ saved: await saveContacts(contacts) });
});
