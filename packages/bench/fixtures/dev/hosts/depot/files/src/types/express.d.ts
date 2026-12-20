import type { SessionUser, Tenant } from '../auth/sessions.js';

declare global {
  namespace Express {
    interface Request {
      /** Set for every request, for the logs. */
      requestId?: string;
      /** Who is signed in. Set by `authenticate`. */
      user?: SessionUser;
      /** The account of whoever is signed in. Set by `authenticate`. */
      tenant?: Tenant;
      /** The body as it arrived, for providers that sign it. */
      rawBody?: Buffer;
    }
  }
}

export {};
