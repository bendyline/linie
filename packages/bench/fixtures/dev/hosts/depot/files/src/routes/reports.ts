import { Router } from 'express';
import { scopeOf } from '../auth/scope.js';
import { cachedPerTenant } from '../cache/response-cache.js';
import { route } from '../http/respond.js';
import * as reports from '../services/reports.js';

/** The numbers of a company. Everyone who works there may look at them. */
export const reportsRouter = Router();

// The summary is on the start page of everyone, and counting takes a while for a large company.
reportsRouter.get(
  '/summary',
  cachedPerTenant(300),
  route(async (req, res) => {
    res.json(await reports.summary(scopeOf(req), reports.rangeOf(req.query)));
  }),
);

reportsRouter.get(
  '/revenue',
  route(async (req, res) => {
    res.json({ months: await reports.revenue(scopeOf(req), reports.rangeOf(req.query)) });
  }),
);

reportsRouter.get(
  '/workload',
  route(async (req, res) => {
    res.json({ technicians: await reports.workload(scopeOf(req), reports.rangeOf(req.query)) });
  }),
);
