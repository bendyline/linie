import { db } from './db.js';

/** Every request after this has a company, which all other code uses to limit what it shows. */
export async function chooseCompany(request, response, next) {
  const id = Number(request.headers['x-company']);
  if (!Number.isSafeInteger(id)) return response.status(400).json({ error: 'Choose a company' });
  const company = await db.one(
    `SELECT c.id, c.name, c.currency FROM companies c
     JOIN members m ON m.company_id = c.id
     WHERE c.id = $1 AND m.user_id = $2`,
    [id, request.user.id],
  );
  if (!company) return response.status(404).json({ error: 'There is no such company' });
  request.company = company;
  next();
}
