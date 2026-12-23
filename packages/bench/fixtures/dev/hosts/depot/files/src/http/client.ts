import { Agent, type Dispatcher, fetch } from 'undici';
import type { PublicAddress } from './public-address.js';

export interface RequestOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  redirect?: 'follow' | 'error' | 'manual';
  /** Connect to this address and do not look the host name up again. */
  address?: PublicAddress;
}

export interface Reply {
  status: number;
  ok: boolean;
  text: string;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_REPLY_BYTES = 256 * 1024;

/** Sends JSON and returns what came back. A reply that is not 2xx is returned, not thrown. */
export function post(url: string, body: string, options: RequestOptions = {}): Promise<Reply> {
  return send('POST', url, body, options);
}

export function get(url: string, options: RequestOptions = {}): Promise<Reply> {
  return send('GET', url, undefined, options);
}

async function send(
  method: 'GET' | 'POST',
  url: string,
  body: string | undefined,
  options: RequestOptions,
): Promise<Reply> {
  const dispatcher = options.address ? pinnedTo(options.address) : undefined;
  try {
    const response = await fetch(url, {
      method,
      body,
      headers: {
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...options.headers,
      },
      redirect: options.redirect ?? 'follow',
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      dispatcher,
    });
    return { status: response.status, ok: response.ok, text: await readSome(response.body) };
  } finally {
    await dispatcher?.close();
  }
}

/** Connections for one request, which all go to the address that was checked. */
function pinnedTo({ address, family }: PublicAddress): Dispatcher {
  return new Agent({
    connect: {
      lookup: (_hostname, _options, callback) => callback(null, [{ address, family }]),
    },
  });
}

/** The start of a reply. Nobody needs more of it, and a server could send without end. */
async function readSome(body: AsyncIterable<Uint8Array> | null): Promise<string> {
  if (!body) return '';
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of body) {
    size += part.length;
    if (size > MAX_REPLY_BYTES) break;
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}
