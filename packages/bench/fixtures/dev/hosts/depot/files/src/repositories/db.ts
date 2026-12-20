import pg from 'pg';
import { config } from '../config/index.js';

const pool = new pg.Pool({
  connectionString: config.database.url,
  max: config.database.poolSize,
  idleTimeoutMillis: 30_000,
  statement_timeout: 15_000,
});

export interface Result<Row> {
  rows: Row[];
  rowCount: number;
}

interface Runner {
  query(sql: string, params: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
}

async function run<Row>(runner: Runner, sql: string, params: readonly unknown[]): Promise<Result<Row>> {
  const { rows, rowCount } = await runner.query(sql, [...params]);
  return { rows: rows as Row[], rowCount: rowCount ?? 0 };
}

/**
 * Runs one statement. Values go in `params` and are named $1, $2 and so on in the text. Nothing that
 * comes from a request is ever made part of the text itself.
 */
export function query<Row = unknown>(sql: string, params: readonly unknown[]): Promise<Result<Row>> {
  return run<Row>(pool, sql, params);
}

export async function maybeOne<Row>(sql: string, params: readonly unknown[]): Promise<Row | null> {
  const { rows } = await query<Row>(sql, params);
  return rows[0] ?? null;
}

export async function one<Row>(sql: string, params: readonly unknown[]): Promise<Row> {
  const row = await maybeOne<Row>(sql, params);
  if (row === null) throw new Error('A row was expected, and there is none');
  return row;
}

export interface Transaction {
  query<Row = unknown>(sql: string, params: readonly unknown[]): Promise<Result<Row>>;
  maybeOne<Row>(sql: string, params: readonly unknown[]): Promise<Row | null>;
}

/** Everything in `work` happens, or nothing of it. */
export async function transaction<Value>(work: (tx: Transaction) => Promise<Value>): Promise<Value> {
  const client = await pool.connect();
  const tx: Transaction = {
    query: (sql, params) => run(client, sql, params),
    maybeOne: async <Row>(sql: string, params: readonly unknown[]) =>
      (await run<Row>(client, sql, params)).rows[0] ?? null,
  };
  try {
    await client.query('BEGIN');
    const value = await work(tx);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function ping(): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export function closePool(): Promise<void> {
  return pool.end();
}
