import { db } from '@/lib/db';
import { sessionOf } from '@/lib/session';

/** POST /api/admin/refunds. Support staff give customers their money back. */
export async function POST(request: Request): Promise<Response> {
  const session = await sessionOf(request);
  if (!session) return new Response('Sign in first', { status: 401 });

  const user = await db.user.findUnique({ where: { id: session.userId } });
  if (user?.role !== 'support') return new Response('Not allowed', { status: 403 });

  const { order } = await request.json();
  if (typeof order !== 'string') return new Response('Bad request', { status: 400 });
  const refund = await db.refund.create({ data: { order, by: session.userId } });
  return Response.json({ id: refund.id }, { status: 201 });
}
