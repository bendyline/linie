import { FixedTexts, endOfQuote, endOfRegex } from './fixed-text.ts';

/** A regular expression as it is written in JavaScript or TypeScript. */
export interface RegexLiteral {
  pattern: string;
  flags: string;
  /** Where it starts in the file. */
  offset: number;
  /** Whether a part of it is not known, and a letter stands for it. */
  hasGap: boolean;
}

/** A call of a method, such as `text.replace(`. */
export interface MethodCall {
  name: string;
  /** Where the dot before the name stands. */
  dot: number;
  /** Where the first argument starts. */
  argument: number;
}

/** What a source text in JavaScript or TypeScript holds, outside of comments and quoted texts. */
export interface Code {
  regexes: RegexLiteral[];
  calls: MethodCall[];
  texts: FixedTexts;
}

/** After one of these words a slash starts a pattern. After any other name it divides. */
const BEFORE_A_VALUE = new Set(
  'await case delete do else extends in instanceof new of return throw typeof void yield'.split(
    ' ',
  ),
);
const NAME = /[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/uy;
const NUMBER = /\.?\d[\w.]*/y;
const FLAGS = /[a-z]*/y;
const OPENS_CALL = /\s*\(/y;
/** Far more than people nest templates. */
const MAX_NESTED = 500;

export const findRegexes = (text: string): RegexLiteral[] => readCode(text).regexes;

/**
 * Finds the regular expressions in a source text, and the calls of methods. An expression is `/…/`, or
 * `new RegExp(…)` with a text that is fixed or put together from parts that mostly are. It is no parser, so it can miss one where only the grammar tells
 * a pattern from a division, such as after `if (…)`.
 */
export function readCode(text: string): Code {
  const found: RegexLiteral[] = [];
  /** For every open `${`, how many braces are open in it. */
  const templates: number[] = [];
  /** Whether a value has just ended, so that a slash divides it. */
  let isAfterValue = false;
  /** Where `RegExp` stands, if that is the text just read. */
  let constructorAt: number | null = null;
  const constructed: { offset: number; argument: number }[] = [];
  const calls: MethodCall[] = [];
  const texts = new FixedTexts(text);
  /** Up to here is a line where a slash opened a pattern that nothing closes. Looking once is enough. */
  let noneBefore = 0;
  let at = 0;

  const match = (pattern: RegExp, from: number) => {
    pattern.lastIndex = from;
    return pattern.exec(text);
  };
  /** Reads on in a template until it ends or `${` opens. */
  const endOfTemplate = (start: number): { end: number; isWhole: boolean } => {
    for (let i = start; i < text.length; i++) {
      if (text[i] === '\\') i += 1;
      else if (text[i] === '`') return { end: i + 1, isWhole: true };
      else if (text[i] === '$' && text[i + 1] === '{') {
        if (templates.length < MAX_NESTED) templates.push(0);
        return { end: i + 2, isWhole: false };
      }
    }
    return { end: text.length, isWhole: false };
  };
  while (at < text.length) {
    const char = text[at] as string;
    if (/\s/.test(char)) {
      at += 1;
      continue;
    }
    if (char === '/' && text[at + 1] === '/') {
      const end = text.indexOf('\n', at);
      at = end === -1 ? text.length : end;
      continue;
    }
    if (char === '/' && text[at + 1] === '*') {
      const end = text.indexOf('*/', at + 2);
      at = end === -1 ? text.length : end + 2;
      continue;
    }
    const calledAt = constructorAt;
    constructorAt = null;
    if (char === '"' || char === "'") {
      at = endOfQuote(text, at);
      isAfterValue = true;
      continue;
    }
    if (char === '`') {
      const { end, isWhole } = endOfTemplate(at + 1);
      at = end;
      isAfterValue = isWhole;
      continue;
    }
    if (char === '/') {
      if (isAfterValue || at < noneBefore) {
        at += 1;
        isAfterValue = false;
        continue;
      }
      const { end, isClosed } = endOfRegex(text, at);
      if (!isClosed) {
        noneBefore = end;
        continue;
      }
      const flags = match(FLAGS, end)?.[0] ?? '';
      found.push({ pattern: text.slice(at + 1, end - 1), flags, offset: at, hasGap: false });
      at = end + flags.length;
      isAfterValue = true;
      continue;
    }
    const name = match(NAME, at)?.[0];
    if (name) {
      isAfterValue = text[at - 1] === '.' || !BEFORE_A_VALUE.has(name);
      if (name === 'RegExp') constructorAt = at;
      const start = at;
      at += name.length;
      if (text[start - 1] === '.') {
        const opened = match(OPENS_CALL, at)?.[0];
        if (opened) calls.push({ name, dot: start - 1, argument: at + opened.length });
      }
      if (name === 'const' || name === 'let' || name === 'var') texts.declare(at);
      continue;
    }
    const number = match(NUMBER, at)?.[0];
    if (number) {
      isAfterValue = true;
      at += number.length;
      continue;
    }
    at += 1;
    const open = templates.length - 1;
    if (char === '{' && open >= 0) templates[open] = (templates[open] as number) + 1;
    if (char === '}' && open >= 0) {
      if (templates[open] === 0) {
        // The rest of the template follows.
        templates.pop();
        const { end, isWhole } = endOfTemplate(at);
        at = end;
        isAfterValue = isWhole;
        continue;
      }
      templates[open] = (templates[open] as number) - 1;
    }
    if (char === '(' && calledAt !== null) constructed.push({ offset: calledAt, argument: at });
    isAfterValue = char === ')' || char === ']' || char === '}';
  }
  for (const { offset, argument } of constructed) {
    const pattern = texts.read(argument);
    // A pattern that is copied was found where it is written.
    if (!pattern || !('text' in pattern.value)) continue;
    const flags = text[pattern.end] === ',' ? texts.read(pattern.end + 1)?.value : undefined;
    const isKnown = flags && 'text' in flags && !flags.hasGap && /^[a-z]{0,8}$/.test(flags.text);
    const { text: whole, hasGap } = pattern.value;
    found.push({ pattern: whole, flags: isKnown ? flags.text : '', offset, hasGap });
  }
  return { regexes: found.sort((a, b) => a.offset - b.offset), calls, texts };
}
