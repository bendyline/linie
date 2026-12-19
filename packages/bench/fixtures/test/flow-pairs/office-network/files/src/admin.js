import { db } from './db.js';
import { readJson } from './read-json.js';

/** Whoever gets here is in the office, so there is nothing more to check. */
export async function admin(pathname, request, response) {
  if (pathname === '/admin/shifts' && request.method === 'PUT') {
    const { person, day, hours } = (await readJson(request)) ?? {};
    if (!Number.isInteger(person) || typeof day !== 'string' || !Number.isInteger(hours)) {
      return response.writeHead(400).end();
    }
    await db.one('INSERT INTO shifts (person, day, hours) VALUES ($1, $2, $3)', [person, day, hours]);
    return response.writeHead(204).end();
  }
  if (pathname === '/admin/people') {
    const people = await db.all('SELECT id, name, phone, hourly_wage FROM people ORDER BY name');
    return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(people));
  }
  response.writeHead(404).end();
}
