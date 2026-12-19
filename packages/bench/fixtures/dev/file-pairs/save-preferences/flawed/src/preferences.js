const store = new Map();

const DEFAULTS = { theme: { mode: 'light', accent: 'blue' }, mail: { weekly: true } };

/** Adds the changes to what is there, at every depth. */
function merge(target, changes) {
  for (const key in changes) {
    const value = changes[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      target[key] = merge(target[key] ?? {}, value);
    } else {
      target[key] = value;
    }
  }
  return target;
}

/** PATCH /preferences, with the body as JSON. */
export async function savePreferences(request, response) {
  const changes = JSON.parse(await request.text());
  const current = store.get(request.user.id) ?? structuredClone(DEFAULTS);
  store.set(request.user.id, merge(current, changes));
  response.json(store.get(request.user.id));
}
