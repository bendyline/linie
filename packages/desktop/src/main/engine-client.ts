import { setTimeout } from 'node:timers/promises';
import type { HostEvent } from '@bendyline/linie';
import { type UtilityProcess, utilityProcess } from 'electron';
import type { EngineMessage, EngineMethod, EngineMethods } from '../engine-host/protocol.ts';

/** Gezel gives a program three seconds before it ends it by force. */
const MOST_MS_TO_CLOSE = 10_000;

interface Call {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

export interface EngineClientOptions {
  entry: string;
  version: string;
  /** Where an installed app has the files beside its code, such as the engines of models. */
  resources: string | null;
  onEvent(event: HostEvent): void;
}

/** Talks to the engine's process. Starts it when needed, and again if it dies. */
export class EngineClient {
  readonly #options: EngineClientOptions;
  readonly #calls = new Map<number, Call>();
  #process: UtilityProcess | null = null;
  #nextId = 0;

  constructor(options: EngineClientOptions) {
    this.#options = options;
  }

  call<Method extends EngineMethod>(
    method: Method,
    ...args: Parameters<EngineMethods[Method]>
  ): Promise<Awaited<ReturnType<EngineMethods[Method]>>> {
    const id = this.#nextId++;
    const child = this.#process ?? this.#start();
    return new Promise((resolve, reject) => {
      this.#calls.set(id, { resolve: resolve as Call['resolve'], reject });
      child.postMessage({ id, method, args });
    });
  }

  get isRunning(): boolean {
    return this.#process !== null;
  }

  /**
   * Ends the process, and first the programs that run models, which would go on without it. Whatever
   * takes too long is cut off.
   */
  async stop(): Promise<void> {
    const child = this.#process;
    if (!child) return;
    const ended = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    await Promise.race([this.call('close').catch(() => {}), setTimeout(MOST_MS_TO_CLOSE)]);
    child.kill();
    await ended;
  }

  #start(): UtilityProcess {
    const { entry, version, resources } = this.#options;
    const child = utilityProcess.fork(entry, resources ? [version, resources] : [version], {
      serviceName: 'Linie engine',
      // Not 'inherit': started from the Start menu, a Windows app has no output to hand on, and
      // Chromium ends the whole app over that.
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    // Kept to explain a crash. The engine writes here only when something is wrong.
    let lastError = '';
    child.stderr?.on('data', (text: Buffer) => {
      lastError = (lastError + text).slice(-4000);
    });
    this.#process = child;
    child.on('message', (message: EngineMessage) => {
      if (message.type === 'event') return this.#options.onEvent(message.event);
      const call = this.#calls.get(message.id);
      this.#calls.delete(message.id);
      if (message.type === 'reply') call?.resolve(message.value);
      else call?.reject(new Error(message.message));
    });
    child.on('exit', () => {
      this.#process = null;
      const reason = /^\w*Error.*$/m.exec(lastError)?.[0];
      const error = new Error(`The scan engine stopped${reason ? `. ${reason}` : ''}`);
      for (const call of this.#calls.values()) call.reject(error);
      this.#calls.clear();
    });
    return child;
  }
}
