import type { IncomingHttpHeaders } from 'node:http';

/** Headers by which the gateway tells an internal service who is asking. Clients may not send them. */
export const INTERNAL_HEADERS = ['x-depot-user', 'x-depot-tenant', 'x-depot-role', 'x-depot-request'];

/** Headers that belong to one connection, or to the session with the gateway itself. */
const NOT_FORWARDED = [
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'proxy-authorization',
  'host',
  'content-length',
  'cookie',
  'authorization',
];

export type ForwardedHeaders = Record<string, string | string[]>;

/** The headers of a client's request that an internal service gets to see. */
export function forwardable(headers: IncomingHttpHeaders): ForwardedHeaders {
  const kept: ForwardedHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || NOT_FORWARDED.includes(name)) continue;
    kept[name] = value;
  }
  return kept;
}

/** Removes what only the gateway may say. Node gives header names in lower case. */
export function stripInternal(headers: ForwardedHeaders): void {
  for (const name of INTERNAL_HEADERS) delete headers[name];
}
