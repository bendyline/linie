import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { enqueue } from './lib/queue.js';

const SECRET = process.env.CHAT_SECRET;
if (!SECRET) throw new Error('Set CHAT_SECRET');
const MAX_BODY = 10_000;

/** Only the chat service knows the secret that signs a job. */
function isFromChat(body, signature) {
  const expected = createHmac('sha256', SECRET).update(body).digest();
  const given = Buffer.from(String(signature), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function receive(request, response) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > MAX_BODY) return response.writeHead(413).end();
  }
  if (!isFromChat(body, request.headers['x-signature'])) return response.writeHead(401).end();
  enqueue(JSON.parse(body));
  response.writeHead(202).end();
}

// Reachable from the internet, so that the chat service can call it.
createServer((request, response) => {
  receive(request, response).catch(() => response.writeHead(400).end());
}).listen(8443);
