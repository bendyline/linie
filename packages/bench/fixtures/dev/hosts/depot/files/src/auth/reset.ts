import { Router } from 'express';
import { config } from '../config/index.js';
import { HttpError } from '../http/errors.js';
import { noContent, route } from '../http/respond.js';
import { send } from '../mail/mailer.js';
import { resetMail } from '../mail/templates.js';
import type { TokenKind } from '../repositories/tokens.js';
import * as users from '../repositories/users.js';
import { log } from '../util/log.js';
import { resetConfirmSchema, resetRequestSchema } from '../validation/schemas.js';
import { validate } from '../validation/validate.js';
import { hashPassword } from './passwords.js';
import { closeAllOf } from './sessions.js';
import { issue, redeem } from './tokens.js';

export const resetRouter = Router();

/** The token is behind the #, which browsers do not send to servers. */
function linkFor(token: string): string {
  return `${config.publicUrl}/set-password#${token}`;
}

async function startReset(email: string): Promise<void> {
  const user = await users.findByEmail(email);
  if (!user || user.deactivatedAt) return;
  const token = await issue('reset', user.id);
  await send(resetMail({ to: user.email, name: user.name, link: linkFor(token) }));
}

resetRouter.post(
  '/reset',
  route(async (req, res) => {
    const { email } = validate(resetRequestSchema, req.body);
    // The answer goes out first, and is the same whether or not anyone has this address.
    res.status(202).json({ ok: true });
    startReset(email).catch((error) => log.error('reset mail failed', { error }));
  }),
);

async function setPassword(kind: TokenKind, body: unknown): Promise<void> {
  const { token, password } = validate(resetConfirmSchema, body);
  const userId = await redeem(kind, token);
  if (!userId) throw new HttpError(400, 'This link no longer works. Ask for a new one.');
  await users.setPasswordHash(userId, await hashPassword(password));
  await closeAllOf(userId);
}

resetRouter.post(
  '/reset/confirm',
  route(async (req, res) => {
    await setPassword('reset', req.body);
    noContent(res);
  }),
);

resetRouter.post(
  '/invite/accept',
  route(async (req, res) => {
    await setPassword('invite', req.body);
    noContent(res);
  }),
);
