import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { WorkerMemoryError, WorkerPool, WorkerTimeoutError } from './index.ts';

type Request = { value?: number; spin?: boolean; crash?: boolean; fill?: boolean; who?: boolean };

// Answers `value` doubled, and `who` with the thread's id. `spin` never finishes, and `crash` ends
// the thread. In a process, `fill` takes memory until there is none.
const worker = new URL(
  `data:text/javascript,${encodeURIComponent(`
    import { parentPort, threadId } from 'node:worker_threads';
    parentPort.on('message', ({ id, request }) => {
      if (request.spin) for (;;);
      if (request.crash) process.exit(1);
      if (request.who) return parentPort.postMessage({ id, response: threadId });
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

it('gives each job a process when asked, which can end without harm', async () => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-pool-')));
  const path = join(scratch, 'worker.mjs');
  writeFileSync(
    path,
    `import { spawnSync } from 'node:child_process';
    import { writeFileSync } from 'node:fs';
    const refused = (work) => { try { work(); return 0; } catch (error) { return error.code === 'ERR_ACCESS_DENIED' ? 1 : 0; } };
    process.on('message', ({ id, request }) => {
      if (request.spin) for (;;);
      if (request.crash) process.exit(1);
      if (request.fill) for (const kept = []; ; ) kept.push({ kept: [kept.length] });
      if (request.who) return process.send({ id, response: process.pid });
      if (request.value === 99) {
        return process.send({ id, response: refused(() => writeFileSync(import.meta.filename + '.new', '')) + refused(() => spawnSync(process.execPath)) + (process.env.PATH ? 0 : 1) });
      }
      process.send({ id, response: request.value * 2 });
    });`,
  );
  try {
    pool = new WorkerPool(pathToFileURL(path), {
      size: 1,
      jobsPerWorker: 1,
      timeoutMs: 5_000,
      processMemoryMb: 32,
    });
    expect(await pool.run({ who: true })).not.toBe(process.pid);
    // It may write nothing, start nothing, and knows nothing of the user's.
    expect(await pool.run({ value: 99 })).toBe(3);
    const results = await Promise.allSettled([
      pool.run({ fill: true }),
      pool.run({ value: 2 }),
      pool.run({ crash: true }),
      pool.run({ value: 3 }),
    ]);
    expect(results).toMatchObject([
      { reason: expect.any(WorkerMemoryError) },
      { value: 4 },
      { reason: { message: 'A worker process stopped' } },
      { value: 6 },
    ]);
  } finally {
    await pool.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});

it('starts no job whose caller has given up', async () => {
  pool = new WorkerPool(worker, { size: 1, jobsPerWorker: 1, timeoutMs: 300 });
  const stop = new AbortController();
  const running = pool.run({ spin: true }, stop.signal);
  const waiting = pool.run({ value: 1 }, stop.signal);
  const other = pool.run({ value: 2 });
  stop.abort(new Error('given up'));
  await expect(running).rejects.toThrow(WorkerTimeoutError);
  await expect(waiting).rejects.toThrow('given up');
  expect(await other).toBe(4);
});

it('ends a thread that has nothing to do, and starts another when needed', async () => {
  pool = new WorkerPool(worker, { size: 1, idleMs: 50 });
  const first = await pool.run({ who: true });
  expect(await pool.run({ who: true })).toBe(first);
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(await pool.run({ who: true })).not.toBe(first);
});
