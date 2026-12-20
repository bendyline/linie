export interface Entry {
  type: string;
  body: string;
}

interface Kept extends Entry {
  until: number;
}

const MAX_ENTRIES = 2_000;
const MAX_BODY_CHARS = 200_000;

const entries = new Map<string, Kept>();

export function get(key: string): Entry | null {
  const kept = entries.get(key);
  if (!kept) return null;
  if (kept.until <= Date.now()) {
    entries.delete(key);
    return null;
  }
  return { type: kept.type, body: kept.body };
}

export function set(key: string, entry: Entry, seconds: number): void {
  if (entry.body.length > MAX_BODY_CHARS) return;
  // The oldest entry goes first. A Map keeps the order in which keys were added.
  if (entries.size >= MAX_ENTRIES && !entries.has(key)) {
    const oldest = entries.keys().next();
    if (!oldest.done) entries.delete(oldest.value);
  }
  entries.set(key, { ...entry, until: Date.now() + seconds * 1000 });
}

export function forget(prefix: string): void {
  for (const key of entries.keys()) {
    if (key.startsWith(prefix)) entries.delete(key);
  }
}

export function size(): number {
  return entries.size;
}
