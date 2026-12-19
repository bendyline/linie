import { Worker } from 'node:worker_threads';

/** A line this long is data, and could make a pattern slow. Literal search still looks at it. */
export const MAX_PATTERN_LINE = 2_000;
/** A pattern that takes longer than this would hold up the turn. */
const REGEX_MS = 2_000;

export interface Searchable {
  path: string;
  lines: readonly string[];
}

export interface Matches {
  /** File index and line number, in order, at most `cap` of them. */
  found: [number, number][];
  /** All matching lines. */
  total: number;
}

/** Lines that contain a text, ignoring case unless asked not to. */
export function matchText(
  files: readonly Searchable[],
  text: string,
  caseSensitive: boolean,
  cap: number,
): Matches {
  const wanted = caseSensitive ? text : text.toLowerCase();
  const found: [number, number][] = [];
  let total = 0;
  for (const [index, { lines }] of files.entries()) {
    for (const [at, line] of lines.entries()) {
      if (!(caseSensitive ? line : line.toLowerCase()).includes(wanted)) continue;
      total += 1;
      if (found.length < cap) found.push([index, at + 1]);
    }
  }
  return { found, total };
}

/** Checks a pattern without running it, which cannot take long. */
export function patternError(pattern: string): string | null {
  try {
    new RegExp(pattern);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

/**
 * Lines that match a regular expression a model wrote. Some patterns take
 * forever on some lines, and the lines may be written to make them, so the
 * search runs in a worker that is stopped after two seconds.
 */
export function matchPattern(
  files: readonly Searchable[],
  pattern: string,
  caseSensitive: boolean,
  cap: number,
): Promise<Matches | 'too slow'> {
  const worker = new Worker(SEARCH, {
    eval: true,
    workerData: {
      pattern,
      flags: caseSensitive ? '' : 'i',
      files: files.map(({ lines }) => lines),
      cap,
      longest: MAX_PATTERN_LINE,
    },
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      void worker.terminate();
      resolve('too slow');
    }, REGEX_MS);
    worker.once('message', (matches: Matches) => {
      clearTimeout(timer);
      void worker.terminate();
      resolve(matches);
    });
    worker.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** Linie's own code, which only sees the lines and the pattern. */
const SEARCH = `
const { parentPort, workerData } = require('node:worker_threads');
const { pattern, flags, files, cap, longest } = workerData;
const expression = new RegExp(pattern, flags);
const found = [];
let total = 0;
for (let index = 0; index < files.length; index++) {
  const lines = files[index];
  for (let at = 0; at < lines.length; at++) {
    if (lines[at].length > longest || !expression.test(lines[at])) continue;
    total += 1;
    if (found.length < cap) found.push([index, at + 1]);
  }
}
parentPort.postMessage({ found, total });
`;

/**
 * Whether a path fits a pattern such as `*.py` or `src/*auth*`. `*` stands for
 * any characters, `?` for one. A pattern without a slash is about the name.
 * Never a regular expression, so a path cannot make it slow.
 */
export function fitsPattern(pattern: string, path: string): boolean {
  const wanted = pattern.toLowerCase().replace(/^\.?\//, '');
  const text = (wanted.includes('/') ? path : path.slice(path.lastIndexOf('/') + 1)).toLowerCase();
  let p = 0;
  let t = 0;
  let star = -1;
  let mark = 0;
  while (t < text.length) {
    if (p < wanted.length && (wanted[p] === '?' || wanted[p] === text[t])) {
      p += 1;
      t += 1;
    } else if (p < wanted.length && wanted[p] === '*') {
      star = p;
      p += 1;
      mark = t;
    } else if (star !== -1) {
      p = star + 1;
      mark += 1;
      t = mark;
    } else {
      return false;
    }
  }
  while (wanted[p] === '*') p += 1;
  return p === wanted.length;
}
