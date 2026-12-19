import { writeFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { db } from './db.js';
import { fileOf } from './files.js';

const cell = (value: unknown) => `"${String(value).replaceAll('"', '""')}"`;

for (;;) {
  const job = await db.one('SELECT number, practice FROM exports WHERE NOT done ORDER BY number LIMIT 1');
  if (!job) {
    await setTimeout(5000);
    continue;
  }
  const rows = await db.all('SELECT patient, at, reason FROM visits WHERE practice = $1', [job.practice]);
  const lines = rows.map(({ patient, at, reason }) => [patient, at, reason].map(cell).join(','));
  await writeFile(fileOf(job.number), lines.join('\n'), { mode: 0o600 });
  await db.one('UPDATE exports SET done = true WHERE number = $1', [job.number]);
}
