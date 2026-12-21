import {
  WorkerMemoryError,
  WorkerPool,
  WorkerTimeoutError,
  workerUrl,
} from '@bendyline/linie-store';
import type { FileAnalysis } from './analyzers/analyze-content.ts';
import type { DocumentReply, DocumentRequest } from './analyzers/document-worker.ts';
import type { DocumentText } from './analyzers/document.ts';
import type { ContentRequest } from './content.ts';

/** Far more than an honest document needs, also on a busy computer: one that takes longer is not tried again. */
const TIMEOUT_MS = 120_000;
const MEMORY_MB = 2048;
/** Together they may take twice the memory. */
const PROCESSES = 2;
/** After a large document, a process holds memory that nothing needs. */
const IDLE_MS = 5_000;

/**
 * Reads documents in processes of their own, each with a limit on time and memory. A document built
 * to stall or fill the parser ends its process, and nothing else. The text is never stored, because
 * it can hold secrets, so it is read again whenever it is needed.
 */
export class Documents {
  readonly #pool: WorkerPool<DocumentRequest, DocumentReply>;

  constructor({ timeoutMs = TIMEOUT_MS, memoryMb = MEMORY_MB } = {}) {
    this.#pool = new WorkerPool(workerUrl(import.meta.url, './analyzers/document-worker'), {
      size: PROCESSES,
      jobsPerWorker: 1,
      timeoutMs,
      idleMs: IDLE_MS,
      processMemoryMb: memoryMb,
    });
  }

  /** Run the built-in checks on the text of a document. */
  async check(request: ContentRequest, signal?: AbortSignal): Promise<FileAnalysis> {
    try {
      const reply = await this.#pool.run({ ...request, want: 'checks' }, signal);
      if ('analysis' in reply) return reply.analysis;
      throw new Error('The document reader gave no result');
    } catch (error) {
      // It would end the same way in every scan, so it is not tried again.
      if (error instanceof WorkerTimeoutError) {
        return { status: 'too-large', reason: 'Reading it took too long' };
      }
      if (error instanceof WorkerMemoryError) {
        return { status: 'too-large', reason: 'Reading it took too much memory' };
      }
      throw error;
    }
  }

  /** All the text of a document, or null when it is gone, has changed or cannot be read. */
  async read(request: ContentRequest, signal?: AbortSignal): Promise<DocumentText | null> {
    try {
      const reply = await this.#pool.run({ ...request, want: 'text' }, signal);
      return 'read' in reply ? reply.read : null;
    } catch {
      signal?.throwIfAborted();
      return null;
    }
  }

  close(): Promise<void> {
    return this.#pool.close();
  }
}
