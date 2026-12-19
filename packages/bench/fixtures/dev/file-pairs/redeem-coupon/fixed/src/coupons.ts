import { db } from './db';
import { addCredit } from './credit';
import { requireUser } from './auth';

/** POST /coupons/redeem. A coupon can be used a limited number of times. */
export async function redeem(request: Request): Promise<Response> {
  const user = await requireUser(request);
  const { code } = (await request.json()) as { code: unknown };
  if (typeof code !== 'string') return new Response('Bad request', { status: 400 });

  const coupon = await db.coupon.findUnique({ where: { code } });
  if (!coupon) return new Response('Not valid', { status: 410 });

  // One statement, so that two requests cannot both take the last use.
  const taken = await db.coupon.updateMany({
    where: { code, usesLeft: { gt: 0 } },
    data: { usesLeft: { decrement: 1 } },
  });
  if (taken.count === 0) return new Response('Not valid', { status: 410 });
  await addCredit(user.id, coupon.amount);
  return Response.json({ credited: coupon.amount });
}
