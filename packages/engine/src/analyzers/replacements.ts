import type { Budget } from './regex-graph.ts';
import type { Code, MethodCall } from './regex-literals.ts';
import { Matcher } from './regex-matcher.ts';
import { type RegexNode, parseRegex } from './regex-syntax.ts';

/**
 * Works out what calls such as `text.replace(/</g, '&lt;').replace(/>/g, '&gt;')` make of a text,
 * without running anything from the file.
 */

/** One call: what it looks for and what it puts there. */
export interface Replacement {
  /** What it looks for, as the file has it. */
  wanted: string;
  find: { text: string } | { node: RegexNode; isSticky: boolean };
  to: string;
  /** Whether it goes on after the first match. */
  isGlobal: boolean;
}

/** Calls in a row, each on what the one before returns. */
export interface Chain {
  steps: Replacement[];
  /** The dots before each call. */
  dots: number[];
}

/** What `apply` does not put in: a part by its name, the text around it, and groups from 10 on. */
const HAS_OTHER_PARTS = /\$(?:[<`']|\d\d)/;

const MAX_CALLS = 30;
const MAX_RESULT = 2_000;

/** The chains of `replace` and `replaceAll` in a file. Those with a part that is not fixed are left out. */
export function chainsOf({ calls, texts }: Code, source: string): Chain[] {
  const chains: Chain[] = [];
  /** Which chain goes on with a call at this dot. Null for one that has a part that is not known. */
  const goesOnAt = new Map<number, Chain | null>();
  for (const call of calls) {
    if (call.name !== 'replace' && call.name !== 'replaceAll') continue;
    const read = readCall(call, texts, source);
    const before = goesOnAt.get(call.dot);
    if (!read?.step || before === null) {
      if (before) chains.splice(chains.indexOf(before), 1);
      if (read) goesOnAt.set(read.end, null);
      continue;
    }
    const chain = before ?? { steps: [], dots: [] };
    if (!before) chains.push(chain);
    chain.steps.push(read.step);
    chain.dots.push(call.dot);
    goesOnAt.set(read.end, chain);
  }
  return chains.filter(({ steps }) => steps.length <= MAX_CALLS);
}

/** What a call does, if that is fixed, and the place after it. Null when that is not known either. */
function readCall(
  { name, argument }: MethodCall,
  texts: Code['texts'],
  source: string,
): { step: Replacement | null; end: number } | null {
  const pattern = texts.read(argument);
  if (!pattern || source[pattern.end] !== ',') return null;
  const to = texts.read(pattern.end + 1);
  if (!to) return null;
  // Some leave a comma after the last argument.
  const close = source[to.end] === ',' ? texts.skipGap(to.end + 1) : to.end;
  if (source[close] !== ')') return null;
  const end = texts.skipGap(close + 1);
  const { value } = pattern;
  if (value.hasGap || to.value.hasGap || !('text' in to.value)) return { step: null, end };
  if (HAS_OTHER_PARTS.test(to.value.text)) return { step: null, end };
  if ('text' in value) {
    const isGlobal = name === 'replaceAll';
    const find = { text: value.text };
    return { step: { wanted: value.text, find, to: to.value.text, isGlobal }, end };
  }
  const node = parseRegex(value.pattern, value.flags);
  if (!node) return { step: null, end };
  const find = { node, isSticky: value.flags.includes('y') };
  const isGlobal = value.flags.includes('g');
  return { step: { wanted: value.pattern, find, to: to.value.text, isGlobal }, end };
}

/** What a chain makes of a text. */
export function replaceIn(text: string, steps: readonly Replacement[], budget: Budget): string {
  return steps.reduce((before, step) => apply(before, step, budget).slice(0, MAX_RESULT), text);
}

function apply(text: string, { find, to, isGlobal }: Replacement, budget: Budget): string {
  const chars = [...text];
  const points = chars.map((char) => char.codePointAt(0) as number);
  const matcher =
    'node' in find
      ? new Matcher(points, budget.left, { isSearch: !find.isSticky, isInPlace: false })
      : null;
  let result = '';
  let at = 0;
  while (at <= chars.length && result.length <= MAX_RESULT) {
    budget.spend(chars.length + 1);
    let match: readonly (readonly [number, number] | undefined)[] | null;
    if ('node' in find) match = matcher?.find(find.node, at, budget) ?? null;
    else {
      const rest = chars.slice(at).join('').indexOf(find.text);
      const start = at + rest;
      match = rest === -1 ? null : [[start, start + find.text.length]];
    }
    const whole = match?.[0];
    if (!match || !whole) break;
    const part = (index: number) => chars.slice(...(match?.[index] ?? [0, 0])).join('');
    result += chars.slice(at, whole[0]).join('');
    result += to.replace(/\$(?:([$&])|(\d))/g, (all, sign, group) => {
      if (sign) return sign === '$' ? '$' : part(0);
      return Number(group) > 0 && 'node' in find ? part(Number(group)) : all;
    });
    // After a match of nothing, the next character stays as it is.
    if (whole[1] === whole[0]) result += chars[whole[1]] ?? '';
    at = whole[1] === whole[0] ? whole[1] + 1 : whole[1];
    if (!isGlobal) break;
  }
  return result + chars.slice(at).join('');
}
