import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { HttpError } from './errors.js';

/** An address on the internet that a host name stood for when it was checked. */
export interface PublicAddress {
  address: string;
  family: 4 | 6;
}

const inside = new BlockList();
inside.addSubnet('0.0.0.0', 8, 'ipv4');
inside.addSubnet('10.0.0.0', 8, 'ipv4');
inside.addSubnet('100.64.0.0', 10, 'ipv4');
inside.addSubnet('127.0.0.0', 8, 'ipv4');
inside.addSubnet('169.254.0.0', 16, 'ipv4');
inside.addSubnet('172.16.0.0', 12, 'ipv4');
inside.addSubnet('192.0.0.0', 24, 'ipv4');
inside.addSubnet('192.0.2.0', 24, 'ipv4');
inside.addSubnet('192.168.0.0', 16, 'ipv4');
inside.addSubnet('198.18.0.0', 15, 'ipv4');
inside.addSubnet('198.51.100.0', 24, 'ipv4');
inside.addSubnet('203.0.113.0', 24, 'ipv4');
inside.addSubnet('224.0.0.0', 3, 'ipv4');
// Of IPv6 only the global range counts, less the parts of it that lead back to IPv4 or to nowhere.
inside.addSubnet('2001::', 32, 'ipv6');
inside.addSubnet('2001:db8::', 32, 'ipv6');
inside.addSubnet('2002::', 16, 'ipv6');

const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');

export function isPublic(address: string, family: number): boolean {
  if (family === 4) return !inside.check(address, 'ipv4');
  if (family === 6) return global6.check(address, 'ipv6') && !inside.check(address, 'ipv6');
  return false;
}

const refused = () => new HttpError(422, 'The address must be an https address on the internet');

/**
 * Checks that an address is https and that its host is on the internet, not on our network or on
 * this computer. Returns the address the host stood for, so that the request can go to that one.
 */
export async function assertPublic(raw: string): Promise<PublicAddress> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw refused();
  }
  if (url.protocol !== 'https:' || url.username || url.password) throw refused();
  if (url.port && url.port !== '443') throw refused();

  const host = url.hostname.replace(/^\[|\]$/g, '');
  const literal = isIP(host);
  const found = literal
    ? [{ address: host, family: literal }]
    : await lookup(host, { all: true, verbatim: true }).catch(() => []);
  // A name with one address inside is refused, whichever address would be used.
  if (found.length === 0 || !found.every((entry) => isPublic(entry.address, entry.family))) {
    throw refused();
  }
  const [first] = found;
  if (!first) throw refused();
  return { address: first.address, family: first.family === 6 ? 6 : 4 };
}
