import type { IncomingHttpHeaders } from 'node:http';
import { HttpError, badRequest } from '../http/errors.js';
import type { PaymentEvent } from './events.js';
import { webhookProvider } from './providers/index.js';

/**
 * Turns what was posted to the public hook into an event, after the provider has confirmed that it
 * sent it. The check is over the body as it arrived, before anything reads it as JSON.
 */
export function verifyEvent(
  name: string,
  rawBody: Buffer,
  headers: IncomingHttpHeaders,
): PaymentEvent {
  const provider = webhookProvider(name);
  if (!provider) throw new HttpError(404, 'Not found');
  if (!provider.verify(rawBody, headers)) throw new HttpError(401, 'The signature is not right');

  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw badRequest('The event is not JSON');
  }
  return provider.parse(body);
}
