import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { isUuid, requestId } from '../util/ids.js';
import { notFound } from './errors.js';

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

/** A handler that may fail. Its error goes to the error handler, not to the process. */
export function route(handler: Handler): RequestHandler {
  return (req, res, next) => {
    handler(req, res, next).catch(next);
  };
}

export const markRequest: RequestHandler = (req, res, next) => {
  req.requestId = requestId();
  res.set('x-request-id', req.requestId);
  next();
};

/** Express keeps the parsed body. Providers that sign their events need it as it arrived. */
export function keepRawBody(req: Request, _res: Response, body: Buffer): void {
  req.rawBody = body;
}

export function created(res: Response, body: unknown): void {
  res.status(201).json(body);
}

export function noContent(res: Response): void {
  res.status(204).end();
}

/** One value of a query string. A name that is given twice counts as not given. */
export function queryText(query: Request['query'], name: string): string | undefined {
  const value = query[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** A part of the path that has to be an id. Anything else answers as if nothing were there. */
export function idParam(req: Request, name: string, what: string): string {
  const value = req.params[name];
  if (!isUuid(value)) throw notFound(what);
  return value;
}

export interface Download {
  fileName: string;
  contentType: string;
  sizeBytes?: number;
}

/**
 * Sends a file as a download. The browser is told to save it under its name and not to guess what
 * kind of file it is, so nothing that was uploaded is ever shown as a page of ours.
 */
export async function sendDownload(res: Response, file: Download, content: Readable): Promise<void> {
  res.status(200).set({
    'content-type': file.contentType,
    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, no-store',
  });
  if (file.sizeBytes !== undefined) res.set('content-length', String(file.sizeBytes));
  await pipeline(content, res);
}
