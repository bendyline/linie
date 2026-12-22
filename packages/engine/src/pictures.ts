import {
  WorkerMemoryError,
  WorkerPool,
  WorkerTimeoutError,
  workerUrl,
} from '@bendyline/linie-store';
import type { ContentRequest } from './content.ts';
import type { Redrawn } from './pictures/redraw.ts';

/** Far more than a picture within the limits needs, also on a busy computer. */
const TIMEOUT_MS = 60_000;
const MEMORY_MB = 1536;
const PROCESSES = 2;
/** After a large picture, a process holds memory that nothing needs. */
const IDLE_MS = 5_000;

/**
 * Redraws pictures in processes of their own, which cannot write files or start programs. Each has
 * a limit on time and memory, so a picture built to stall the decoder ends its process and nothing
 * else.
 */
export class Pictures {
  readonly #pool: WorkerPool<ContentRequest, Redrawn | null>;

  constructor({ timeoutMs = TIMEOUT_MS, memoryMb = MEMORY_MB } = {}) {
    this.#pool = new WorkerPool(workerUrl(import.meta.url, './pictures/worker'), {
      size: PROCESSES,
      jobsPerWorker: 1,
      timeoutMs,
      idleMs: IDLE_MS,
      processMemoryMb: memoryMb,
    });
  }

  /** A new file with the same colors, or null when the picture changed since the snapshot. */
  async redraw(request: ContentRequest, signal?: AbortSignal): Promise<Redrawn | null> {
    try {
      return await this.#pool.run(request, signal);
    } catch (error) {
      // It would end the same way every time, so it is not tried again.
      if (error instanceof WorkerTimeoutError || error instanceof WorkerMemoryError) {
        return { status: 'skipped', why: 'damaged' };
      }
      throw error;
    }
  }

  close(): Promise<void> {
    return this.#pool.close();
  }
}
