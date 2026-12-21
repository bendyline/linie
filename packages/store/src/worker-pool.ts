import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { Worker, parentPort } from 'node:worker_threads';

/** Jobs sent ahead to each worker, so it never waits for the main thread. */
const JOBS_PER_WORKER = 4;

interface Job<Request, Response> {
  request: Request;
  signal: AbortSignal | undefined;
  resolve(response: Response): void;
  reject(error: Error): void;
}

/** A thread or a process that does jobs. */
interface Runner {
  send(message: object): void;
  stop(): Promise<unknown>;
}

interface Member<Request, Response> {
  runner: Runner;
  /** In the order the worker runs them. */
  jobs: Map<number, Job<Request, Response>>;
  timer: NodeJS.Timeout | undefined;
}

export interface WorkerPoolOptions {
  /** Number of workers. */
  size?: number;
  /** Stop a job that runs longer than this. The jobs queued behind it still run. */
  timeoutMs?: number;
  /**
   * Jobs given to a worker at once. With 1, a job that ends its worker takes no other job along,
   * and the worker waits a little between jobs.
   */
  jobsPerWorker?: number;
  /**
   * For jobs that a hostile file can make run out of memory. Each worker is then a process of its
   * own with at most this much, which can read files but not write any or start a program. A thread
   * is not enough: when one runs out of memory, it can end the whole program.
   */
  processMemoryMb?: number;
  /** End a worker that has had nothing to do for this long, which gives its memory back. */
  idleMs?: number;
}

/** A job ran longer than the pool allows. */
export class WorkerTimeoutError extends Error {}
/** A job needed more memory than the pool allows. */
export class WorkerMemoryError extends Error {}

type Reply<Response> = { id: number; response: Response } | { id: number; error: string };

/** The URL of a worker module relative to `base`, in TypeScript source or in built output. */
export function workerUrl(base: string, name: string): URL {
  return new URL(`${name}${base.endsWith('.ts') ? '.ts' : '.js'}`, base);
}

/** Runs jobs on worker threads or processes, which start only when there is work for them. */
export class WorkerPool<Request, Response> {
  readonly #url: URL;
  readonly #size: number;
  readonly #timeoutMs: number | undefined;
  readonly #jobsPerWorker: number;
  readonly #processMemoryMb: number | undefined;
  readonly #idleMs: number | undefined;
  readonly #members = new Set<Member<Request, Response>>();
  #queue: Job<Request, Response>[] = [];
  #head = 0;
  #nextId = 0;
  #closed = false;

  constructor(url: URL, options: WorkerPoolOptions = {}) {
    this.#url = url;
    this.#size = options.size ?? Math.min(availableParallelism(), 8);
    this.#timeoutMs = options.timeoutMs;
    this.#jobsPerWorker = options.jobsPerWorker ?? JOBS_PER_WORKER;
    this.#processMemoryMb = options.processMemoryMb;
    this.#idleMs = options.idleMs;
  }

  /** Run a job. Once `signal` is aborted, it is not started any more. */
  run(request: Request, signal?: AbortSignal): Promise<Response> {
    if (this.#closed) return Promise.reject(new Error('The worker pool is closed'));
    return new Promise((resolve, reject) => {
      this.#queue.push({ request, signal, resolve, reject });
      this.#dispatch();
    });
  }

  /** Stop every worker. Jobs that have not finished are rejected. */
  async close(): Promise<void> {
    this.#closed = true;
    for (const job of this.#queue.slice(this.#head)) job.reject(new Error('The scan was stopped'));
    this.#queue = [];
    await Promise.all([...this.#members].map((member) => member.runner.stop()));
  }

  #dispatch(): void {
    while (!this.#closed) {
      const job = this.#queue[this.#head];
      if (!job) {
        this.#queue = [];
        this.#head = 0;
        return;
      }
      if (job.signal?.aborted) {
        this.#head += 1;
        job.reject(job.signal.reason);
        continue;
      }
      const member = this.#pickMember();
      if (!member) return;
      this.#head += 1;
      const id = this.#nextId++;
      member.jobs.set(id, job);
      if (member.jobs.size === 1) this.#watch(member);
      member.runner.send({ id, request: job.request });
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
    return best && best.jobs.size < this.#jobsPerWorker ? best : null;
  }

  #start(): Member<Request, Response> {
    const execArgv = this.#url.pathname.endsWith('.ts') ? ['--conditions=@bendyline/source'] : [];
    const answered = (reply: Reply<Response>) => {
      const job = member.jobs.get(reply.id);
      member.jobs.delete(reply.id);
      this.#watch(member);
      if ('error' in reply) job?.reject(new Error(reply.error));
      else job?.resolve(reply.response);
      this.#dispatch();
    };
    const fail = (error: Error) => {
      this.#members.delete(member);
      clearTimeout(member.timer);
      for (const job of member.jobs.values()) job.reject(error);
      member.jobs.clear();
      this.#dispatch();
    };
    const runner =
      this.#processMemoryMb === undefined
        ? startThread(this.#url, execArgv, answered, fail)
        : startProcess(this.#url, execArgv, this.#processMemoryMb, answered, fail);
    const member: Member<Request, Response> = { runner, jobs: new Map(), timer: undefined };
    this.#members.add(member);
    return member;
  }

  /** Time the job a worker is on now, which is its oldest, or how long it has had none. */
  #watch(member: Member<Request, Response>): void {
    clearTimeout(member.timer);
    if (member.jobs.size === 0) {
      if (this.#idleMs === undefined) return;
      member.timer = setTimeout(() => {
        this.#members.delete(member);
        void member.runner.stop();
      }, this.#idleMs);
      return;
    }
    if (this.#timeoutMs === undefined) return;
    member.timer = setTimeout(() => {
      const [stuck, ...waiting] = member.jobs.values();
      member.jobs.clear();
      this.#members.delete(member);
      void member.runner.stop();
      stuck?.reject(
        new WorkerTimeoutError(`Took longer than ${(this.#timeoutMs ?? 0) / 1000} seconds`),
      );
      this.#queue.splice(this.#head, 0, ...waiting);
      this.#dispatch();
    }, this.#timeoutMs);
  }
}

function startThread<Message>(
  url: URL,
  execArgv: string[],
  answered: (message: Message) => void,
  fail: (error: Error) => void,
): Runner {
  const worker = new Worker(url, { execArgv });
  worker.on('message', answered);
  worker.on('error', fail);
  worker.on('exit', () => fail(new Error('A worker thread stopped')));
  return {
    send: (message) => worker.postMessage(message),
    stop: () => worker.terminate(),
  };
}

/** The end of what a process says as it dies tells why. */
const LAST_WORDS = 8_000;
const OUT_OF_MEMORY = /out of memory|heap limit|invalid (?:table|array) (?:size|length)/i;

function startProcess<Message>(
  url: URL,
  execArgv: string[],
  memoryMb: number,
  answered: (message: Message) => void,
  fail: (error: Error) => void,
): Runner {
  const { SystemRoot } = process.env;
  const child = fork(url, [], {
    execArgv: [
      ...execArgv,
      `--max-old-space-size=${memoryMb}`,
      '--permission',
      '--allow-fs-read=*',
    ],
    // Nothing of the user's, such as keys. In the app, the first makes Electron be Node.
    env: { ELECTRON_RUN_AS_NODE: '1', ...(SystemRoot && { SystemRoot }) },
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let lastWords = '';
  child.stderr?.setEncoding('utf8').on('data', (text: string) => {
    lastWords = (lastWords + text).slice(-LAST_WORDS);
  });
  child.on('message', (message) => answered(message as Message));
  child.on('error', fail);
  // Not `exit`, because then its last words can still be on their way.
  const closed = new Promise<void>((resolve) => {
    child.on('close', () => {
      fail(
        OUT_OF_MEMORY.test(lastWords)
          ? new WorkerMemoryError('Needed more memory than allowed')
          : new Error('A worker process stopped'),
      );
      resolve();
    });
  });
  return {
    // It can have died a moment ago. Then `close` comes, and says so.
    send: (message) => void child.send(message, () => {}),
    stop: () => {
      child.kill('SIGKILL');
      return closed;
    },
  };
}

/** The worker's side of the pool: answer each request with `handle`, one after another. */
export function serveWorker<Request, Response>(
  handle: (request: Request) => Response | Promise<Response>,
): void {
  const answer = async (id: number, request: Request): Promise<void> => {
    let reply: Reply<Response>;
    try {
      reply = { id, response: await handle(request) };
    } catch (error) {
      reply = {
        id,
        error: error instanceof Error ? (error.stack ?? error.message) : String(error),
      };
    }
    if (parentPort) parentPort.postMessage(reply);
    else process.send?.(reply);
  };
  let last = Promise.resolve();
  const receive = ({ id, request }: { id: number; request: Request }) => {
    last = last.then(() => answer(id, request));
  };
  if (parentPort) parentPort.on('message', receive);
  else process.on('message', receive);
}
