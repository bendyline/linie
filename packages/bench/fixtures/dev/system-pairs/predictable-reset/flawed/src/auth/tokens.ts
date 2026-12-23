import * as tokens from '../repositories/tokens.js';
import type { TokenKind } from '../repositories/tokens.js';
import { hashToken } from '../util/crypto.js';
import { randomId } from '../util/ids.js';
import { minutesFromNow } from '../util/time.js';

/** How long a link in a mail works. An invitation may sit in an inbox for a while. */
const MINUTES: Record<TokenKind, number> = {
  reset: 30,
  invite: 7 * 24 * 60,
};

/**
 * Makes the token for a link that lets one user set a password, once. Only its hash is kept, and an
 * earlier token of the same kind stops working.
 */
export async function issue(kind: TokenKind, userId: string): Promise<string> {
  const token = randomId(32);
  await tokens.deleteFor(userId, kind);
  await tokens.insert({
    userId,
    kind,
    hash: hashToken(token),
    expiresAt: minutesFromNow(MINUTES[kind]),
  });
  return token;
}

/** The user that a token was made for, or null if it is unknown, used or too old. */
export function redeem(kind: TokenKind, token: string): Promise<string | null> {
  return tokens.take(kind, hashToken(token));
}
