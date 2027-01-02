import { createHash } from 'node:crypto';
import pg from 'pg';

const pool = new pg.Pool({ max: 10 });
const digest = (token) => createHash('sha256').update(token).digest('hex');

/** Every request after this has a member. */
export async function requireMember(request, response, next) {
  const token = /(?:^|; )session=(\w{40})(?:;|$)/.exec(request.headers.cookie ?? '')?.[1];
  const { rows } = token
    ? await pool.query('SELECT member_id FROM sessions WHERE token = $1 AND expires > now()', [digest(token)])
    : { rows: [] };
  if (rows.length === 0) return response.redirect('/sign-in');
  request.member = rows[0].member_id;
  next();
}
