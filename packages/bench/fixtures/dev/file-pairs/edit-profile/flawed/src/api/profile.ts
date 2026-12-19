import { db } from '../db';
import { requireUser } from '../auth';

/** PATCH /api/profile. Users change their own name, photo and time zone. */
export async function updateProfile(request: Request): Promise<Response> {
  const user = await requireUser(request);
  const changes = await request.json();

  // Columns: id, email, name, photoUrl, timeZone, role, credit
  const updated = await db.user.update({
    where: { id: user.id },
    data: changes,
  });
  return Response.json({ name: updated.name, photoUrl: updated.photoUrl });
}
