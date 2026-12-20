import express, { type Express } from 'express';
import { config } from '../config/index.js';
import { errorHandler, notFoundHandler } from '../http/errors.js';
import { log } from '../util/log.js';
import { billingInvoicesRouter } from './invoices.js';
import { refundsRouter } from './refunds.js';
import { requireGateway } from './require.js';

/**
 * The billing service. It is not on the internet: people reach it through the gateway, which has
 * checked who they are and says so in the headers of each request.
 */
export function buildBilling(): Express {
  const billing = express();
  billing.disable('x-powered-by');
  billing.use(requireGateway);
  billing.use(express.json({ limit: '100kb' }));
  billing.use('/refunds', refundsRouter);
  billing.use('/invoices', billingInvoicesRouter);
  billing.use(notFoundHandler);
  billing.use(errorHandler);
  return billing;
}

export function startBilling(): void {
  const { bind, port } = config.billing;
  buildBilling().listen(port, bind, () => log.info('billing listening', { bind, port }));
}
