import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { users } from '../users.js';

/** Adds the signed-in user to the request, from its bearer token. */
export async function identity(request, response, next) {
  const header = request.headers.authorization ?? '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return response.status(401).end();

  let claims;
  try {
    claims = jwt.verify(token, config.publicKey, { algorithms: ['RS256'], issuer: config.issuer });
  } catch {
    return response.status(401).end();
  }
  request.user = await users.byId(claims.sub);
  if (!request.user) return response.status(401).end();
  next();
}
