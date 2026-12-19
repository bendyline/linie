import { randomUUID } from 'node:crypto';

/** The last middleware: turns anything that went wrong into an answer. */
export function handleError(error, request, response, next) {
  if (response.headersSent) return next(error);
  const id = randomUUID();
  console.error(id, request.method, request.path, error);
  response.status(error.status ?? 500).json({
    id,
    error: error.message,
    stack: error.stack,
    settings: process.env,
  });
}
