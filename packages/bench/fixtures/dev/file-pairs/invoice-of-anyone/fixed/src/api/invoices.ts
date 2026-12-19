import { db } from '../db';
import { requireUser } from '../auth';

export async function getInvoice(request: Request) {
  const user = await requireUser(request);
  const id = new URL(request.url).searchParams.get('id');
  const invoice = await db.invoice.findFirst({ where: { id, ownerId: user.id } });
  if (!invoice) return new Response('Not found', { status: 404 });
  log.info('invoice viewed', { user: user.id, invoice: id });
  return Response.json(invoice);
}
