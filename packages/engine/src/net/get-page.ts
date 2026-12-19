import { lookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, type LookupFunction, isIPv6 } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { LinieError } from '@bendyline/linie';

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
 * Ask a site for one page. Always a GET, without cookies or anything else that
 * says who is asking.
 */
export async function getPage(url: URL, limits: PageLimits): Promise<PageAnswer> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = limits.signal ? AbortSignal.any([limits.signal, timeout]) : timeout;
  const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const { get } = url.protocol === 'https:' ? https : http;
    const headers = {
      accept: '*/*',
      'accept-encoding': limits.startOnly ? 'identity' : 'gzip, br',
      'user-agent': 'Linie',
    };
    const request = get(url, { headers, signal, lookup: guardedLookup }, resolve);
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

/** Also matches IPv4 addresses that are written as IPv6. */
const PRIVATE = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  PRIVATE.addSubnet(address, prefix, 'ipv4');
}
for (const [address, prefix] of [
  ['::', 127],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  PRIVATE.addSubnet(address, prefix, 'ipv6');
}
/** Names that say themselves that they are not on the public internet. */
const LOCAL_NAME = /^[^.]+$|\.(?:localhost|local|lan|internal|intranet|corp|test|home\.arpa)$/i;

/** Whether a name that looks public leads to a private address. */
export function isUnexpected(host: string, address: string): boolean {
  return !LOCAL_NAME.test(host) && PRIVATE.check(address, isIPv6(address) ? 'ipv6' : 'ipv4');
}

/**
 * A public site could point its name at a device in the user's own network, to
 * have Linie send requests there. This looks at the address that is really
 * used, so the name cannot change between the check and the request.
 */
const guardedLookup: LookupFunction = (host, options, callback) => {
  lookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0);
    if (addresses.some(({ address }) => isUnexpected(host, address))) {
      const refusal = new LinieError(
        `${host} leads to a private network. To check a site there, give its address instead of this name.`,
      );
      return callback(refusal, '', 0);
    }
    if (options.all) return callback(null, addresses);
    const [first] = addresses;
    return callback(null, first?.address ?? '', first?.family ?? 4);
  });
};
