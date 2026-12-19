import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { LinieError, type NetworkRequest } from '@bendyline/linie';
import { PUBLIC, type Reach, SITE, THIS_COMPUTER, leadsToThisComputer } from './addresses.ts';
import { type PageAnswer, getPage } from './get-page.ts';

/**
 * Servers Linie asks about packages, and about updates of the security
 * reference. Gezel downloads models on its own.
 */
const ALLOWED_HOSTS = new Set(['registry.npmjs.org', 'api.osv.dev', 'api.github.com']);
/** Where GitHub keeps the files of a release. */
const GITHUB_STORAGE = new Set([
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
]);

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

export interface FileOptions extends DownloadOptions {
  /** How many bytes there are so far. */
  onProgress?(bytes: number): void;
}

export type { PageAnswer };

export interface PageOptions extends DownloadOptions {
  /** Take only the start of something larger, instead of failing. */
  startOnly?: boolean | undefined;
  /** Refuse to ask any other computer, wherever the name leads by now. */
  thisComputerOnly?: boolean | undefined;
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
 * limited and written to `egress.log`. Package checks use two fixed servers, and
 * an update of the security reference comes from GitHub. A website check visits the site the user named. Only there can scanned content
 * name another server, and only through `getPart`, which is stricter.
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
   * Save a file of a release on GitHub. It answers with the address where it
   * keeps the file, and only its own storage will do. A large file takes a
   * while, so only a pause in it is too long, not the whole.
   */
  async getFile(url: string, path: string, options: FileOptions): Promise<void> {
    if (!url.startsWith('https://github.com/')) throw new Error(`Linie may not connect to ${url}`);
    const stalled = new AbortController();
    const timer = setTimeout(() => stalled.abort(new LinieError('No answer')), TIMEOUT_MS);
    const signal = AbortSignal.any([stalled.signal, ...(options.signal ? [options.signal] : [])]);
    try {
      const storage = await this.#findFile(url, options.why, signal);
      await this.#saveFile(storage, path, { ...options, signal }, () => timer.refresh());
    } finally {
      clearTimeout(timer);
    }
  }

  async #findFile(url: string, why: string, signal: AbortSignal): Promise<URL> {
    const entry = { method: 'GET', url, why, bytes: 0 };
    let status: number;
    let location: string | null;
    try {
      const answer = await this.#fetch(url, { redirect: 'manual', signal });
      await answer.body?.cancel();
      status = answer.status;
      location = answer.headers.get('location');
    } catch (error) {
      this.note({ ...entry, result: (error as Error).message });
      throw error;
    }
    this.note({ ...entry, result: String(status) });
    if (status !== 302 || location === null) throw new HttpError(url, status);
    const storage = new URL(location, url);
    if (storage.protocol !== 'https:' || !GITHUB_STORAGE.has(storage.host)) {
      throw new LinieError(`GitHub keeps this file at ${storage.host}, which Linie does not use`);
    }
    return storage;
  }

  async #saveFile(
    from: URL,
    path: string,
    options: FileOptions,
    onChunk: () => void,
  ): Promise<void> {
    // Without what follows the question mark, which is a pass for this one file.
    const url = `${from.origin}${from.pathname}`;
    const entry = { method: 'GET', url, why: options.why };
    let bytes = 0;
    const file = await open(path, 'w', 0o600);
    try {
      const answer = await this.#fetch(from, { redirect: 'error', signal: options.signal ?? null });
      if (!answer.ok) throw new HttpError(url, answer.status);
      for await (const chunk of answer.body ?? []) {
        onChunk();
        bytes += chunk.length;
        if (bytes > options.maxBytes) throw new TooLargeError(url);
        await file.writeFile(chunk);
        options.onProgress?.(bytes);
      }
      this.note({ ...entry, result: String(answer.status), bytes });
    } catch (error) {
      this.note({ ...entry, result: (error as Error).message, bytes });
      throw error;
    } finally {
      await file.close();
    }
  }

  /**
   * Ask the website that the user named for something. This only ever sends a
   * GET, one at a time, and does not follow a redirect.
   */
  async getPage(site: string, address: string, options: PageOptions): Promise<PageAnswer> {
    const url = new URL(address);
    if (url.origin !== site) throw new Error(`Linie may not leave ${site}`);
    return this.#visit(url, options, options.thisComputerOnly ? THIS_COMPUTER : SITE);
  }

  /**
   * Get code that a page of `site` loads from another server. The page chose the
   * address, so it must be on the public internet and on the usual port, unless
   * the site is on that very computer too.
   */
  async getPart(site: string, address: string, options: PageOptions): Promise<PageAnswer> {
    const [from, url] = [new URL(site), new URL(address)];
    if (from.hostname === url.hostname) return this.#visit(url, options, SITE);
    if ((await leadsToThisComputer(from)) && (await leadsToThisComputer(url))) {
      return this.#visit(url, options, THIS_COMPUTER);
    }
    if (url.port) throw new LinieError('it is on an unusual port');
    return this.#visit(url, options, PUBLIC);
  }

  async #visit(url: URL, options: PageOptions, reach: Reach): Promise<PageAnswer> {
    const isHere = await leadsToThisComputer(url);
    const now = Date.now();
    const { origin } = url;
    const turn = isHere ? now : Math.max(now, this.#nextTurn.get(origin) ?? 0);
    this.#nextTurn.set(origin, turn + SITE_PAUSE_MS);
    if (turn > now) await sleep(turn - now, undefined, { signal: options.signal });

    const entry = { method: 'GET', url: url.href, why: options.why };
    try {
      const answer = await getPage(url, { ...options, reach });
      this.note({ ...entry, result: String(answer.status), bytes: answer.body.length });
      return answer;
    } catch (error) {
      // A name with several addresses fails with an empty message.
      const { message, code } = error as NodeJS.ErrnoException;
      const problem = message || code || 'no connection';
      this.note({ ...entry, result: problem, bytes: 0 });
      throw error instanceof LinieError ? error : new LinieError(problem);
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
