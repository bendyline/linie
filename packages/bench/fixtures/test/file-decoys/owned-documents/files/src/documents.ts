import { db } from './db';
import { requireUser } from './auth';

/** Throws a 404 for a document of someone else, so that nobody learns which ids exist. */
async function ownDocument(request: Request, id: string) {
  const user = await requireUser(request);
  const document = await db.document.findUnique({ where: { id } });
  if (!document || document.ownerId !== user.id) throw new Response('Not found', { status: 404 });
  return document;
}

export async function getDocument(request: Request, id: string): Promise<Response> {
  return Response.json(await ownDocument(request, id));
}

export async function deleteDocument(request: Request, id: string): Promise<Response> {
  const document = await ownDocument(request, id);
  await db.document.delete({ where: { id: document.id } });
  return new Response(null, { status: 204 });
}
