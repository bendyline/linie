import { Router } from 'express';
import { route } from '../http/respond.js';
import { handle } from '../payments/handler.js';
import { verifyEvent } from '../payments/verify.js';

/**
 * Where payment providers tell us that an invoice was paid. They have no session: each event is
 * checked for what it is by the provider it names.
 */
export const paymentsRouter = Router();

paymentsRouter.post(
  '/:provider',
  route(async (req, res) => {
    const event = verifyEvent(req.params.provider ?? '', req.rawBody ?? Buffer.alloc(0), req.headers);
    await handle(event);
    // Providers send an event again until they get a 2xx, so one that changes nothing is fine too.
    res.json({ received: true });
  }),
);
