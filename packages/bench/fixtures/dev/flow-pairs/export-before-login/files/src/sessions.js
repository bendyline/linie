import { db } from './db.js';

export const sessions = {
  find: (id) => (id ? db.one('SELECT * FROM sessions WHERE id = $1', [id]) : null),
};
