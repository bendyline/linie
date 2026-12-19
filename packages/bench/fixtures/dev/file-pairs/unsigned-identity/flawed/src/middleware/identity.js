import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { users } from '../users.js';

/** Adds the signed-in user to the request, from its bearer token. */
export async function identity(request, response, next) {
  const header = request.headers.authorization ?? '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return response.status(401).end();

  const claims = jwt.decode(token);
  if (!claims || claims.iss !== config.issuer || claims.exp * 1000 < Date.now()) {
    return response.status(401).end();
  }
  request.user = await users.byId(claims.sub);
  if (!request.user) return response.status(401).end();
  next();
}
