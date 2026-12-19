import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { LinieError, type NetworkRequest } from '@bendyline/linie';
import { type PageAnswer, getPage } from './get-page.ts';

/** Servers Linie asks about packages. Gezel downloads models on its own. */
const ALLOWED_HOSTS = new Set(['registry.npmjs.org', 'api.osv.dev']);

const ATTEMPTS = 3;
const TIMEOUT_MS = 60_000;
const MAX_LOG_BYTES = 5_000_000;
/** Between two requests to one site, so that checking it does not slow it down. */
const SITE_PAUSE_MS = 200;

export interface DownloadOptions {
  /** Why Linie asks, in words the user will read in the log. */
  why: string;
  maxBytes: number;
  signal?: AbortSignal | undefined;
}

export type { PageAnswer };

export interface PageOptions extends DownloadOptions {
  /** Take only the start of something larger, instead of failing. */
  startOnly?: boolean | undefined;
}

/** A request that got an answer, but not a good one. */
export class HttpError extends LinieError {
  readonly status: number;
  constructor(url: string, status: number) {
    super(`${new URL(url).host} answered ${status}`);
    this.status = status;
  }
}

/**
 * Every network request of Linie goes through here, so that each one is
 * limited and written to `egress.log`. Scanned content never chooses a server:
 * package checks use two fixed ones, and a website check stays on the one site
 * the user named.
 */
export class Downloader {
  readonly #log: string;
  readonly #fetch: typeof fetch;
  /** When each site may be asked again. */
  readonly #nextTurn = new Map<string, number>();

  constructor(home: string, fetchWith: typeof fetch = fetch) {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    this.#log = join(home, 'egress.log');
    this.#fetch = fetchWith;
  }

  get(url: string, options: DownloadOptions): Promise<Buffer> {
    return this.#request(url, { method: 'GET' }, options);
  }

  async getJson(url: string, options: DownloadOptions): Promise<unknown> {
    return JSON.parse((await this.get(url, options)).toString('utf8'));
  }

  async postJson(url: string, body: unknown, options: DownloadOptions): Promise<unknown> {
    const request = {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    };
    return JSON.parse((await this.#request(url, request, options)).toString('utf8'));
  }

  /**
   * Ask the website that the user named for something. This only ever sends a
   * GET, one at a time, and does not follow a redirect.
   */
  async getPage(site: string, address: string, options: PageOptions): Promise<PageAnswer> {
    const url = new URL(address);
    if (url.origin !== site) throw new Error(`Linie may not leave ${site}`);
    const now = Date.now();
    const turn = isOnThisComputer(url) ? now : Math.max(now, this.#nextTurn.get(site) ?? 0);
    this.#nextTurn.set(site, turn + SITE_PAUSE_MS);
    if (turn > now) await sleep(turn - now, undefined, { signal: options.signal });

    const entry = { method: 'GET', url: url.href, why: options.why };
    try {
      const answer = await getPage(url, options);
      this.note({ ...entry, result: String(answer.status), bytes: answer.body.length });
      return answer;
    } catch (error) {
      const { message } = error as Error;
      this.note({ ...entry, result: message, bytes: 0 });
      throw error instanceof LinieError ? error : new LinieError(message);
    }
  }

  /** Note a download that another component makes for Linie. */
  note(entry: Omit<NetworkRequest, 'time'>): void {
    try {
      if (statSync(this.#log).size > MAX_LOG_BYTES) renameSync(this.#log, `${this.#log}.old`);
    } catch {
      // There is no log yet.
    }
    appendFileSync(this.#log, `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`, {
      mode: 0o600,
    });
  }

  /** The last requests, oldest first. */
  history(count: number): NetworkRequest[] {
    let text: string;
    try {
      text = readFileSync(this.#log, 'utf8');
    } catch {
      return [];
    }
    return text
      .trimEnd()
      .split('\n')
      .slice(-count)
      .map((line) => JSON.parse(line) as NetworkRequest);
  }

  async #request(url: string, init: RequestInit, options: DownloadOptions): Promise<Buffer> {
    const { protocol, host } = new URL(url);
    if (protocol !== 'https:' || !ALLOWED_HOSTS.has(host)) {
      throw new Error(`Linie may not connect to ${protocol}//${host}`);
    }
    for (let attempt = 1; ; attempt++) {
      options.signal?.throwIfAborted();
      try {
        return await this.#once(url, init, options);
      } catch (error) {
        options.signal?.throwIfAborted();
        const refused = error instanceof HttpError && error.status < 500 && error.status !== 429;
        if (refused || error instanceof TooLargeError || attempt === ATTEMPTS) throw error;
        await sleep(attempt * 1000);
      }
    }
  }

  async #once(url: string, init: RequestInit, options: DownloadOptions): Promise<Buffer> {
    const entry = { method: init.method ?? 'GET', url, why: options.why };
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let bytes = 0;
    try {
      const response = await this.#fetch(url, {
        ...init,
        // A redirect could lead to a server that is not on the list.
        redirect: 'error',
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      });
      if (!response.ok) throw new HttpError(url, response.status);
      const chunks: Uint8Array[] = [];
      for await (const chunk of response.body ?? []) {
        bytes += chunk.length;
        if (bytes > options.maxBytes) throw new TooLargeError(url);
        chunks.push(chunk);
      }
      this.note({ ...entry, result: String(response.status), bytes });
      return Buffer.concat(chunks);
    } catch (error) {
      this.note({ ...entry, result: (error as Error).message, bytes });
      throw error;
    }
  }
}

export function isOnThisComputer({ hostname }: URL): boolean {
  return /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(hostname);
}

class TooLargeError extends LinieError {
  constructor(url: string) {
    super(`The answer from ${new URL(url).host} was too large`);
  }
}

/** Do something for every item, a few at a time, in order. */
export async function inLanes<Item>(
  items: Iterable<Item>,
  lanes: number,
  work: (item: Item) => Promise<void>,
): Promise<void> {
  const queue = items[Symbol.iterator]();
  let failed = false;
  const lane = async () => {
    for (let next = queue.next(); !next.done && !failed; next = queue.next()) {
      try {
        await work(next.value);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: lanes }, lane));
}
