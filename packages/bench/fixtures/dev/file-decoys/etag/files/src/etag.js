import { createHash } from 'node:crypto';

/**
 * Tells browsers whether the copy they have is still good. MD5 is enough: the
 * tag is made from our own pages, and is not used to decide who may see them.
 */
export function etagOf(page) {
  return `"${createHash('md5').update(page).digest('base64url')}"`;
}

export function sendPage(request, response, page) {
  const etag = etagOf(page);
  response.setHeader('ETag', etag);
  if (request.headers['if-none-match'] === etag) return response.writeHead(304).end();
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
}
