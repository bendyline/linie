import { Router } from 'express';
import { clearSessionCookie, setSessionCookie, tokenOf } from '../auth/authenticate.js';
import { verifyPassword } from '../auth/passwords.js';
import * as sessions from '../auth/sessions.js';
import { config } from '../config/index.js';
import { allow, clientOf } from '../gateway/rate-limit.js';
import { HttpError } from '../http/errors.js';
import { noContent, route } from '../http/respond.js';
import * as users from '../repositories/users.js';
import { signInSchema } from '../validation/schemas.js';
import { validate } from '../validation/validate.js';

export const sessionRouter = Router();

/** One answer for a wrong address, a wrong password and an account that is closed. */
const refused = () => new HttpError(401, 'The address or the password is not right');

sessionRouter.post(
  '/sign-in',
  route(async (req, res) => {
    const { email, password } = validate(signInSchema, req.body);
    // Tries are counted for each address from each client here, and for each client where the app
    // mounts /auth. A stranger who guesses wrong only slows down their own tries.
    if (!allow('sign-in', `${clientOf(req)} ${email}`, config.gateway.signInLimit)) {
      throw new HttpError(429, 'Too many tries. Wait a while.');
    }

    const found = await users.findForSignIn(email);
    // The password is checked even when nobody has the address, so both take as long.
    const matches = await verifyPassword(password, found?.passwordHash ?? null);
    if (!found || !matches || found.deactivatedAt || found.accountSuspended) throw refused();

    const { token, expiresAt } = await sessions.open(found.id);
    setSessionCookie(res, token, expiresAt);
    res.set('cache-control', 'no-store');
    res.json({ expiresAt, user: { id: found.id, name: found.name, role: found.role } });
  }),
);

sessionRouter.post(
  '/sign-out',
  route(async (req, res) => {
    const token = tokenOf(req);
    if (token) await sessions.close(token);
    clearSessionCookie(res);
    noContent(res);
  }),
);
