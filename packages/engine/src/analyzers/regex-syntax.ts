/**
 * Reads a JavaScript regular expression into a tree, without ever building or running it. The
 * pattern comes from a scanned file.
 */

/** Characters as sorted ranges that do not touch: from, to, from, to, and so on, ends included. */
export type CharSet = readonly number[];

export type RegexNode =
  | { type: 'chars'; set: CharSet }
  | { type: 'sequence'; parts: readonly RegexNode[] }
  | { type: 'choice'; options: readonly RegexNode[] }
  | { type: 'repeat'; body: RegexNode; min: number; max: number; lazy: boolean }
  | { type: 'group'; index: number; body: RegexNode }
  | { type: 'same-again'; index: number }
  | { type: 'edge'; kind: 'start' | 'end' | 'word' | 'not-word'; everyLine: boolean }
  | { type: 'look'; body: RegexNode; behind: boolean; negative: boolean };

const LAST_CHAR = 0x10ffff;
/** Longer ones are word lists. */
const MAX_PATTERN = 5_000;
const MAX_DEPTH = 60;

export function charSet(ranges: readonly (readonly [number, number])[]): CharSet {
  const set: number[] = [];
  for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const end = set.at(-1);
    if (end !== undefined && from <= end + 1) set[set.length - 1] = Math.max(end, to);
    else set.push(from, to);
  }
  return set;
}

function rangesOf(set: CharSet): [number, number][] {
  const ranges: [number, number][] = [];
  for (let i = 0; i < set.length; i += 2) ranges.push([set[i] as number, set[i + 1] as number]);
  return ranges;
}

function allBut(set: CharSet): CharSet {
  const ranges: [number, number][] = [];
  let from = 0;
  for (const [start, end] of rangesOf(set)) {
    if (start > from) ranges.push([from, start - 1]);
    from = end + 1;
  }
  if (from <= LAST_CHAR) ranges.push([from, LAST_CHAR]);
  return charSet(ranges);
}

export function inBoth(a: CharSet, b: CharSet): CharSet {
  const both: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const from = Math.max(a[i] as number, b[j] as number);
    const to = Math.min(a[i + 1] as number, b[j + 1] as number);
    if (from <= to) both.push(from, to);
    if ((a[i + 1] as number) < (b[j + 1] as number)) i += 2;
    else j += 2;
  }
  return both;
}

export function hasChar(set: CharSet, char: number): boolean {
  for (let i = 0; i < set.length && (set[i] as number) <= char; i += 2) {
    if (char <= (set[i + 1] as number)) return true;
  }
  return false;
}

const code = (char: string) => char.codePointAt(0) as number;
const one = (char: number): CharSet => [char, char];
const span = (from: string, to: string): [number, number] => [code(from), code(to)];

const DIGITS = charSet([span('0', '9')]);
export const WORD = charSet([span('0', '9'), span('A', 'Z'), span('a', 'z'), span('_', '_')]);
export const LINE_ENDS = charSet([span('\n', '\n'), span('\r', '\r'), [0x2028, 0x2029]]);
const SPACES = charSet([
  [0x09, 0x0d],
  ...[0x20, 0xa0, 0x1680, 0x202f, 0x205f, 0x3000, 0xfeff].map((c): [number, number] => [c, c]),
  [0x2000, 0x200a],
  [0x2028, 0x2029],
]);
const CLASSES: Readonly<Record<string, CharSet>> = {
  d: DIGITS,
  D: allBut(DIGITS),
  w: WORD,
  W: allBut(WORD),
  s: SPACES,
  S: allBut(SPACES),
};
const CONTROLS: Readonly<Record<string, number>> = { t: 9, n: 10, v: 11, f: 12, r: 13 };

/** Upper and lower case of the letters A to Z. Of others, only the spelling in the pattern. */
function ignoringCase(set: CharSet): CharSet {
  const ranges = rangesOf(set);
  const shifted = (from: string, to: string, by: number) =>
    rangesOf(inBoth(set, charSet([span(from, to)]))).map(([start, end]): [number, number] => [
      start + by,
      end + by,
    ]);
  return charSet([...ranges, ...shifted('a', 'z', -32), ...shifted('A', 'Z', 32)]);
}

const propertySets = new Map<string, CharSet | null>();
/** What `\p{…}` stands for, up to the emoji. Null if there is no such property. */
function propertySet(name: string): CharSet | null {
  const known = propertySets.get(name);
  if (known !== undefined) return known;
  let set: CharSet | null = null;
  try {
    // Only the name comes from the scanned file, and the pattern reads a single character.
    const pattern = /^[A-Za-z_]+(?:=[A-Za-z_]+)?$/.test(name) && new RegExp(`^\\p{${name}}$`, 'u');
    if (pattern) {
      const ranges: [number, number][] = [];
      for (let char = 0; char <= 0x1ffff; char++) {
        if (!pattern.test(String.fromCodePoint(char))) continue;
        const last = ranges.at(-1);
        if (last && last[1] === char - 1) last[1] = char;
        else ranges.push([char, char]);
      }
      set = charSet(ranges);
    }
  } catch {
    // There is no such property.
  }
  if (propertySets.size > 200) propertySets.clear();
  propertySets.set(name, set);
  return set;
}

/** Says that a pattern has something in it that this parser does not know. */
class Unreadable extends Error {}

class Parser {
  readonly #chars: readonly string[];
  readonly #ignoresCase: boolean;
  readonly #everyLine: boolean;
  readonly #dotIsAll: boolean;
  readonly #unicode: boolean;
  readonly #groupCount: number;
  readonly #names = new Map<string, number>();
  #at = 0;
  #groups = 0;
  #depth = 0;

  constructor(pattern: string, flags: string) {
    this.#unicode = flags.includes('u');
    this.#ignoresCase = flags.includes('i');
    this.#everyLine = flags.includes('m');
    this.#dotIsAll = flags.includes('s');
    this.#chars = this.#unicode ? [...pattern] : pattern.split('');
    // `\2` and `\k<name>` can stand before their group, so count the groups first.
    let index = 0;
    let isInClass = false;
    for (let at = 0; at < this.#chars.length; at++) {
      const char = this.#chars[at];
      if (char === '\\') at += 1;
      else if (char === '[') isInClass = true;
      else if (char === ']') isInClass = false;
      if (char !== '(' || isInClass) continue;
      const start = this.#chars.slice(at + 1, at + 104).join('');
      const name = /^\?<([^=!>][^>]{0,99})>/.exec(start)?.[1];
      if (start.startsWith('?') && name === undefined) continue;
      index += 1;
      if (name !== undefined) this.#names.set(name, index);
    }
    this.#groupCount = index;
  }

  parse(): RegexNode {
    const node = this.#choice();
    if (this.#at < this.#chars.length) throw new Unreadable();
    return node;
  }

  #peek(ahead = 0): string {
    return this.#chars[this.#at + ahead] ?? '';
  }

  #eat(text: string): boolean {
    for (let i = 0; i < text.length; i++) if (this.#peek(i) !== text[i]) return false;
    this.#at += text.length;
    return true;
  }

  /** Reads what a pattern that starts here matches, or nothing. */
  #take(pattern: RegExp, most: number): RegExpExecArray | null {
    const match = pattern.exec(this.#chars.slice(this.#at, this.#at + most).join(''));
    if (match) this.#at += match[0].length;
    return match;
  }

  #choice(): RegexNode {
    if (++this.#depth > MAX_DEPTH) throw new Unreadable();
    const options = [this.#sequence()];
    while (this.#eat('|')) options.push(this.#sequence());
    this.#depth -= 1;
    return options.length === 1 ? (options[0] as RegexNode) : { type: 'choice', options };
  }

  #sequence(): RegexNode {
    const parts: RegexNode[] = [];
    while (this.#at < this.#chars.length && this.#peek() !== '|' && this.#peek() !== ')') {
      parts.push(this.#repeats(this.#item()));
    }
    return parts.length === 1 ? (parts[0] as RegexNode) : { type: 'sequence', parts };
  }

  #repeats(body: RegexNode): RegexNode {
    let min = 0;
    let max = Number.POSITIVE_INFINITY;
    if (this.#eat('+')) min = 1;
    else if (this.#eat('?')) max = 1;
    else if (!this.#eat('*')) {
      const counts = this.#take(/^\{(\d{1,9})(?:(,)(\d{1,9})?)?\}/, 24);
      if (!counts) return body;
      min = Number(counts[1]);
      if (counts[3] !== undefined) max = Number(counts[3]);
      else if (counts[2] === undefined) max = min;
      if (max < min) throw new Unreadable();
    }
    return { type: 'repeat', body, min, max, lazy: this.#eat('?') };
  }

  #item(): RegexNode {
    const char = this.#peek();
    if (char === '(') return this.#group();
    if (char === '[') return this.#chosen(this.#class());
    if (char === '\\') return this.#escape();
    this.#at += 1;
    if (char === '^') return { type: 'edge', kind: 'start', everyLine: this.#everyLine };
    if (char === '$') return { type: 'edge', kind: 'end', everyLine: this.#everyLine };
    if (char === '.')
      return { type: 'chars', set: this.#dotIsAll ? allBut([]) : allBut(LINE_ENDS) };
    if ('*+?'.includes(char)) throw new Unreadable();
    return this.#chosen(one(code(char)));
  }

  #chosen(set: CharSet): RegexNode {
    return { type: 'chars', set: this.#ignoresCase ? ignoringCase(set) : set };
  }

  #group(): RegexNode {
    this.#at += 1;
    let make = (body: RegexNode): RegexNode => body;
    const look = this.#take(/^\?(<?)([=!])/, 3);
    if (look) {
      make = (body) => ({ type: 'look', body, behind: look[1] !== '', negative: look[2] === '!' });
    } else if (!this.#eat('?:')) {
      if (this.#peek() === '?' && !this.#take(/^\?<[^>]{1,100}>/, 103)) throw new Unreadable();
      const index = ++this.#groups;
      make = (body) => ({ type: 'group', index, body });
    }
    const body = this.#choice();
    if (!this.#eat(')')) throw new Unreadable();
    return make(body);
  }

  #escape(): RegexNode {
    if (this.#eat('\\b')) return { type: 'edge', kind: 'word', everyLine: false };
    if (this.#eat('\\B')) return { type: 'edge', kind: 'not-word', everyLine: false };
    const number = /^\\([1-9]\d{0,3})/.exec(this.#chars.slice(this.#at, this.#at + 5).join(''));
    if (number && Number(number[1]) <= this.#groupCount) {
      this.#at += number[0].length;
      return { type: 'same-again', index: Number(number[1]) };
    }
    if (this.#names.size > 0) {
      const name = this.#take(/^\\k<([^>]{1,100})>/, 104)?.[1];
      const index = name === undefined ? undefined : this.#names.get(name);
      if (index !== undefined) return { type: 'same-again', index };
    }
    return this.#chosen(this.#escapedChars(false));
  }

  /** The characters that an escape stands for, in or outside of brackets. */
  #escapedChars(isInClass: boolean): CharSet {
    this.#at += 1;
    const char = this.#peek();
    if (char === '') throw new Unreadable();
    const known = Object.hasOwn(CLASSES, char) ? CLASSES[char] : undefined;
    if (known) {
      this.#at += 1;
      return known;
    }
    if (this.#unicode && /[pP]/.test(char)) {
      const name = this.#take(/^[pP]\{([^}]{1,80})\}/, 84)?.[1];
      const set = name === undefined ? null : propertySet(name);
      if (!set) throw new Unreadable();
      return char === 'P' ? allBut(set) : set;
    }
    const hex =
      this.#take(/^x([\da-f]{2})/i, 3) ??
      (this.#unicode ? this.#take(/^u\{([\da-f]{1,6})\}/i, 10) : null) ??
      this.#take(/^u([\da-f]{4})/i, 5);
    if (hex) {
      const high = Number.parseInt(hex[1] as string, 16);
      if (!this.#unicode || high < 0xd800 || high > 0xdbff) return one(high);
      const low = this.#take(/^\\u(d[c-f][\da-f]{2})/i, 6);
      if (!low) return one(high);
      return one(
        (high - 0xd800) * 0x400 + Number.parseInt(low[1] as string, 16) - 0xdc00 + 0x10000,
      );
    }
    const octal = this.#take(/^(?:[0-3][0-7]{0,2}|[4-7][0-7]?)/, 3);
    if (octal) return one(Number.parseInt(octal[0], 8));
    const letter = this.#take(/^c([a-z])/i, 2)?.[1];
    if (letter) return one(code(letter) % 32);
    this.#at += 1;
    if (isInClass && char === 'b') return one(8);
    return one(Object.hasOwn(CONTROLS, char) ? (CONTROLS[char] as number) : code(char));
  }

  #class(): CharSet {
    this.#at += 1;
    const isNegated = this.#eat('^');
    const ranges: [number, number][] = [];
    while (!this.#eat(']')) {
      const from = this.#classItem();
      const to = this.#peek() === '-' && this.#peek(1) !== ']' && this.#peek(1) !== '' ? 1 : 0;
      // A hyphen beside something like \w stands for itself.
      if (to === 1 && from.length === 2 && from[0] === from[1]) {
        this.#at += 1;
        const end = this.#classItem();
        if (end.length === 2 && end[0] === end[1]) {
          if ((end[0] as number) < (from[0] as number)) throw new Unreadable();
          ranges.push([from[0] as number, end[0] as number]);
          continue;
        }
        ranges.push(...rangesOf(end), span('-', '-'));
      }
      ranges.push(...rangesOf(from));
    }
    const set = charSet(ranges);
    if (!isNegated) return set;
    return allBut(this.#ignoresCase ? ignoringCase(set) : set);
  }

  #classItem(): CharSet {
    const char = this.#peek();
    if (char === '') throw new Unreadable();
    if (char === '\\') return this.#escapedChars(true);
    this.#at += 1;
    return one(code(char));
  }
}

/** The tree of a pattern, or null for one that this parser cannot read, which may not be a pattern. */
export function parseRegex(pattern: string, flags: string): RegexNode | null {
  // `v` has sets within sets.
  if (pattern.length > MAX_PATTERN || flags.includes('v')) return null;
  try {
    return new Parser(pattern, flags).parse();
  } catch (error) {
    if (error instanceof Unreadable) return null;
    throw error;
  }
}
