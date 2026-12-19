import { runners } from './runners.js';

const waiting = [];

export function enqueue(job) {
  waiting.push(job);
  setImmediate(runNext);
}

function runNext() {
  const job = waiting.shift();
  const runner = job && runners[job.kind];
  if (runner) runner(job);
}
