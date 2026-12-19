import { sessions } from './sessions.js';

/** Every request after this has a user. */
export async function requireUser(request, response, next) {
  const session = await sessions.find(request.headers['x-session']);
  if (!session) return response.status(401).end();
  request.user = session.user;
  next();
}

/** Use after requireUser. */
export function requireAdmin(request, response, next) {
  if (request.user.role !== 'admin') return response.status(403).end();
  next();
}
