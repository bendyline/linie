import express from 'express';
import { requireMember } from './session.js';

const ARCHIVE = 'http://archive.internal:8090';
const NAME = /^[a-z0-9-]{1,60}\.(?:jpg|pdf)$/;

const app = express();
app.disable('x-powered-by');
app.use(requireMember);
app.get('/forms', passOn);
app.use((request, response, next) => {
  if (!NAME.test(request.query.name ?? '')) return response.status(404).send('There is no such file');
  next();
});
app.get('/photos', passOn);
app.get('/plans', passOn);

async function passOn(request, response) {
  const wanted = new URLSearchParams({ name: request.query.name });
  const reply = await fetch(`${ARCHIVE}${request.path}?${wanted}`);
  if (!reply.ok) return response.status(404).send('There is no such file');
  response.type(reply.headers.get('content-type') ?? 'application/octet-stream');
  response.send(Buffer.from(await reply.arrayBuffer()));
}

app.listen(8080);
