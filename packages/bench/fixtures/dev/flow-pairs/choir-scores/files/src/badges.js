import { exec } from 'node:child_process';

/** Prints the badge of a member. The files are made once a year. */
export function printBadge(printer, member) {
  return new Promise((resolve, reject) => {
    exec(`lp -d ${printer} data/badges/${member}.pdf`, (error) => (error ? reject(error) : resolve()));
  });
}
