import type { HostEvent } from '@bendyline/linie';
import { type UtilityProcess, utilityProcess } from 'electron';
import type { EngineMessage, EngineMethod, EngineMethods } from '../engine-host/protocol.ts';

interface Call {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

export interface EngineClientOptions {
  entry: string;
  version: string;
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

  stop(): void {
    this.#process?.kill();
  }

  #start(): UtilityProcess {
    const child = utilityProcess.fork(this.#options.entry, [this.#options.version], {
      serviceName: 'Linie engine',
      stdio: ['ignore', 'inherit', 'pipe'],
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
