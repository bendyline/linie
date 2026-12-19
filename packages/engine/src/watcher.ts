import { type FSWatcher, watch } from 'node:fs';

/** Wait for this much quiet, so saving many files starts one scan. */
const QUIET_MS = 3_000;
/** Checking is cheap, so do it now and then in case a change went unnoticed. */
const CHECK_EVERY_MS = 10 * 60_000;

export interface FolderWatcherOptions {
  quietMs?: number;
  checkEveryMs?: number;
}

/**
 * Says when a folder may have changed. This is only a hint: the scan decides
 * what really did. Linux has no cheap way to watch a whole tree, so there only
 * the regular check applies.
 */
export class FolderWatcher {
  readonly #onChange: () => void;
  readonly #quietMs: number;
  readonly #timer: NodeJS.Timeout;
  readonly #watcher: FSWatcher | null = null;
  #pending: NodeJS.Timeout | undefined;

  constructor(folder: string, onChange: () => void, options: FolderWatcherOptions = {}) {
    this.#onChange = onChange;
    this.#quietMs = options.quietMs ?? QUIET_MS;
    this.#timer = setInterval(onChange, options.checkEveryMs ?? CHECK_EVERY_MS);
    if (process.platform === 'linux') return;
    try {
      this.#watcher = watch(folder, { recursive: true }, () => this.#changed());
      // The folder may be deleted or its drive removed. The regular check carries on.
      this.#watcher.on('error', () => this.#watcher?.close());
    } catch {
      // The same, but before watching even started.
    }
  }

  close(): void {
    clearInterval(this.#timer);
    clearTimeout(this.#pending);
    this.#watcher?.close();
  }

  #changed(): void {
    clearTimeout(this.#pending);
    this.#pending = setTimeout(this.#onChange, this.#quietMs);
  }
}
