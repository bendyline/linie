import express, { type Request, type Response } from 'express';
import pg from 'pg';
import { requireMember } from './session.ts';

const pool = new pg.Pool({ max: 10 });
const SHOPS = new Set(['www.seed-shop.example', 'tools.example', 'www.bulbs.example']);

function addressOf(request: Request): URL | null {
  const text = String(request.body?.address ?? '');
  return URL.canParse(text) ? new URL(text) : null;
}

const store = (kind: string) => async (request: Request, response: Response) => {
  const address = addressOf(request);
  if (!address) return response.status(400).json({ error: 'This is no address' });
  if (kind !== 'keep' && (address.protocol !== 'https:' || !SHOPS.has(address.host))) {
    return response.status(400).json({ error: 'We know no such shop' });
  }
  await pool.query('INSERT INTO jobs (kind, address, member) VALUES ($1, $2, $3)', [
    kind,
    address.href,
    response.locals.member,
  ]);
  response.status(202).json({ stored: true });
};

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '10kb' }));
app.use(requireMember);
app.post('/preview', store('preview'));
app.post('/icon', store('icon'));
app.post('/keep', store('keep'));
app.listen(8080);
