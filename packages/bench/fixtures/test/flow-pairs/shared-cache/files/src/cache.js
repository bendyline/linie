const MAX_ENTRIES = 1000;
const entries = new Map();

/** Keeps answers to GET requests for a while. */
export function cached({ seconds }) {
  return (request, response, next) => {
    if (request.method !== 'GET') return next();
    const key = request.originalUrl;
    const entry = entries.get(key);
    if (entry && entry.until > Date.now()) return response.json(entry.body);

    const send = response.json.bind(response);
    response.json = (body) => {
      if (response.statusCode === 200) {
        if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value);
        entries.set(key, { body, until: Date.now() + seconds * 1000 });
      }
      return send(body);
    };
    next();
  };
}
