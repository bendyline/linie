import http from 'node:http';
import https from 'node:https';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { LinieError } from '@bendyline/linie';
import {
  PUBLIC,
  type Reach,
  SITE,
  THIS_COMPUTER,
  assertWithin,
  lookupWithin,
} from './addresses.ts';

/** What a site answered. A redirect is reported, never followed. */
export interface PageAnswer {
  status: number;
  headers: Record<string, string>;
  cookies: string[];
  location: string | null;
  body: Buffer;
}

export interface PageLimits {
  maxBytes: number;
  /** Take only the start of something larger, instead of failing. */
  startOnly?: boolean | undefined;
  /** Which addresses the request may go to. Defaults to those of a site the user named. */
  reach?: Reach | undefined;
  signal?: AbortSignal | undefined;
}

const TIMEOUT_MS = 30_000;
const DECODERS: Record<string, typeof gunzipSync> = {
  gzip: gunzipSync,
  'x-gzip': gunzipSync,
  deflate: inflateSync,
  br: brotliDecompressSync,
};

/**
 * Each reach has its own connections. Otherwise a request could reuse one that
 * was opened under other rules, and skip the check.
 */
const CONNECTIONS = new Map(
  [SITE, PUBLIC, THIS_COMPUTER].map((reach) => {
    const options = { keepAlive: true, timeout: 5000 };
    const agents = { http: new http.Agent(options), https: new https.Agent(options) };
    return [reach, { ...agents, lookup: lookupWithin(reach) }];
  }),
);
function connections(reach: Reach) {
  const found = CONNECTIONS.get(reach);
  if (!found) throw new Error('Unknown reach');
  return found;
}

/**
 * Ask a site for one page. Always a GET, without cookies or anything else that
 * says who is asking.
 */
export async function getPage(url: URL, limits: PageLimits): Promise<PageAnswer> {
  const { reach = SITE } = limits;
  assertWithin(reach, url);
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = limits.signal ? AbortSignal.any([limits.signal, timeout]) : timeout;
  const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const isSecure = url.protocol === 'https:';
    const { get } = isSecure ? https : http;
    const headers = {
      accept: '*/*',
      'accept-encoding': limits.startOnly ? 'identity' : 'gzip, br',
      'user-agent': 'Linie',
    };
    const { lookup, http: plain, https: secure } = connections(reach);
    const agent = isSecure ? secure : plain;
    const request = get(url, { headers, signal, lookup, agent }, resolve);
    request.on('error', reject);
  });

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    size += chunk.length;
    chunks.push(chunk);
    if (size <= limits.maxBytes) continue;
    if (!limits.startOnly) throw new LinieError(`larger than ${limits.maxBytes} bytes`);
    break;
  }
  const raw = Buffer.concat(chunks).subarray(0, limits.maxBytes);
  const { 'set-cookie': cookies = [], ...headers } = response.headers;
  return {
    status: response.statusCode ?? 0,
    headers: Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [name, String(value ?? '')]),
    ),
    cookies,
    location: headers.location ?? null,
    body: unpack(raw, headers['content-encoding'], limits.maxBytes),
  };
}

function unpack(raw: Buffer, encoding: string | undefined, maxBytes: number): Buffer {
  const decode = DECODERS[encoding?.trim().toLowerCase() ?? ''];
  if (!decode || raw.length === 0) return raw;
  try {
    return decode(raw, { maxOutputLength: maxBytes });
  } catch {
    throw new LinieError(`damaged, or larger than ${maxBytes} bytes`);
  }
}
