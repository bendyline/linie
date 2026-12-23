import { Router } from 'express';
import { requirePermission, tenantOf } from '../auth/require.js';
import { notFound } from '../http/errors.js';
import { route, sendDownload } from '../http/respond.js';
import * as accounts from '../repositories/accounts.js';
import * as exportFiles from '../services/exports.js';

export const accountsRouter = Router();

accountsRouter.get(
  '/',
  route(async (req, res) => {
    const account = await accounts.find(tenantOf(req).id);
    if (!account) throw notFound('account');
    res.json({
      id: account.id,
      slug: account.slug,
      name: account.name,
      timezone: account.timezone,
      createdAt: account.createdAt,
    });
  }),
);

/** The nightly export files that are still kept. */
accountsRouter.get(
  '/exports',
  requirePermission('exports:read'),
  route(async (req, res) => {
    res.json({ items: await exportFiles.listFiles(tenantOf(req).id) });
  }),
);

accountsRouter.get(
  '/exports/:name',
  requirePermission('exports:read'),
  route(async (req, res) => {
    const { file, content } = await exportFiles.openFile(tenantOf(req).id, req.params.name ?? '');
    await sendDownload(
      res,
      { fileName: file.name, contentType: 'text/csv; charset=utf-8', sizeBytes: file.sizeBytes },
      content,
    );
  }),
);
