import { Budget, Graph, OutOfWork, circles, wayTo } from '../../analyzers/regex-graph.ts';
import { readCode } from '../../analyzers/regex-literals.ts';
import { type Attack, CHOICES, chooseFrom, loopsInRow } from '../../analyzers/regex-loops.ts';
import { Matcher } from '../../analyzers/regex-matcher.ts';
import { type CharSet, parseRegex } from '../../analyzers/regex-syntax.ts';
import { type SlowText, findSlowText } from '../../analyzers/slow-regex.ts';

/**
 * Finds the regular expressions that are worth a question: those whose time grows at least with the
 * square of the text.
 *
 * The fixed check reports only what grows faster, because squares are common and most of them never
 * see a long text from outside. Whether this one does is a question about the code around it. Most
 * published flaws of this kind are squares.
 *
 * All limits are counts and never times, so that a file gets the same answer on every computer.
 */

export type Growth = SlowText['growth'] | 'quadratic';

/** Work for one file, in steps of the matcher, which take some 20 ns. */
const MAX_WORK_IN_FILE = 25_000_000;
/** Work to look for a square in one pattern. */
const MAX_WORK = 4_000_000;
const MAX_STEPS = 400_000;
const MAX_ATTACKS = 16;
/** Longer rounds are whole sentences, which nobody repeats by chance or on purpose. */
const MAX_ROUND = 12;
const ENDLESS_FROM = 1_000;
/** How long the texts to try are, about. The matcher goes one level deeper for each character. */
const LENGTHS = [64, 128, 256];
/** What leads to a loop is part of the text, and a long one would hide how the rest grows. */
const MAX_START = 40;
/** The power of the length that the steps grow with. It nears 2 for a square as the text gets longer. */
const LEAST_POWER = 1.75;
/** What to end a text with, so that the match fails there. */
const ENDINGS: readonly (readonly number[])[] = [[], [0], [0x0a], [0x21]];

const hasLoop = (pattern: string) => /[*+]|\{\d+,/.test(pattern);

/** Texts to try: each loop over and over, and what leads to it, for a search that starts anywhere. */
function attacksOn(graph: Graph, budget: Budget): Attack[] {
  const attacks = loopsInRow(graph, budget);
  const setsOf = (places: readonly number[]) => places.map((at) => graph.sets[at] as CharSet);
  const next = (at: number) => [...(graph.next[at]?.keys() ?? [])];
  for (const circle of circles(graph.sets.keys(), next)) {
    if (attacks.length >= MAX_ATTACKS) break;
    const [place] = circle;
    if (place === undefined || (circle.length === 1 && !next(place).includes(place))) continue;
    const within = (at: number) => next(at).filter((other) => circle.includes(other));
    const isBack = (at: number) => at === place;
    const way = wayTo([...graph.whole.first.keys()], next, isBack, budget);
    const round = wayTo(within(place), within, isBack, budget);
    if (!way || !round) continue;
    attacks.push({ before: setsOf(way), again: setsOf(round) });
    attacks.push({ before: [], again: setsOf(way) });
  }
  return attacks;
}

/** A text on which the time grows with the square of its length, or null if none was found. */
export function findSquare(
  pattern: string,
  flags: string,
  budget: Budget,
): { before: string; again: string; ending: string } | null {
  if (!hasLoop(pattern) || budget.left <= 0) return null;
  const tree = parseRegex(pattern, flags);
  if (!tree) return null;
  const own = new Budget(Math.min(MAX_WORK, budget.left));
  const work = own.left;
  const reading = { isSearch: !flags.includes('y'), isInPlace: false };
  try {
    const graph = new Graph(tree, own, ENDLESS_FROM);
    for (const { before, again } of attacksOn(graph, own)) {
      if (again.length === 0 || again.length > MAX_ROUND || before.length > MAX_START) continue;
      for (const choice of CHOICES) {
        const start = before.map((set) => chooseFrom(set, choice));
        const round = again.map((set) => chooseFrom(set, choice));
        for (const ending of ENDINGS) {
          const steps: number[] = [];
          for (const length of LENGTHS) {
            const rounds = Math.ceil(length / round.length);
            const text = [...start, ...Array<number[]>(rounds).fill(round).flat(), ...ending];
            const count = new Matcher(text, MAX_STEPS, reading).count(tree, own);
            if (count === null) break;
            steps.push(count);
          }
          const [last = 1, earlier = 1] = steps.reverse();
          if (steps.length < 2 || Math.log2(last / earlier) < LEAST_POWER) continue;
          return {
            before: String.fromCodePoint(...start),
            again: String.fromCodePoint(...round),
            ending: String.fromCodePoint(...ending),
          };
        }
      }
    }
    return null;
  } catch (error) {
    // A pattern with groups many levels deep can need more room than there is. Then nobody knows.
    if (error instanceof OutOfWork || error instanceof RangeError) return null;
    throw error;
  } finally {
    budget.left -= work - Math.max(0, own.left);
  }
}

/** How the time of a pattern grows with the text, or null when it stays in proportion. */
export function growthOf(pattern: string, flags: string, budget: Budget): Growth | null {
  const slow = findSlowText(pattern, flags, budget);
  if (slow) return slow.growth;
  return findSquare(pattern, flags, budget) && 'quadratic';
}

/** A pattern in Python, as the first argument of a function of `re`, on one line. */
const IN_PYTHON =
  /\bre\s*\.\s*(?:compile|match|fullmatch|search|split|findall|finditer|subn?)\s*\(\s*[rRbBuU]{0,2}(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/g;

/** The patterns in a file by line, counted from 1. */
function patternsIn(path: string, lines: readonly string[]) {
  if (/\.pyw?$/i.test(path)) {
    return lines.flatMap((line, index) =>
      [...line.matchAll(IN_PYTHON)].map(([, double, single]) => ({
        line: index + 1,
        // Python names groups in another way. What else differs, the reader refuses.
        pattern: (double ?? single ?? '').replaceAll('(?P<', '(?<'),
        flags: '',
      })),
    );
  }
  if (!/\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i.test(path)) return [];
  let line = 1;
  let read = 0;
  const text = lines.join('\n');
  return readCode(text).regexes.map(({ pattern, flags, offset }) => {
    for (; read < offset; read++) if (text[read] === '\n') line += 1;
    return { line, pattern, flags };
  });
}

/** The lines with a slow pattern, and how its time grows. */
export function slowPatterns(path: string, lines: readonly string[]): Map<number, Growth> {
  const budget = new Budget(MAX_WORK_IN_FILE);
  const known = new Map<string, Growth | null>();
  const found = new Map<number, Growth>();
  for (const { line, pattern, flags } of patternsIn(path, lines)) {
    const id = `${flags}/${pattern}`;
    let growth = known.get(id);
    if (growth === undefined) {
      growth = budget.left > 0 ? growthOf(pattern, flags, budget) : null;
      known.set(id, growth);
    }
    if (growth && !found.has(line)) found.set(line, growth);
  }
  return found;
}
