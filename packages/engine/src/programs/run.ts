import { spawn } from 'node:child_process';

export interface RunRequest {
  /** A full path. Nothing is looked up. */
  program: string;
  args: readonly string[];
  /** The whole environment. Nothing of Linie's own is passed on. */
  env: Record<string, string>;
  cwd: string;
  timeoutMs: number;
  maxOutputBytes: number;
  signal?: AbortSignal | undefined;
}

export interface RunResult {
  /** Null when the program was stopped. */
  code: number | null;
  stdout: Buffer;
  stderr: string;
}

/** Runs another program. Tests give their own, as they do for the network. */
export type RunProgram = (request: RunRequest) => Promise<RunResult>;

/** Starts a program without a shell, and stops it when it takes too long or says too much. */
export const runProgram: RunProgram = (request) =>
  new Promise((resolve, reject) => {
    const child = spawn(request.program, request.args, {
      cwd: request.cwd,
      env: request.env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    const errors: Buffer[] = [];
    let bytes = 0;
    let problem: Error | null = null;
    const stop = (error: Error) => {
      problem ??= error;
      child.kill();
    };
    const timer = setTimeout(() => stop(new Error('it took too long')), request.timeoutMs);
    const abort = () => stop(request.signal?.reason ?? new Error('stopped'));
    request.signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > request.maxOutputBytes) stop(new Error('its answer was too long'));
      else out.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (errors.length < 64) errors.push(chunk);
    });
    child.on('error', (error) => {
      problem ??= error;
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', abort);
      if (problem) reject(problem);
      else
        resolve({
          code,
          stdout: Buffer.concat(out),
          stderr: Buffer.concat(errors).toString('utf8'),
        });
    });
  });
