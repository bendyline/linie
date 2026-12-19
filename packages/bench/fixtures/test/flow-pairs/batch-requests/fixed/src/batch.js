const MAX_PARTS = 20;
const METHODS = new Set(['GET', 'POST']);

/** Runs each part as a request of its own, and answers with all results in order. */
export async function batch(request, response) {
  const parts = request.body?.parts;
  if (!Array.isArray(parts) || parts.length > MAX_PARTS) return response.status(400).end();
  const results = await Promise.all(
    parts.map(async ({ method, path, body }) => {
      if (!METHODS.has(method) || !/^\/stock(\/[\w-]+)*$/.test(path)) return { status: 400 };
      const answer = await fetch(`http://127.0.0.1:8080${path}`, {
        method,
        headers: { 'content-type': 'application/json', 'x-api-key': request.headers['x-api-key'] },
        ...(method === 'POST' && { body: JSON.stringify(body) }),
      });
      return { status: answer.status, body: await answer.json() };
    }),
  );
  response.json(results);
}
