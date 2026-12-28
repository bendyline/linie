import { decode } from './analyzers/analyze-content.ts';
import { isDocument } from './analyzers/document.ts';

/** How often each line may be looked at. More happens only in a file that was made to be slow. */
const MAX_LOOKS = 8;

interface Gap {
  from: number;
  to: number;
  start: number;
  end: number;
}

/** The lines of a file without indentation, or null when it is not text. */
export function linesOf(content: Buffer | null): string[] | null {
  // The findings of a document name lines of the text in it, and these are others.
  const text = content && !isDocument(content) ? decode(content) : null;
  return text?.split('\n').map((line) => line.trim()) ?? null;
}

/**
 * Which lines a change left in place, as a comparison for people shows them: for each line of
 * `after`, the line of `before` that it was. Numbers are 1-based. What it cannot match, it leaves
 * out, so a line counts as new rather than as old when that is not clear.
 */
export function keptLines(
  before: readonly string[],
  after: readonly string[],
): ReadonlyMap<number, number> {
  const kept = new Map<number, number>();
  let looks = MAX_LOOKS * (before.length + after.length);
  const gaps: Gap[] = [{ from: 0, to: before.length, start: 0, end: after.length }];
  for (let gap = gaps.pop(); gap; gap = gaps.pop()) {
    let { from, to, start, end } = gap;
    while (from < to && start < end && before[from] === after[start]) kept.set(++start, ++from);
    while (from < to && start < end && before[to - 1] === after[end - 1]) kept.set(end--, to--);
    if (from === to || start === end) continue;
    looks -= to - from + end - start;
    if (looks < 0) break;
    // Lines that are there once on each side can only be each other. They split what is left.
    for (const [was, is] of inOrder(uniquePairs(before, after, { from, to, start, end }))) {
      kept.set(is + 1, was + 1);
      gaps.push({ from, to: was, start, end: is });
      from = was + 1;
      start = is + 1;
    }
    // Without any, there is nothing to go by, and the same gap would come again.
    if (from !== gap.from || start !== gap.start) gaps.push({ from, to, start, end });
  }
  return kept;
}

type Pair = readonly [was: number, is: number];

/** Lines that both sides of a gap have exactly once, in the order of `before`. */
function uniquePairs(
  before: readonly string[],
  after: readonly string[],
  { from, to, start, end }: Gap,
): Pair[] {
  const places = (lines: readonly string[], first: number, last: number) => {
    const found = new Map<string, number | null>();
    for (let at = first; at < last; at++) {
      const line = lines[at] as string;
      found.set(line, found.has(line) ? null : at);
    }
    return found;
  };
  const others = places(after, start, end);
  return [...places(before, from, to)].flatMap(([line, was]) => {
    const is = others.get(line);
    return was === null || is === null || is === undefined ? [] : [[was, is] as const];
  });
}

/** The most pairs that do not cross. The rest moved. */
function inOrder(pairs: readonly Pair[]): Pair[] {
  /** For each length, the pair with the lowest end that a row of this length can have. */
  const ends: number[] = [];
  const previous: (number | undefined)[] = [];
  for (const [index, [, is]] of pairs.entries()) {
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((pairs[ends[middle] as number] as Pair)[1] < is) low = middle + 1;
      else high = middle;
    }
    previous.push(ends[low - 1]);
    ends[low] = index;
  }
  const row: Pair[] = [];
  for (let at = ends.at(-1); at !== undefined; at = previous[at]) row.push(pairs[at] as Pair);
  return row.reverse();
}
