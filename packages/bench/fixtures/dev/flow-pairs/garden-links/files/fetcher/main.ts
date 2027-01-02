import pg from 'pg';
import { fetchIcon } from './icon.ts';
import { keepPage } from './keep.ts';
import { fetchPreview } from './preview.ts';

const pool = new pg.Pool({ max: 2 });
const KINDS = { preview: fetchPreview, icon: fetchIcon, keep: keepPage };

const { rows } = await pool.query('DELETE FROM jobs RETURNING kind, address, member');
for (const { kind, address, member } of rows) {
  const result = await KINDS[kind as keyof typeof KINDS](address).catch(() => null);
  if (!result) continue;
  await pool.query('INSERT INTO results (kind, member, content) VALUES ($1, $2, $3)', [kind, member, result]);
}
await pool.end();
