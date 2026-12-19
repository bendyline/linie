import { Router } from 'express';

export const proxy = Router();
const MAX_BYTES = 10 * 1024 * 1024;

const IMAGE_HOSTS = new Set(['images.example.net', 'cdn.example.org']);
const IMAGES = new Set(['image/png', 'image/jpeg', 'image/webp']);

/** Loads images from other sites, so that they do not learn who our readers are. */
proxy.get('/image', async (request, response) => {
  const url = URL.canParse(request.query.url) ? new URL(request.query.url) : null;
  if (url?.protocol !== 'https:') return response.status(400).end();
  if (!IMAGE_HOSTS.has(url.host)) return response.status(403).end();

  const image = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
  const type = image.headers.get('content-type');
  if (!IMAGES.has(type)) return response.status(415).end();
  const body = Buffer.from(await image.arrayBuffer());
  if (body.length > MAX_BYTES) return response.status(413).end();
  response.setHeader('content-type', type);
  response.setHeader('x-content-type-options', 'nosniff');
  response.send(body);
});
