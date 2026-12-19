import { createServer } from 'node:http';
import { enqueue } from './lib/queue.js';

const MAX_BODY = 10_000;

async function receive(request, response) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > MAX_BODY) return response.writeHead(413).end();
  }
  enqueue(JSON.parse(body));
  response.writeHead(202).end();
}

// Reachable from the internet, so that the chat service can call it.
createServer((request, response) => {
  receive(request, response).catch(() => response.writeHead(400).end());
}).listen(8443);
