import { Router } from 'express';
import { cached } from '../cache/response-cache.js';
import { config } from '../config/index.js';
import { route } from '../http/respond.js';
import { CONTENT_TYPES } from '../services/attachments.js';
import { STATUSES, WEBHOOK_EVENTS } from '../validation/schemas.js';

/** What the web app and the phone app need to know before anyone has signed in. */
export const publicRouter = Router();

publicRouter.get(
  '/meta',
  cached(60),
  route(async (_req, res) => {
    res.json({
      statuses: STATUSES,
      webhookEvents: WEBHOOK_EVENTS,
      currencies: ['EUR', 'USD', 'GBP'],
      uploads: { contentTypes: CONTENT_TYPES, maxBytes: config.storage.maxUploadBytes },
      shareLinks: { defaultDays: config.shares.defaultDays, maxDays: config.shares.maxDays },
    });
  }),
);

publicRouter.get(
  '/time',
  route(async (_req, res) => {
    res.json({ now: new Date().toISOString() });
  }),
);
