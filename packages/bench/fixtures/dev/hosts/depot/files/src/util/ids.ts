const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** A short id for things that people read out or look up in the logs. */
export function randomId(length: number): string {
  let out = '';
  for (let at = 0; at < length; at++) {
    out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }
  return out;
}

/** Marks one request in the logs of the gateway, the API and billing. */
export function requestId(): string {
  return `req-${randomId(12)}`;
}

/** What a dispatcher reads to a customer on the phone, such as WO-7F3K2Q. */
export function orderReference(): string {
  return `WO-${randomId(6).toUpperCase()}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isUuid(text: unknown): text is string {
  return typeof text === 'string' && UUID.test(text);
}
