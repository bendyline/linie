import { config } from '../../config/index.js';
import { hmacHex, sameText } from '../../util/crypto.js';
import { type PaymentProvider, toEvent } from '../events.js';

const HEADER = 'paylane-signature';

/** `t=1767225600,v1=<hex>` as the time of signing and the signature. */
function partsOf(header: string): { stamp: string; signature: string } {
  let stamp = '';
  let signature = '';
  for (const part of header.split(',')) {
    const at = part.indexOf('=');
    if (at === -1) continue;
    const name = part.slice(0, at).trim();
    if (name === 't') stamp = part.slice(at + 1).trim();
    if (name === 'v1') signature = part.slice(at + 1).trim();
  }
  return { stamp, signature };
}

/**
 * Card payments. Paylane signs the time and the body of each event with the secret that we share
 * with it. An event that is older than a few minutes is refused, so a copy of one is of no use later.
 */
export const paylane: PaymentProvider = {
  name: 'paylane',

  verify(rawBody, headers) {
    const header = headers[HEADER];
    if (typeof header !== 'string' || header.length > 300) return false;
    const { stamp, signature } = partsOf(header);
    if (!/^\d{10}$/.test(stamp) || !/^[0-9a-f]{64}$/.test(signature)) return false;

    const { webhookSecret, toleranceSeconds } = config.payments.paylane;
    const age = Math.abs(Date.now() / 1000 - Number(stamp));
    if (age > toleranceSeconds) return false;

    const signed = Buffer.concat([Buffer.from(`${stamp}.`, 'utf8'), rawBody]);
    return sameText(hmacHex(webhookSecret, signed), signature);
  },

  parse(body) {
    return toEvent('paylane', body);
  },
};
