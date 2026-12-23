import type { ErrorRequestHandler, RequestHandler } from 'express';
import { log } from '../util/log.js';

/** An error whose message may be shown to whoever made the request. */
export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

export const badRequest = (message: string) => new HttpError(400, message);
export const forbidden = () => new HttpError(403, 'You may not do that');
/** Also for what exists and belongs to someone else, so that nobody learns that it exists. */
export const notFound = (what: string) => new HttpError(404, `There is no such ${what}`);
export const conflict = (message: string) => new HttpError(409, message);

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new HttpError(404, 'Not found'));
};

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  // What a body parser refuses, such as a body that is too large or is not JSON.
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    res.status(status).json({ error: 'The request could not be read' });
    return;
  }
  log.error('request failed', { request: req.requestId, method: req.method, path: req.path, error });
  res.status(500).json({ error: 'Something went wrong', request: req.requestId });
};
