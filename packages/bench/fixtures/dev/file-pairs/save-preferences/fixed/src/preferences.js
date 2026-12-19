const store = new Map();

const DEFAULTS = { theme: { mode: 'light', accent: 'blue' }, mail: { weekly: true } };

/** Adds the changes to what is there, at every depth. */
function merge(target, changes) {
  for (const key of Object.keys(target)) {
    if (!Object.hasOwn(changes, key)) continue;
    const value = changes[key];
    const isGroup = typeof target[key] === 'object';
    if (isGroup && value && typeof value === 'object') {
      merge(target[key], value);
    } else if (typeof value === typeof target[key]) {
      target[key] = value;
    }
  }
  return target;
}

/** PATCH /preferences, with the body as JSON. */
export async function savePreferences(request, response) {
  const changes = JSON.parse(await request.text());
  if (!changes || typeof changes !== 'object') return response.status(400).end();
  const current = store.get(request.user.id) ?? structuredClone(DEFAULTS);
  store.set(request.user.id, merge(current, changes));
  response.json(store.get(request.user.id));
}
