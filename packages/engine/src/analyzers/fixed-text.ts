/**
 * Works out texts that a program puts together from fixed parts, such as `'(?:' + WORD + ')+'`,
 * where `WORD` is declared once in the same file. It reads the source text and never runs it. Where
 * a name or a `${…}` is not fixed, a letter stands for it.
 */

/** A text, or a regular expression, whose `source` is such a text. */
export type Fixed = {
  /** Whether a part is not known, and `UNKNOWN` stands for it. */
  hasGap: boolean;
} & ({ text: string } | { pattern: string; flags: string });

/** Stands for a part that only running the program tells, which is nearly always a word. */
const UNKNOWN = 'x';

/** Longer ones are data. */
const MAX_LENGTH = 10_000;
const MAX_DEPTH = 40;
const MAX_SHOWN = 300;
/** Characters to read in one file, because names can be used again and again. */
const MAX_WORK = 20_000_000;

const NAME = /[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/uy;
const DECLARED = /\s+([\p{ID_Start}$_][\p{ID_Continue}$]*)\s*(?::[^=;\n]{1,80})?=(?![=>])/uy;
const PATH = /(?:\??\.[\p{ID_Start}$_][\p{ID_Continue}$]*)*/uy;
const FLAGS = /[a-z]*/y;
const SPACES = /\s*/y;
/** After one of these the text goes on in a way that this file does not follow. */
const GOES_ON = /[?*\-<>=.[(`|&%/^!~]/;

function matchAt(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(text);
}

/** The end of a quoted text, or of the line if it is not closed there. */
export function endOfQuote(text: string, start: number): number {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i += text.startsWith('\r\n', i + 1) ? 2 : 1;
    else if (text[i] === quote) return i + 1;
    else if (text[i] === '\n') return i;
  }
  return text.length;
}

/** The place after the slash that closes a pattern, or the end of its line when none does. */
export function endOfRegex(text: string, start: number): { end: number; isClosed: boolean } {
  let isInClass = false;
  for (let i = start + 1; i < text.length; i++) {
    const char = text[i];
    if (char === '\n' || char === '\r') return { end: i, isClosed: false };
    if (char === '\\') i += 1;
    else if (char === '[') isInClass = true;
    else if (char === ']') isInClass = false;
    else if (char === '/' && !isInClass) return { end: i + 1, isClosed: true };
  }
  return { end: text.length, isClosed: false };
}

const ESCAPES: Readonly<Record<string, string>> = {
  n: '\n',
  r: '\r',
  t: '\t',
  b: '\b',
  f: '\f',
  v: '\v',
  0: '\0',
};

/** What a quoted text stands for. */
function readQuoted(quoted: string): string {
  return quoted.replace(
    /\\(?:x([\da-f]{2})|u([\da-f]{4})|u\{([\da-f]{1,6})\}|(\r\n|[\s\S]))/gi,
    (whole, short, long, wide, char) => {
      if (char !== undefined) {
        if (/[\r\n]/.test(char)) return '';
        return Object.hasOwn(ESCAPES, char) ? (ESCAPES[char] as string) : char;
      }
      const number = Number.parseInt(short ?? long ?? wide, 16);
      return number > 0x10ffff ? whole : String.fromCodePoint(number);
    },
  );
}

const asText = (value: Fixed) =>
  'text' in value ? value.text : `/${value.pattern}/${value.flags}`;

export class FixedTexts {
  readonly #source: string;
  /** Where the value of each name starts. Null for a name that is declared more than once. */
  readonly #declared = new Map<string, number | null>();
  readonly #known = new Map<string, Fixed | null>();
  #work = MAX_WORK;
  #depth = 0;

  constructor(source: string) {
    this.#source = source;
  }

  /** Notes the name that is declared after `const`, `let` or `var`. */
  declare(at: number): void {
    const match = matchAt(DECLARED, this.#source, at);
    const name = match?.[1];
    if (!match || name === undefined) return;
    this.#declared.set(name, this.#declared.has(name) ? null : at + match[0].length);
  }

  /** The start of what a name is declared as, on up to `MAX_SHOWN` characters. Null for one that is not, or twice. */
  declaration(name: string): string | null {
    const start = this.#declared.get(name) ?? null;
    return start === null ? null : this.#source.slice(start, start + MAX_SHOWN).trimStart();
  }

  /** What an expression stands for, and where it ends. Null when only running the program tells. */
  read(start: number): { value: Fixed; end: number } | null {
    if (this.#depth >= MAX_DEPTH || this.#work <= 0) return null;
    this.#depth += 1;
    const found = this.#sum(start);
    this.#depth -= 1;
    return found;
  }

  /** The place after spaces and comments. */
  skipGap(start: number): number {
    const source = this.#source;
    let at = start;
    while (this.#work > 0) {
      let end = at + (matchAt(SPACES, source, at)?.[0].length ?? 0);
      if (source.startsWith('//', end)) end = source.indexOf('\n', end);
      else if (source.startsWith('/*', end)) end = source.indexOf('*/', end + 2) + 2;
      else return end;
      // A comment that never closes takes the rest of the file.
      if (end < at + 2) end = source.length;
      this.#work -= end - at + 1;
      at = end;
    }
    return at;
  }

  #sum(start: number): { value: Fixed; end: number } | null {
    const first = this.#part(this.skipGap(start));
    if (!first) return null;
    let { value } = first;
    let end = this.skipGap(first.end);
    while (this.#source[end] === '+' && this.#source[end + 1] !== '+') {
      const next = this.#part(this.skipGap(end + 1));
      if (!next) return null;
      value = {
        text: asText(value) + asText(next.value),
        hasGap: value.hasGap || next.value.hasGap,
      };
      if (value.text.length > MAX_LENGTH) return null;
      this.#work -= value.text.length;
      end = this.skipGap(next.end);
    }
    return GOES_ON.test(this.#source[end] ?? '') || this.#source[end] === '+'
      ? null
      : { value, end };
  }

  #part(at: number): { value: Fixed; end: number } | null {
    this.#work -= 10;
    if (this.#work <= 0) return null;
    const source = this.#source;
    const char = source[at];
    if (char === '(') {
      const inner = this.read(at + 1);
      return inner && source[inner.end] === ')' ? { ...inner, end: inner.end + 1 } : null;
    }
    if (char === '"' || char === "'") {
      const end = endOfQuote(source, at);
      this.#work -= end - at;
      if (source[end - 1] !== char || end - at > MAX_LENGTH || end - at < 2) return null;
      return { value: { text: readQuoted(source.slice(at + 1, end - 1)), hasGap: false }, end };
    }
    if (char === '`') return this.#template(at + 1, readQuoted);
    if (source.startsWith('String.raw`', at)) return this.#template(at + 11, (raw) => raw);
    if (char === '/') {
      const { end, isClosed } = endOfRegex(source, at);
      this.#work -= end - at;
      if (!isClosed || end - at > MAX_LENGTH) return null;
      const flags = matchAt(FLAGS, source, end)?.[0] ?? '';
      const pattern = source.slice(at + 1, end - 1);
      return this.#withSource({ pattern, flags, hasGap: false }, end + flags.length);
    }
    const name = matchAt(NAME, source, at)?.[0];
    if (name === undefined) return null;
    const value = this.#named(name);
    if (value) return this.#withSource(value, at + name.length);
    const path = matchAt(PATH, source, at + name.length)?.[0] ?? '';
    return { value: { text: UNKNOWN, hasGap: true }, end: at + name.length + path.length };
  }

  /** Reads on after a pattern, whose `source` is a text. */
  #withSource(value: Fixed, end: number): { value: Fixed; end: number } {
    if (!('pattern' in value) || !/^\.source(?![\w$])/.test(this.#source.slice(end, end + 8))) {
      return { value, end };
    }
    return { value: { text: value.pattern, hasGap: value.hasGap }, end: end + 7 };
  }

  #template(
    start: number,
    readPiece: (piece: string) => string,
  ): { value: Fixed; end: number } | null {
    const source = this.#source;
    let text = '';
    let hasGap = false;
    let piece = start;
    for (let i = start; i < source.length && i - piece <= MAX_LENGTH; i++) {
      this.#work -= 1;
      if (source[i] === '\\') i += 1;
      else if (source[i] === '`') {
        return { value: { text: text + readPiece(source.slice(piece, i)), hasGap }, end: i + 1 };
      } else if (source[i] === '$' && source[i + 1] === '{') {
        const inner = this.read(i + 2);
        const isKnown = inner !== null && source[inner.end] === '}';
        const end = isKnown ? inner.end : this.#endOfHole(i + 2);
        if (end === null) return null;
        text += readPiece(source.slice(piece, i)) + (isKnown ? asText(inner.value) : UNKNOWN);
        hasGap ||= !isKnown || inner.value.hasGap;
        if (text.length > MAX_LENGTH) return null;
        this.#work -= text.length;
        piece = end + 1;
        i = end;
      }
    }
    return null;
  }

  /** Where the brace is that closes `${`. */
  #endOfHole(start: number): number | null {
    const source = this.#source;
    let open = 0;
    for (let i = start; i < source.length && i - start <= MAX_LENGTH; i++) {
      this.#work -= 1;
      const char = source[i];
      if (char === '"' || char === "'") i = endOfQuote(source, i) - 1;
      else if (char === '`') {
        const inner = this.#depth < MAX_DEPTH ? this.#nestedTemplate(i + 1) : null;
        if (inner === null) return null;
        i = inner - 1;
      } else if (char === '{') open += 1;
      else if (char === '}' && open-- === 0) return i;
    }
    return null;
  }

  #nestedTemplate(start: number): number | null {
    this.#depth += 1;
    const found = this.#template(start, (raw) => raw);
    this.#depth -= 1;
    return found?.end ?? null;
  }

  #named(name: string): Fixed | null {
    const known = this.#known.get(name);
    if (known !== undefined) return known;
    const start = this.#declared.get(name) ?? null;
    // Until it is known, a name that is made of itself is nothing fixed.
    this.#known.set(name, null);
    const value = start === null ? null : (this.read(start)?.value ?? null);
    this.#known.set(name, value);
    return value;
  }
}
