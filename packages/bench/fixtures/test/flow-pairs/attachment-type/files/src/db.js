import pg from 'pg';

const pool = new pg.Pool({ max: 10 });

export const db = {
  all: async (sql, values = []) => (await pool.query(sql, values)).rows,
  one: async (sql, values = []) => (await pool.query(sql, values)).rows[0] ?? null,
};
