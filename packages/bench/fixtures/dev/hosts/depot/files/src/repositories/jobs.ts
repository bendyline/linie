import { maybeOne, query } from './db.js';

export interface Job {
  id: string;
  kind: string;
  payload: unknown;
  attempts: number;
}

export interface NewJob {
  kind: string;
  payload: object;
  runAt?: Date | undefined;
  /** A second job with the same key is not added. For work that is planned once a day. */
  dedupeKey?: string | undefined;
}

export async function insert(job: NewJob): Promise<void> {
  await query(
    `INSERT INTO jobs (kind, payload, run_at, dedupe_key)
     VALUES ($1, $2, COALESCE($3, now()), $4)
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [job.kind, JSON.stringify(job.payload), job.runAt ?? null, job.dedupeKey ?? null],
  );
}

/** Takes the next job that is due. Another worker that asks at the same moment gets another one. */
export function claim(): Promise<Job | null> {
  return maybeOne<Job>(
    `UPDATE jobs SET locked_at = now(), attempts = attempts + 1
      WHERE id = (
            SELECT id FROM jobs
             WHERE done_at IS NULL AND failed_at IS NULL AND run_at <= now()
               AND (locked_at IS NULL OR locked_at < now() - interval '10 minutes')
             ORDER BY run_at, id
             LIMIT 1
               FOR UPDATE SKIP LOCKED)
  RETURNING id, kind, payload, attempts`,
    [],
  );
}

export async function complete(id: string): Promise<void> {
  await query('UPDATE jobs SET done_at = now(), locked_at = NULL WHERE id = $1', [id]);
}

/** Tries again later, or gives up when `retryAt` is null. */
export async function fail(id: string, error: string, retryAt: Date | null): Promise<void> {
  await query(
    `UPDATE jobs
        SET locked_at = NULL, last_error = $2,
            run_at = COALESCE($3, run_at),
            failed_at = CASE WHEN $3::timestamptz IS NULL THEN now() ELSE NULL END
      WHERE id = $1`,
    [id, error.slice(0, 500), retryAt],
  );
}

export interface JobStats {
  waiting: number;
  failed: number;
}

export async function stats(): Promise<JobStats> {
  const row = await maybeOne<{ waiting: string; failed: string }>(
    `SELECT count(*) FILTER (WHERE done_at IS NULL AND failed_at IS NULL) AS waiting,
            count(*) FILTER (WHERE failed_at IS NOT NULL) AS failed
       FROM jobs`,
    [],
  );
  return { waiting: Number(row?.waiting ?? 0), failed: Number(row?.failed ?? 0) };
}

export async function deleteFinishedBefore(before: Date): Promise<number> {
  const { rowCount } = await query(
    'DELETE FROM jobs WHERE done_at < $1 OR failed_at < $1',
    [before],
  );
  return rowCount;
}
