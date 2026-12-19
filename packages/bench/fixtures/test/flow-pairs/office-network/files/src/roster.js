import { db } from './db.js';

/** Anyone may see who works today. Only first names are shown. */
export async function roster(pathname, request, response) {
  if (pathname !== '/') return response.writeHead(404).end();
  const today = await db.all(
    "SELECT split_part(p.name, ' ', 1) AS name, s.hours FROM shifts s JOIN people p ON p.id = s.person WHERE s.day = current_date",
  );
  response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(today));
}
