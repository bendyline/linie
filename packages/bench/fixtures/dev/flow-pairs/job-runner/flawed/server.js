import { createServer } from 'node:http';
import { enqueue } from './lib/queue.js';

// Reachable from the internet, so that the chat service can call it.
createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  enqueue(JSON.parse(body));
  response.writeHead(202).end();
}).listen(8443);
