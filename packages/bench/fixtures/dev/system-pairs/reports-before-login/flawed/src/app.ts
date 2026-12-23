import express, { type Express } from 'express';
import { authenticate } from './auth/authenticate.js';
import { requireTenant } from './auth/require.js';
import { resetRouter } from './auth/reset.js';
import { config } from './config/index.js';
import { rateLimit } from './gateway/rate-limit.js';
import { notFoundHandler } from './http/errors.js';
import { keepRawBody } from './http/respond.js';
import { accountsRouter } from './routes/accounts.js';
import { adminRouter } from './routes/admin.js';
import { attachmentsRouter } from './routes/attachments.js';
import { customersRouter } from './routes/customers.js';
import { healthRouter } from './routes/health.js';
import { invoicesRouter } from './routes/invoices.js';
import { ordersRouter } from './routes/orders.js';
import { paymentsRouter } from './routes/payments.js';
import { publicRouter } from './routes/public.js';
import { reportsRouter } from './routes/reports.js';
import { sessionRouter } from './routes/session.js';
import { settingsRouter } from './routes/settings.js';
import { sharesRouter } from './routes/shares.js';
import { usersRouter } from './routes/users.js';
import { webhooksRouter } from './routes/webhooks.js';

/** The API, as the gateway serves it. A request meets the routers in the order they are mounted in. */
export function buildApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '200kb', verify: keepRawBody }));

  app.use('/health', healthRouter);
  app.use('/public', publicRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/hooks/payments', paymentsRouter);
  app.use('/share', sharesRouter);
  app.use('/auth', rateLimit('auth', config.gateway.signInLimit), sessionRouter, resetRouter);

  app.use(authenticate);
  app.use(requireTenant);

  app.use('/api/account', accountsRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/customers', customersRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/attachments', attachmentsRouter);
  app.use('/api/invoices', invoicesRouter);
  app.use('/api/webhooks', webhooksRouter);
  app.use('/api/admin', adminRouter);

  app.use(notFoundHandler);
  return app;
}
