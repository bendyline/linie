import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(process.env.DATABASE ?? 'data/chorus.db');
db.exec('PRAGMA foreign_keys = ON');

export const all = async (sql, values) => db.prepare(sql).all(...values);
export const one = async (sql, values) => db.prepare(sql).get(...values) ?? null;
export const change = async (sql, values) => step(sql, values);

/** Runs several changes as one. Nothing waits in between, so no other request can get into it. */
export async function together(work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work(step);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function step(sql, values) {
  if (sql.includes(' RETURNING ')) return { row: db.prepare(sql).get(...values) ?? null };
  const { changes, lastInsertRowid } = db.prepare(sql).run(...values);
  return { changed: Number(changes), id: Number(lastInsertRowid) };
}
