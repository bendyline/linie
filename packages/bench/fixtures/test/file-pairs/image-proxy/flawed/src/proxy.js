import { Router } from 'express';

export const proxy = Router();
const MAX_BYTES = 10 * 1024 * 1024;

function isInternal(hostname) {
  return hostname === 'localhost' || hostname.startsWith('127.') || hostname.startsWith('10.');
}

/** Loads images from other sites, so that they do not learn who our readers are. */
proxy.get('/image', async (request, response) => {
  const url = URL.canParse(request.query.url) ? new URL(request.query.url) : null;
  if (!url || !/^https?:$/.test(url.protocol)) return response.status(400).end();
  if (isInternal(url.hostname)) return response.status(403).end();

  const image = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  const body = Buffer.from(await image.arrayBuffer());
  if (body.length > MAX_BYTES) return response.status(413).end();
  response.setHeader('content-type', image.headers.get('content-type') ?? 'image/png');
  response.setHeader('x-content-type-options', 'nosniff');
  response.send(body);
});
