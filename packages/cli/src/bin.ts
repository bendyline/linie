#!/usr/bin/env node
import { LinieError, printable } from '@bendyline/linie';
import { CommanderError } from 'commander';
import { createProgram } from './program.ts';

// Ctrl+C stops a scan cleanly, so the next one continues from here. Twice quits at once.
const stop = new AbortController();
process.once('SIGINT', () => stop.abort(new LinieError('Stopped. Scan again to continue.')));

let lastProgress = 0;
function showProgress(text: string): void {
  const now = Date.now();
  if (text && now - lastProgress < 100) return;
  if (!text && lastProgress === 0) return;
  lastProgress = text ? now : 0;
  process.stderr.write(`\r\u001b[K${text}`);
}

// 0: done. 1: findings as serious as `--fail-on`. 2: the command failed.
try {
  await createProgram({
    signal: stop.signal,
    ...(process.stderr.isTTY && { progress: showProgress }),
  }).parseAsync();
} catch (error) {
  if (error instanceof CommanderError) {
    // Commander has already printed the help text or the mistake.
    process.exitCode = error.exitCode === 0 ? 0 : 2;
  } else {
    // Messages can quote file names, which may contain terminal control codes.
    const text =
      error instanceof LinieError ? error.message : String((error as Error)?.stack ?? error);
    process.stderr.write(`${text.split('\n').map(printable).join('\n')}\n`);
    process.exitCode = 2;
  }
}
