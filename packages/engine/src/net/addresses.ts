import { lookup } from 'node:dns';
import { BlockList, type LookupFunction, isIP, isIPv6 } from 'node:net';
import { LinieError } from '@bendyline/linie';

// Where a name or address leads. The answers come from DNS or the hosts file, so
// a name alone proves nothing: `foo.test` can lead to anyone's server.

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

function isPrivate(address: string): boolean {
  return PRIVATE.check(address, isIPv6(address) ? 'ipv6' : 'ipv4');
}

/** Addresses of this computer itself. */
const LOOPBACK = new BlockList();
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4');
LOOPBACK.addAddress('::1', 'ipv6');

function isLoopback(address: string): boolean {
  return LOOPBACK.check(address, isIPv6(address) ? 'ipv6' : 'ipv4');
}

/** Whether a name that looks public leads to a private address. */
export function isUnexpected(host: string, address: string): boolean {
  return !LOCAL_NAME.test(host) && isPrivate(address);
}

/** The address, when a URL writes it out instead of a name, or null. */
function writtenAddress(host: string): string | null {
  const address = host.replace(/^\[|\]$/g, '');
  return isIP(address) ? address : null;
}

/** These names are reserved for this computer, so nothing else gets a say in where they lead. */
const LOCALHOST = /(?:^|\.)localhost$/i;
const LOCALHOST_ADDRESSES = [
  { address: '::1', family: 6 },
  { address: '127.0.0.1', family: 4 },
];

type Addresses = { address: string; family: number }[];

function resolve(
  host: string,
  options: object,
  callback: (error: Error | null, addresses: Addresses) => void,
): void {
  if (LOCALHOST.test(host)) callback(null, LOCALHOST_ADDRESSES);
  else lookup(host, { ...options, all: true }, (error, found) => callback(error, found ?? []));
}

/** Whether a site is on this computer: not by its name, but by every address it leads to. */
export async function leadsToThisComputer(url: URL): Promise<boolean> {
  const written = writtenAddress(url.hostname);
  if (written) return isLoopback(written);
  // A public name that leads here is refused anyway, so it needs no request.
  if (!LOCAL_NAME.test(url.hostname)) return false;
  return new Promise((done) => {
    resolve(url.hostname, {}, (error, addresses) => {
      const isHere = addresses.length > 0 && addresses.every(({ address }) => isLoopback(address));
      done(!error && isHere);
    });
  });
}

/** Which addresses a request may go to. */
export interface Reach {
  /** Why this address may not be used, or null. */
  refuse(host: string, address: string): string | null;
}

/** The site that the user chose, wherever it is, unless a public name hides where that is. */
export const SITE: Reach = {
  refuse: (host, address) =>
    !writtenAddress(host) && isUnexpected(host, address)
      ? `${host} leads to a private network. To check a site there, give its address instead of this name.`
      : null,
};
/** For addresses that a page chose. */
export const PUBLIC: Reach = {
  refuse: (_host, address) => (isPrivate(address) ? 'it leads to a private network' : null),
};
export const THIS_COMPUTER: Reach = {
  refuse: (_host, address) => (isLoopback(address) ? null : 'it leads to another computer'),
};

/** An address that is written out is never looked up, so it needs a check of its own. */
export function assertWithin(reach: Reach, url: URL): void {
  const written = writtenAddress(url.hostname);
  const refusal = written && reach.refuse(url.hostname, written);
  if (refusal) throw new LinieError(refusal);
}

/**
 * Looks up names for a request and checks the address that is really used, so
 * the name cannot change between the check and the request.
 */
export function lookupWithin(reach: Reach): LookupFunction {
  return (host, options, callback) => {
    resolve(host, options, (error, addresses) => {
      if (error) return callback(error as NodeJS.ErrnoException, '', 0);
      for (const { address } of addresses) {
        const refusal = reach.refuse(host, address);
        if (refusal) return callback(new LinieError(refusal), '', 0);
      }
      if (options.all) return callback(null, addresses);
      const [first] = addresses;
      return callback(null, first?.address ?? '', first?.family ?? 4);
    });
  };
}
