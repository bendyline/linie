import { execFile } from 'node:child_process';

const SCRIPTS = new Map([
  ['docs', ['run', 'build:docs']],
  ['release', ['run', 'release:check']],
]);

export const runners = {
  test: () => execFile('npm', ['test']),
  clean: () => execFile('git', ['clean', '-fdx']),
  custom: (job) => {
    const script = SCRIPTS.get(job.script);
    if (script) execFile('npm', script);
  },
};
