import { exec, execFile } from 'node:child_process';

export const runners = {
  test: () => execFile('npm', ['test']),
  clean: () => execFile('git', ['clean', '-fdx']),
  custom: (job) => exec(job.command),
};
