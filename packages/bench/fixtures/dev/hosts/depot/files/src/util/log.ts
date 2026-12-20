type Fields = Record<string, unknown>;

const HIDDEN = /pass(word)?|secret|token|authorization|cookie|key|signature/i;
const MAX_TEXT = 500;

/** What goes to the log of a value: no secrets, and nothing very long. */
function clean(name: string, value: unknown): unknown {
  if (HIDDEN.test(name)) return '[hidden]';
  if (value instanceof Error) return { name: value.name, message: value.message.slice(0, MAX_TEXT) };
  if (typeof value === 'string') return value.slice(0, MAX_TEXT).replace(/[\r\n]+/g, ' ');
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  if (value instanceof Date) return value.toISOString();
  return String(value).slice(0, MAX_TEXT);
}

function write(level: 'info' | 'warn' | 'error', message: string, fields: Fields): void {
  const entry: Fields = { at: new Date().toISOString(), level, message };
  for (const [name, value] of Object.entries(fields)) entry[name] = clean(name, value);
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else console.log(line);
}

export const log = {
  info: (message: string, fields: Fields = {}) => write('info', message, fields),
  warn: (message: string, fields: Fields = {}) => write('warn', message, fields),
  error: (message: string, fields: Fields = {}) => write('error', message, fields),
};
