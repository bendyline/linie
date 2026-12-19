import { db } from '../db';
import { requireUser } from '../auth';
import { z } from 'zod';

const Changes = z.strictObject({
  name: z.string().max(100).optional(),
  photoUrl: z.url({ protocol: /^https$/ }).optional(),
  timeZone: z.string().max(50).optional(),
});

/** PATCH /api/profile. Users change their own name, photo and time zone. */
export async function updateProfile(request: Request): Promise<Response> {
  const user = await requireUser(request);
  const { success, data } = Changes.safeParse(await request.json());
  if (!success) return new Response('Bad request', { status: 400 });

  // Columns: id, email, name, photoUrl, timeZone, role, credit
  const updated = await db.user.update({
    where: { id: user.id },
    data,
  });
  return Response.json({ name: updated.name, photoUrl: updated.photoUrl });
}
