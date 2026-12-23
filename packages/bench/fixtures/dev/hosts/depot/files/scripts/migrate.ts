import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, query, transaction } from '../src/repositories/db.js';
import { log } from '../src/util/log.js';

/** The built script sits in dist/scripts, and the SQL files stay where they are in the checkout. */
const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'migrations');
const FILE = /^\d{3}_[a-z0-9_]+\.sql$/;

async function applied(): Promise<Set<string>> {
  await query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name text PRIMARY KEY,
       applied_at timestamptz NOT NULL DEFAULT now()
     )`,
    [],
  );
  const { rows } = await query<{ name: string }>('SELECT name FROM schema_migrations', []);
  return new Set(rows.map((row) => row.name));
}

/** Applies the migrations that this database has not seen, in the order of their numbers. */
async function migrate(): Promise<void> {
  const done = await applied();
  const names = (await readdir(MIGRATIONS)).filter((name) => FILE.test(name)).sort();
  for (const name of names) {
    if (done.has(name)) continue;
    const sql = await readFile(join(MIGRATIONS, name), 'utf8');
    await transaction(async (tx) => {
      await tx.query(sql, []);
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
    });
    log.info('migration applied', { name });
  }
}

migrate()
  .catch((error) => {
    log.error('migration failed', { error });
    process.exitCode = 1;
  })
  .finally(closePool);
