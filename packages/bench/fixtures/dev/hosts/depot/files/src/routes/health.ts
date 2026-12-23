import { Router } from 'express';
import { route } from '../http/respond.js';
import { ping } from '../repositories/db.js';

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  res.json({ ok: true });
});

/** For the load balancer: whether this server can do its work right now. */
healthRouter.get(
  '/ready',
  route(async (_req, res) => {
    const database = await ping();
    res.status(database ? 200 : 503).json({ ok: database });
  }),
);
