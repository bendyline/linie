import { afterEach, expect, it } from 'vitest';
import { WorkerPool } from './index.ts';

type Request = { value?: number; spin?: boolean; crash?: boolean };

// Answers `value` doubled. `spin` never finishes and `crash` ends the thread.
const worker = new URL(
  `data:text/javascript,${encodeURIComponent(`
    import { parentPort } from 'node:worker_threads';
    parentPort.on('message', ({ id, request }) => {
      if (request.spin) for (;;);
      if (request.crash) process.exit(1);
      if (request.value < 0) return parentPort.postMessage({ id, error: 'negative' });
      parentPort.postMessage({ id, response: request.value * 2 });
    });`)}`,
);

let pool: WorkerPool<Request, number>;
afterEach(() => pool.close());

it('answers every job', async () => {
  pool = new WorkerPool(worker, { size: 3 });
  const jobs = Array.from({ length: 200 }, (_, value) => pool.run({ value }));
  expect(await Promise.all(jobs)).toEqual(jobs.map((_, value) => value * 2));
});

it('passes on an error without stopping the thread', async () => {
  pool = new WorkerPool(worker, { size: 1 });
  await expect(pool.run({ value: -1 })).rejects.toThrow('negative');
  expect(await pool.run({ value: 4 })).toBe(8);
});

it('gives up on a stuck job but still runs the ones behind it', async () => {
  pool = new WorkerPool(worker, { size: 1, timeoutMs: 300 });
  const results = await Promise.allSettled([
    pool.run({ value: 1 }),
    pool.run({ spin: true }),
    pool.run({ value: 2 }),
    pool.run({ value: 3 }),
  ]);
  expect(results).toMatchObject([
    { value: 2 },
    { reason: { message: 'Took longer than 0.3 seconds' } },
    { value: 4 },
    { value: 6 },
  ]);
});

it('keeps working after a thread dies', async () => {
  pool = new WorkerPool(worker, { size: 1 });
  await expect(pool.run({ crash: true })).rejects.toThrow('stopped');
  expect(await pool.run({ value: 5 })).toBe(10);
});

it('rejects waiting jobs when closed', async () => {
  pool = new WorkerPool(worker, { size: 1 });
  const jobs = Array.from({ length: 10 }, () => pool.run({ spin: true }));
  const settled = Promise.allSettled(jobs);
  await pool.close();
  expect((await settled).every((job) => job.status === 'rejected')).toBe(true);
  await expect(pool.run({ value: 1 })).rejects.toThrow('closed');
});
