import { Budget, Graph, OutOfWork } from './regex-graph.ts';
import type { Code } from './regex-literals.ts';
import {
  type Attack,
  CHOICES,
  MAX_LOOPS,
  ambiguousLoops,
  chooseFrom,
  loopsInRow,
} from './regex-loops.ts';
import { Matcher, type Reading } from './regex-matcher.ts';
import { type RegexNode, parseRegex } from './regex-syntax.ts';
import type { Rule, SourceText } from './source-text.ts';

/**
 * Finds regular expressions that take far too long on some text.
 *
 * The worst take exponential time, so that 40 characters are enough. That needs a loop which can read
 * the same text in two ways, and each further round doubles the ways to try. Others have several
 * loops in a row that read the same character. Three or more take at least the cube of the length,
 * and some thousand characters are enough. Two are so common, and so rarely matter, that they are
 * no finding.
 *
 * It takes two steps. The first looks at the pattern as a graph and finds such loops. The second
 * writes a text for them and counts the steps that a matcher takes on it, as the text grows. So
 * whatever the graph leaves out, such as lookaheads, causes no false alarm.
 *
 * All limits are counts and never times, so that a file gets the same answer on every computer.
 */

const SLOW: Rule = {
  id: 'weakness/slow-regex',
  severity: 'medium',
  confidence: 'medium',
  title: 'A regular expression that a short text can keep busy',
  detail: '',
  cwe: 'CWE-1333',
};
const SLOW_WHEN_LONG: Rule = {
  ...SLOW,
  id: 'weakness/slow-regex-long-text',
  severity: 'low',
  title: 'A regular expression that a long text can keep busy',
};

/** Work for one pattern, in steps of the matcher, which take some 20 ns. */
const MAX_WORK = 4_000_000;
/** Work for one file, so that a file full of patterns cannot stop its other checks. A few seconds. */
const MAX_WORK_IN_FILE = 50_000_000;
/** What it takes to begin with a pattern, and for each of its characters. */
const WORK_TO_START = 1_000;
const WORK_TO_READ = 20;
const MAX_TEXT = 1_000;

/** What to end a text with, so that the match fails there: nothing, or what few patterns read. */
const ENDINGS: readonly (readonly number[])[] = [[], [0], [0x0a], [0x21]];

/** The largest number of rounds that a counted repeat in a pattern asks for, within reason. */
function mostRounds(node: RegexNode): number {
  switch (node.type) {
    case 'repeat':
      return Math.max(node.min <= 20 ? node.min : 1, mostRounds(node.body));
    case 'sequence':
      return Math.max(1, ...node.parts.map(mostRounds));
    case 'choice':
      return Math.max(1, ...node.options.map(mostRounds));
    case 'group':
      return mostRounds(node.body);
    default:
      return 1;
  }
}

export interface SlowText {
  before: string;
  again: string;
  /** How the time grows with the text. */
  growth: 'exponential' | 'cubic';
}

/** Steps of the matcher for one text. */
const MAX_STEPS = 60_000;
/** The least growth for each round that counts, as a logarithm. Two ways round give at least two. */
const LEAST_GROWTH = Math.log(1.5);
const MAX_ROUNDS = 28;
const IN_PLACE: Reading = { isSearch: false, isInPlace: true };

/**
 * Whether each further round multiplies the steps until there are too many. In polynomial time they
 * grow ever more slowly, so the later half of the rounds must have done nearly as much as the first.
 */
function multiplies(
  node: RegexNode,
  textOf: (rounds: number) => number[],
  budget: Budget,
): boolean {
  /** The logarithm of the steps, for one round and up. */
  const steps: number[] = [];
  const growth = (from: number, to: number) =>
    ((steps[to] as number) - (steps[from] as number)) / (to - from);
  const halves = () => {
    const middle = Math.ceil(steps.length / 2) - 1;
    return [growth(0, middle), growth(middle, steps.length - 1)] as const;
  };
  while (steps.length < MAX_ROUNDS) {
    const text = textOf(steps.length + 1);
    if (text.length > MAX_TEXT) return false;
    const count = new Matcher(text, MAX_STEPS, IN_PLACE).count(node, budget);
    if (count === null) {
      if (steps.length < 3) return false;
      const [first, later] = halves();
      return later >= LEAST_GROWTH && later >= first * 0.65;
    }
    steps.push(Math.log(count));
    if (steps.length >= 12 && halves()[1] < LEAST_GROWTH) return false;
  }
  return false;
}

/** Steps for one long text. */
const MAX_STEPS_WHEN_LONG = 600_000;
/** The power of the length that the steps grow with. It nears 3 for a cube as the text gets longer. */
const LEAST_POWER = 2.5;

/** Whether the steps grow with the cube of the length or faster. */
function growsAsCube(
  node: RegexNode,
  textOf: (rounds: number) => number[],
  budget: Budget,
  isSearch: boolean,
): boolean {
  const reading: Reading = { isSearch, isInPlace: false };
  let before = 0;
  let power = 0;
  for (const rounds of [8, 16, 32, 64]) {
    const steps = new Matcher(textOf(rounds), MAX_STEPS_WHEN_LONG, reading).count(node, budget);
    if (steps === null) break;
    const powerBefore = power;
    if (before > 0) power = Math.log2(steps / before);
    if (rounds === 32 && power < 2.2) return false;
    // It drops when a part that shares the text, such as `a{2,30}`, has all that it can take.
    if (power < powerBefore) return false;
    before = steps;
  }
  return power >= LEAST_POWER;
}

/** For a short text, a repeat of a few rounds is as bad as an endless one. For a long one it ends. */
const ENDLESS_FROM = 5;
const ENDLESS_FROM_WHEN_LONG = 1_000;

/** Whether a pattern can hold a loop within a loop, or loops in a row. Most hold neither. */
const hasNestedLoop = (pattern: string) => /\)(?:[*+]|\{\d)/.test(pattern);
const hasLoops = (pattern: string) => (pattern.match(/[*+]|\{\d+,/g)?.length ?? 0) >= 2;

/** A text that a pattern takes far too long on, or null if none was found. */
export function findSlowText(pattern: string, flags: string, budget: Budget): SlowText | null {
  if (!hasNestedLoop(pattern) && !hasLoops(pattern)) return null;
  budget.left -= WORK_TO_START + pattern.length * WORK_TO_READ;
  if (budget.left <= 0) return null;
  const tree = parseRegex(pattern, flags);
  if (!tree) return null;
  const own = new Budget(Math.min(MAX_WORK, budget.left));
  const work = own.left;
  try {
    if (hasNestedLoop(pattern)) {
      const waiting = [tree];
      for (let node = waiting.pop(); node; node = waiting.pop()) {
        const graph = new Graph(node, own, ENDLESS_FROM);
        const found = tryLoops(node, graph, own);
        if (found) return found;
        waiting.push(...graph.inner);
      }
    }
    if (!hasLoops(pattern)) return null;
    const graph = new Graph(tree, own, ENDLESS_FROM_WHEN_LONG);
    return tryRows(tree, graph, own, !flags.includes('y'));
  } catch (error) {
    if (error instanceof OutOfWork) return null;
    throw error;
  } finally {
    budget.left -= work - Math.max(0, own.left);
  }
}

/** The texts to try for a loop, by the number of rounds, until one of them passes the test. */
function firstThat(
  attack: Attack,
  times: number,
  isSlow: (textOf: (rounds: number) => number[]) => boolean,
): Omit<SlowText, 'growth'> | null {
  for (const choice of CHOICES) {
    const before = attack.before.map((set) => chooseFrom(set, choice));
    const once = attack.again.map((set) => chooseFrom(set, choice));
    for (const again of times > 1 ? [once, Array(times).fill(once).flat()] : [once]) {
      for (const ending of ENDINGS) {
        const textOf = (rounds: number) => [
          ...before,
          ...Array<number[]>(rounds).fill(again).flat(),
          ...ending,
        ];
        if (!isSlow(textOf)) continue;
        return { before: String.fromCodePoint(...before), again: String.fromCodePoint(...again) };
      }
    }
  }
  return null;
}

function tryLoops(node: RegexNode, graph: Graph, budget: Budget): SlowText | null {
  const most = mostRounds(node);
  let tried = 0;
  for (const attack of ambiguousLoops(graph, budget)) {
    const found = firstThat(attack, most > 2 ? most : 1, (textOf) =>
      multiplies(node, textOf, budget),
    );
    if (found) return { ...found, growth: 'exponential' };
    if (++tried >= MAX_LOOPS) return null;
  }
  return null;
}

function tryRows(
  node: RegexNode,
  graph: Graph,
  budget: Budget,
  isSearch: boolean,
): SlowText | null {
  for (const attack of loopsInRow(graph, budget).slice(0, MAX_LOOPS)) {
    const found = firstThat(attack, 1, (textOf) => growsAsCube(node, textOf, budget, isSearch));
    if (found) return { ...found, growth: 'cubic' };
  }
  return null;
}

/** Text that can stand in a sentence, whatever is in it. Null when it would be long. */
function shown(text: string): string | null {
  const quoted = JSON.stringify(text).replace(
    /[^ -~]/gu,
    (char) => `\\u{${(char.codePointAt(0) as number).toString(16)}}`,
  );
  return quoted.length <= 42 ? quoted : null;
}

function describe({ before, again, growth }: SlowText): string {
  const start = shown(before);
  const more = shown(again);
  const isShort = growth === 'exponential';
  const text = `text that ${before === '' ? '' : `starts with ${start} and then `}repeats ${more}`;
  const example =
    start && more
      ? ` For example, ${text} ${isShort ? '100' : '10,000'} times, and does not match in the end, can keep it busy for ${isShort ? 'hours' : 'minutes'}.`
      : '';
  const why = isShort
    ? 'It can read the same text in several ways, and tries them all before it gives up. Each repetition multiplies the time.'
    : 'Several parts of it can read the same characters, and it tries every way to share them out before it gives up. Twice the text takes at least eight times as long.';
  return `${why}${example} If the text can come from outside, whoever sends it can stop the program. ${isShort ? 'Rewrite the pattern' : 'Limit the length of the text, or rewrite the pattern'} so that every character can match in one way only.`;
}

/** Look for regular expressions in JavaScript and TypeScript that can take far too long. */
export function checkRegexes(source: SourceText, { regexes }: Code): void {
  const budget = new Budget(MAX_WORK_IN_FILE);
  const known = new Map<string, SlowText | null>();
  for (const { pattern, flags, offset, hasGap } of regexes) {
    if (budget.left <= 0) return;
    const id = `${flags}/${pattern}`;
    let slow = known.get(id);
    if (slow === undefined) {
      slow = findSlowText(pattern, flags, budget);
      known.set(id, slow);
    }
    if (!slow) continue;
    const rule = slow.growth === 'exponential' ? SLOW : SLOW_WHEN_LONG;
    const confidence = hasGap ? 'low' : rule.confidence;
    source.report({ ...rule, confidence, detail: describe(slow) }, offset);
  }
}
