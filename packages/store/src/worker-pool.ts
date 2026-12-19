import { availableParallelism } from 'node:os';
import { Worker, parentPort } from 'node:worker_threads';

/** Jobs sent ahead to each worker, so it never waits for the main thread. */
const JOBS_PER_WORKER = 4;

interface Job<Request, Response> {
  request: Request;
  resolve(response: Response): void;
  reject(error: Error): void;
}

interface Member<Request, Response> {
  worker: Worker;
  /** In the order the worker runs them. */
  jobs: Map<number, Job<Request, Response>>;
  timer: NodeJS.Timeout | undefined;
}

export interface WorkerPoolOptions {
  /** Number of threads. */
  size?: number;
  /** Stop a job that runs longer than this. The jobs queued behind it still run. */
  timeoutMs?: number;
}

type Reply<Response> = { id: number; response: Response } | { id: number; error: string };

/** The URL of a worker module relative to `base`, in TypeScript source or in built output. */
export function workerUrl(base: string, name: string): URL {
  return new URL(`${name}${base.endsWith('.ts') ? '.ts' : '.js'}`, base);
}

/** Runs jobs on worker threads. Threads start only when there is work for them. */
export class WorkerPool<Request, Response> {
  readonly #url: URL;
  readonly #size: number;
  readonly #timeoutMs: number | undefined;
  readonly #members = new Set<Member<Request, Response>>();
  #queue: Job<Request, Response>[] = [];
  #head = 0;
  #nextId = 0;
  #closed = false;

  constructor(url: URL, options: WorkerPoolOptions = {}) {
    this.#url = url;
    this.#size = options.size ?? Math.min(availableParallelism(), 8);
    this.#timeoutMs = options.timeoutMs;
  }

  run(request: Request): Promise<Response> {
    if (this.#closed) return Promise.reject(new Error('The worker pool is closed'));
    return new Promise((resolve, reject) => {
      this.#queue.push({ request, resolve, reject });
      this.#dispatch();
    });
  }

  /** Stop every thread. Jobs that have not finished are rejected. */
  async close(): Promise<void> {
    this.#closed = true;
    for (const job of this.#queue.slice(this.#head)) job.reject(new Error('The scan was stopped'));
    this.#queue = [];
    await Promise.all([...this.#members].map((member) => member.worker.terminate()));
  }

  #dispatch(): void {
    while (!this.#closed) {
      const job = this.#queue[this.#head];
      if (!job) {
        this.#queue = [];
        this.#head = 0;
        return;
      }
      const member = this.#pickMember();
      if (!member) return;
      this.#head += 1;
      const id = this.#nextId++;
      member.jobs.set(id, job);
      if (member.jobs.size === 1) this.#watch(member);
      member.worker.postMessage({ id, request: job.request });
    }
  }

  /** An idle worker, else a new one, else the least busy one with room. */
  #pickMember(): Member<Request, Response> | null {
    let best: Member<Request, Response> | null = null;
    for (const member of this.#members) {
      if (!best || member.jobs.size < best.jobs.size) best = member;
    }
    if (best?.jobs.size === 0) return best;
    if (this.#members.size < this.#size) return this.#start();
    return best && best.jobs.size < JOBS_PER_WORKER ? best : null;
  }

  #start(): Member<Request, Response> {
    const fromSource = this.#url.pathname.endsWith('.ts');
    const worker = new Worker(this.#url, {
      execArgv: fromSource ? ['--conditions=@bendyline/source'] : [],
    });
    const member: Member<Request, Response> = { worker, jobs: new Map(), timer: undefined };
    this.#members.add(member);

    worker.on('message', (reply: Reply<Response>) => {
      const job = member.jobs.get(reply.id);
      member.jobs.delete(reply.id);
      this.#watch(member);
      if ('error' in reply) job?.reject(new Error(reply.error));
      else job?.resolve(reply.response);
      this.#dispatch();
    });
    const fail = (error: Error) => {
      this.#members.delete(member);
      clearTimeout(member.timer);
      for (const job of member.jobs.values()) job.reject(error);
      member.jobs.clear();
      this.#dispatch();
    };
    worker.on('error', fail);
    worker.on('exit', () => fail(new Error('A worker thread stopped')));
    return member;
  }

  /** Time the job a worker is on now, which is its oldest. */
  #watch(member: Member<Request, Response>): void {
    clearTimeout(member.timer);
    if (this.#timeoutMs === undefined || member.jobs.size === 0) return;
    member.timer = setTimeout(() => {
      const [stuck, ...waiting] = member.jobs.values();
      member.jobs.clear();
      this.#members.delete(member);
      void member.worker.terminate();
      stuck?.reject(new Error(`Took longer than ${(this.#timeoutMs ?? 0) / 1000} seconds`));
      this.#queue.splice(this.#head, 0, ...waiting);
      this.#dispatch();
    }, this.#timeoutMs);
  }
}

/** The worker's side of the pool: answer each request with `handle`. */
export function serveWorker<Request, Response>(handle: (request: Request) => Response): void {
  parentPort?.on('message', ({ id, request }: { id: number; request: Request }) => {
    let reply: Reply<Response>;
    try {
      reply = { id, response: handle(request) };
    } catch (error) {
      reply = {
        id,
        error: error instanceof Error ? (error.stack ?? error.message) : String(error),
      };
    }
    parentPort?.postMessage(reply);
  });
}
