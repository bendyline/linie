import { Budget, OutOfWork } from './regex-graph.ts';
import type { Code, MethodCall } from './regex-literals.ts';
import { Matcher } from './regex-matcher.ts';
import { parseRegex } from './regex-syntax.ts';
import { type Chain, chainsOf, replaceIn } from './replacements.ts';
import type { Rule, SourceText } from './source-text.ts';

/**
 * Finds checks of text from outside that are easy to get around, in JavaScript and TypeScript. Where
 * the code says enough, each is tried on a text that should not get past it, and the finding shows
 * that text. Nothing from the file runs: `replacements.ts` and `regex-matcher.ts` work it out.
 */

const PATH_START: Rule = {
  id: 'weakness/path-start',
  severity: 'medium',
  confidence: 'medium',
  title: 'Compares only how a path starts',
  detail:
    'A folder beside the right one can start with the same letters: “/data/app-secret” starts with “/data/app”. Add a separator to the end of the folder before comparing.',
  cwe: 'CWE-22',
};
const ESCAPING: Rule = {
  id: 'weakness/incomplete-escaping',
  severity: 'medium',
  // It is right about the text that comes out. Whether that does harm, it cannot see.
  confidence: 'low',
  title: 'Escapes text, but not all of it',
  detail: '',
  cwe: 'CWE-116',
};
const UNDONE_TWICE: Rule = {
  ...ESCAPING,
  severity: 'low',
  title: 'Undoes escaping twice',
  detail:
    'The text &amp;lt; comes out as <, though it stands for &lt;. So text that was made safe can become a tag again. Replace &amp; last.',
  cwe: 'CWE-174',
};
const REMOVED_ONCE: Rule = {
  id: 'weakness/removed-once',
  severity: 'medium',
  confidence: 'medium',
  title: 'Removes dangerous text, but some can stay',
  detail: '',
  cwe: 'CWE-182',
};
const ADDRESS_PART: Rule = {
  id: 'weakness/address-part',
  severity: 'medium',
  confidence: 'medium',
  title: 'Checks only a part of an address',
  detail: '',
  cwe: 'CWE-20',
};
const SCRIPT_ADDRESS: Rule = {
  id: 'weakness/script-address',
  severity: 'medium',
  confidence: 'medium',
  title: 'Looks for “javascript:” in a way that is easy to get around',
  detail: '',
  cwe: 'CWE-184',
};
const WIDE_RANGE: Rule = {
  id: 'weakness/wide-range',
  severity: 'low',
  confidence: 'high',
  title: 'A range of characters that holds more than letters',
  detail: '',
  cwe: 'CWE-625',
};

/** Steps of the matcher for one file. About a second. */
const MAX_WORK = 10_000_000;
/** How much of a line to look at around a call. Enough for its text and what is done with it. */
const BEFORE = 160;
const AFTER = 400;

/** Where to look for how the same names are used. */
const NEARBY = 800;

const quoted = (text: string) => JSON.stringify(text);

export function checkGuards(source: SourceText, code: Code): void {
  const budget = new Budget(MAX_WORK);
  const { text } = source;
  try {
    for (const call of code.calls) {
      checkPathStart(source, code, call);
      checkAddress(source, code, call);
    }
    for (const { pattern, flags, offset, hasGap } of code.regexes) {
      const range = hasGap ? null : wideRange(pattern);
      if (range) source.report({ ...WIDE_RANGE, detail: aboutRange(range) }, offset);
      if (!hasGap) checkScriptPattern(source, pattern, flags, offset, budget);
    }
    for (const chain of chainsOf(code, text)) {
      const found = checkEscaping(chain, text, budget) ?? checkRemoval(chain, text, budget);
      if (!found) continue;
      const step = Math.max(0, stepThatChanges(chain, found.input, budget));
      source.report(found.rule, (chain.dots[step] as number) + 1);
    }
  } catch (error) {
    if (!(error instanceof OutOfWork)) throw error;
  }
}

/** Names, dots, brackets and simple calls at the end of a text. */
const EXPRESSION =
  /(?:[\w$]+(?:\([\w$.\s]{0,40}\))?[?!]?\s*\.\s*)*[\w$]+(?:\([^()\n]{0,80}\)|\[[^[\]\n]{0,40}\])?[?!]?$/;

/** What stands before a dot: its last name, and where all of it starts. */
function receiverOf(text: string, dot: number): { name: string; start: number } {
  const from = Math.max(0, dot - BEFORE);
  const found = EXPRESSION.exec(text.slice(from, dot).trimEnd());
  return found ? { name: lastName(found[0]), start: from + found.index } : { name: '', start: dot };
}
const lastName = (expression: string) =>
  /([\w$]+)(?:\([^()]*\))?[?!]?$/.exec(expression.trimEnd())?.[1] ?? '';

/** Whether what a call finds decides that something is refused. */
function isRefusal(text: string, call: MethodCall, start: number, end: number): boolean {
  if (call.name === 'indexOf') return /^\s*!==?\s*0\b/.test(text.slice(end, end + 20));
  return /!\s*$/.test(text.slice(Math.max(0, start - 5), start));
}

const A_PATH = /path|file|dir|dest|target|resolved|full|abs|real|entry|location/i;
const A_FOLDER =
  /(?:^|[a-z\d_$])(?:root|dir|directory|folder|cwd|home|workspace|base)(?:path|dir|folder)?$/i;
/** What gives a path without a separator at its end. */
const MAKES_PATH =
  /^(?:await\s+)?(?:[\w$]+\s*\.\s*)*(?:resolve|normalize|realpath(?:Sync)?|dirname|cwd|homedir|tmpdir|mkdtemp(?:Sync)?)\s*\(|^__dirname\b/;

/** `full.startsWith(root)` is also true for a folder beside `root` whose name begins the same. */
function checkPathStart(source: SourceText, { texts }: Code, call: MethodCall): void {
  if (call.name !== 'startsWith' && call.name !== 'indexOf') return;
  const { text } = source;
  const after = text.slice(call.argument, call.argument + BEFORE);
  const argument =
    /^\s*((?:[\w$]+[?!]?\s*\.\s*)*[\w$]+(?:\([^()\n]{0,80}\))?)\s*\)/.exec(after) ??
    /^\s*(`[^`\n]*\/[^`\n]*\$\{[^{}`\n]*\}`)\s*\)/.exec(after);
  if (!argument?.[1]) return;
  const receiver = receiverOf(text, call.dot);
  if (!A_PATH.test(receiver.name)) return;
  const end = call.argument + argument[0].length;
  const compares =
    call.name === 'startsWith' || /^\s*[!=]==?\s*0\b/.test(text.slice(end, end + 20));
  if (!compares) return;
  // It may look at the character that follows, now or in the next lines.
  const rest = text.slice(end, end + AFTER);
  const statement = /^[^;{}\n]*/.exec(rest)?.[0] ?? '';
  if (/charAt|charCodeAt|substr|['"`][\\/]{1,2}['"`]/.test(statement)) return;
  if (/\bsep\b|separator|\[\s*(?:len|[\w$.]{1,60}\.length)\s*\]/i.test(rest)) return;

  const isTemplate = argument[1].startsWith('`');
  const name = lastName(argument[1]);
  const declared = isTemplate ? null : texts.declaration(argument[1]);
  if (declared !== null && endsInSeparator(declared)) return;
  // Whoever writes `${folder}${file}` has a separator at the end of the folder.
  const nearby = text.slice(Math.max(0, call.dot - NEARBY), end + NEARBY);
  if (!isTemplate && nearby.includes(`\${${argument[1]}}\${`)) return;
  const isKnown = MAKES_PATH.test(declared ?? argument[1]);
  const isRefused = isRefusal(text, call, receiver.start, end);
  if (!isKnown && !isTemplate && !(isRefused && (A_FOLDER.test(name) || name === 'path'))) return;
  const confidence = isKnown && isRefused ? 'medium' : 'low';
  source.report({ ...PATH_START, confidence }, call.dot + 1);
}

/** Whether a declaration puts a separator last, such as `resolve(root) + sep` or `${root}/`. */
function endsInSeparator(declared: string): boolean {
  const statement = /^[^;]*(?=;)/.exec(declared)?.[0] ?? /^[^\n]*/.exec(declared)?.[0] ?? '';
  return /(?:\bsep|[\\/]['"`]|\bsep\s*\}`)[\s),]*$/.test(statement);
}

const HOST = '(?:[a-z0-9-]+\\.)+(?:com|net|org|edu|gov|io|dev)(?::\\d+)?';
const PART_OF_ADDRESS = new RegExp(`^(?:[a-z]*:?//)?\\.?${HOST}/?$`, 'i');
const START_OF_ADDRESS = /^https?:\/\/(?:[a-z0-9-]+\.)+[a-z]+(?::\d+)?$/i;
const END_OF_HOST = new RegExp(`^${HOST}$`, 'i');
const AN_ADDRESS =
  /url|uri|href|host|origin|domain|link|src|location|refer|address|endpoint|redirect|mail/i;
const A_LIST = /(?:hosts|domains|origins|urls|uris|links|list|set|addresses|emails|names)$/i;
const NORMALIZES = /new URL\(|\.protocol\b|\\x00|\\u0000|\\0|\\s|\\W|\[\^/;

function checkAddress(source: SourceText, { texts }: Code, call: MethodCall): void {
  if (!['includes', 'indexOf', 'startsWith', 'endsWith'].includes(call.name)) return;
  const read = texts.read(call.argument);
  if (!read || read.value.hasGap || !('text' in read.value)) return;
  const wanted = read.value.text;
  const { text } = source;
  if (/^javascript:$/i.test(wanted)) {
    const { name } = receiverOf(text, call.dot);
    const around = text.slice(Math.max(0, call.dot - 600), call.dot);
    if (/protocol|scheme/i.test(name) || NORMALIZES.test(around)) return;
    source.report(
      { ...SCRIPT_ADDRESS, detail: aboutScript('java\tscript:alert(1)') },
      call.dot + 1,
    );
    return;
  }
  if (!/\.[a-z]/i.test(wanted)) return;
  const { name } = receiverOf(text, call.dot);
  if (!AN_ADDRESS.test(name) || A_LIST.test(name)) return;
  const compared = text.slice(texts.skipGap(read.end) + 1, read.end + 24);
  const isStart =
    call.name === 'startsWith' || (call.name === 'indexOf' && /^\s*[!=]==?\s*0\b/.test(compared));
  const host = wanted.replace(/^[a-z]*:?\/\/|\/$/gi, '');
  let passes: string;
  if (isStart) {
    if (!START_OF_ADDRESS.test(wanted)) return;
    passes = `${wanted}.other.example`;
  } else if (call.name === 'endsWith') {
    if (!END_OF_HOST.test(wanted)) return;
    passes = `other-${wanted}`;
  } else {
    if (!PART_OF_ADDRESS.test(wanted)) return;
    passes = `https://other.example/?${host}`;
  }
  const detail = `${quoted(passes)} passes too, and it leads somewhere else. If this decides whom to trust, read the address with \`new URL\` and compare its whole host name.`;
  const confidence = isStart || call.name === 'endsWith' ? 'medium' : 'low';
  source.report({ ...ADDRESS_PART, confidence, detail }, call.dot + 1);
}

const aboutScript = (passes: string) =>
  `Browsers skip some characters in an address, so ${quoted(passes)} still runs code, and this does not find it. Read the address with \`new URL\`, and allow only the protocols that you want.`;

/** A pattern that finds `javascript:`, but not in every way that a browser reads it. */
function checkScriptPattern(
  source: SourceText,
  pattern: string,
  flags: string,
  offset: number,
  budget: Budget,
): void {
  if (!/javascript/i.test(pattern)) return;
  const { text } = source;
  const end = offset + pattern.length + flags.length + 2;
  const isTest =
    /^\s*\.\s*(?:test|exec)\s*\(/.test(text.slice(end, end + 20)) ||
    /\.\s*(?:match|search)\s*\(\s*$/.test(text.slice(Math.max(0, offset - 20), offset));
  if (!isTest) return;
  const line = text.slice(Math.max(0, offset - 200), end + 200);
  if (
    /https\??:|https\?/.test(line) ||
    NORMALIZES.test(text.slice(Math.max(0, offset - 600), offset))
  )
    return;
  const node = parseRegex(pattern, flags);
  if (!node) return;
  const finds = (address: string) => {
    const points = [...address].map((char) => char.codePointAt(0) as number);
    const reading = { isSearch: !flags.includes('y'), isInPlace: false };
    return new Matcher(points, budget.left, reading).find(node, 0, budget) !== null;
  };
  // Without the colon it is the name of the language.
  if (!finds('javascript:alert(1)') || finds('javascript')) return;
  const passes = ['JavaScript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)'].find(
    (address) => !finds(address),
  );
  if (passes) source.report({ ...SCRIPT_ADDRESS, detail: aboutScript(passes) }, offset);
}

/** A range such as `A-z` in a class, which also holds what stands between capitals and small letters. */
function wideRange(pattern: string): string | null {
  let isInClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === '\\') i += 1;
    else if (char === '[') isInClass = true;
    else if (char === ']') isInClass = false;
    else if (
      isInClass &&
      pattern[i + 1] === '-' &&
      /^(?:[A-Z]-[a-z]|\d-[A-Za-z])$/.test(pattern.slice(i, i + 3))
    ) {
      return pattern.slice(i, i + 3);
    } else if (isInClass && pattern[i + 1] === '-' && pattern[i + 2] !== ']') i += 2;
  }
  return null;
}

function aboutRange(range: string): string {
  const [from, to] = [range.charCodeAt(0), range.charCodeAt(2)];
  const others = Array.from({ length: to - from + 1 }, (_, i) => String.fromCharCode(from + i))
    .filter((char) => !/[A-Za-z\d]/.test(char))
    .join(' ');
  return `${range} also matches ${others}. If this decides what is safe, those get through. Write each range on its own, such as A-Za-z.`;
}

/** A finding, and a text that shows which call of a chain it is about. */
interface Found {
  rule: Rule;
  input: string;
}

const stepThatChanges = ({ steps }: Chain, input: string, budget: Budget) =>
  steps.findIndex((step) => replaceIn(input, [step], budget) !== input);

/** How many backslashes stand before the last character. */
const backslashesBeforeLast = (text: string) => /\\*(?=[^\\]$)/.exec(text)?.[0].length ?? 0;
/** What has a meaning in a regular expression and does harm when it stays. */
const HAS_MEANING = [...'\\^$.|+([{'];

function checkEscaping(chain: Chain, text: string, budget: Budget): Found | null {
  const { steps, dots } = chain;
  const run = (input: string) => replaceIn(input, steps, budget);
  const first = dots[0] as number;
  const before = text.slice(Math.max(0, first - 800), first);

  // A backslash before a quote, though the text can bring one of its own.
  const isDoneBefore =
    /JSON\s*\.\s*stringify\s*\(/.test(before) ||
    /\.replace(?:All)?\(\s*(?:\/[^\n,]{0,40}\\\\|['"]\\\\)/.test(before);
  // In Markdown a stray backtick does no harm.
  const isMarkdown = run('_') !== '_' || run('*') !== '*';
  for (const quote of isDoneBefore ? [] : ['"', "'", ...(isMarkdown ? [] : ['`'])]) {
    const escaped = run(quote);
    if (!escaped.startsWith('\\') || !escaped.endsWith(quote)) continue;
    const passes = [quote, `\\${quote}`].find(
      (input) => backslashesBeforeLast(run(input)) % 2 === 0,
    );
    if (passes === undefined) continue;
    const detail = `The text ${passes} comes out as ${run(passes)}, where the backslashes cancel each other out and the quote ends the text. What follows is then read as code. Escape backslashes first, and then quotes.`;
    return { rule: { ...ESCAPING, detail }, input: quote };
  }

  // Only the first of several, wherever it stands.
  for (const char of ['"', "'", '<', '>', '&', '`', '\\']) {
    const escaped = run(char);
    if (!/^(?:\\.|&[#\w]+;|%[\da-f]{2}|(.)\1)$/i.test(escaped)) continue;
    if (run(`a${char}a${char}a`) !== `a${escaped}a${char}a`) continue;
    const detail = `Only the first ${char} is escaped, and every other one stays. Use a regular expression with the flag g, or replaceAll.`;
    return { rule: { ...ESCAPING, detail }, input: char };
  }

  // For use in a regular expression. Markdown and shells have other lists.
  const isForPattern =
    ['.', '(', ')', ']'].every((char) => run(char) === `\\${char}`) &&
    (run('*') === '\\*' || run('+') === '\\+') &&
    ['`', '_', '#', '<', '"', ' '].every((char) => run(char) === char);
  const left = isForPattern ? HAS_MEANING.filter((char) => run(char) === char) : [];
  // Alone, `{` only has a meaning when numbers follow.
  if (left.some((char) => char !== '{')) {
    const [keep, it] = left.length > 1 ? ['keep their', 'one of them'] : ['keeps its', 'it'];
    const detail = `This looks like escaping for a regular expression, but ${left.join(' ')} ${keep} meaning. A text that holds ${it} makes the pattern match something else.`;
    return { rule: { ...ESCAPING, detail }, input: '.' };
  }

  // `&amp;lt;` stands for the text `&lt;`, and not for `<`.
  if (run('&amp;') === '&' && run('&lt;') === '<' && run('&amp;lt;') === '<') {
    return { rule: UNDONE_TWICE, input: '&amp;' };
  }
  return null;
}

/** What people remove to be safe. */
interface Danger {
  /** What must not be left. */
  danger: RegExp;
  /** How a pattern looks that means to remove it. */
  named: RegExp;
  /** A text from which such code does remove it. Not at the start, where it would only be trimming. */
  removes: string;
  confidence: Rule['confidence'];
  /** Texts that may get past it. */
  tries: readonly string[];
  advice: string;
}

const CLEAN_HTML = 'Use a library that is made to clean HTML, or escape the text.';
const DANGERS: readonly Danger[] = [
  {
    danger: /\.\.\//,
    named: /\\?\.(?:\\?\.|\{2)/,
    removes: 'a/../b',
    confidence: 'medium',
    tries: ['../../a', '....//a', '..././a', '.../...//a'],
    advice: 'Work out the full path, and check that it is in the right folder.',
  },
  {
    danger: /<script\b/i,
    named: /script|<.{0,20}\[\^/i,
    removes: 'a<script>b</script>c',
    // Many only want the words of a page.
    confidence: 'low',
    tries: [
      '<SCRIPT>a</SCRIPT>',
      '<script >a</script>',
      '<script>a</script >',
      '<script>a\nb</script>',
      '<scr<script></script>ipt>a</script>',
      '<scr<script>ipt>a</script>',
      '<scr<scriptipt>a</script>',
    ],
    advice: CLEAN_HTML,
  },
  {
    danger: /javascript:/i,
    named: /javascript/i,
    removes: 'a javascript:b',
    confidence: 'medium',
    tries: ['JAVASCRIPT:a', 'javascript:javascript:a', 'javajavascript:script:a'],
    advice: 'Read the address with `new URL`, and allow only the protocols that you want.',
  },
  {
    danger: /<img onerror ?=/i,
    named: /\bon|s\+?on/i,
    removes: '<img onerror="a">',
    confidence: 'medium',
    tries: ['<img ONERROR="a">', "<img onerror='a'>", '<img onerror=a>', '<img onerror ="a">'],
    advice: CLEAN_HTML,
  },
];

function checkRemoval({ steps, dots }: Chain, text: string, budget: Budget): Found | null {
  if (!steps.some(({ to }) => to === '')) return null;
  const run = (input: string) => replaceIn(input, steps, budget);
  const first = dots[0] as number;
  // It may go on until nothing is left to remove.
  if (/\bdo\s*\{|\bwhile\s*\(/.test(text.slice(Math.max(0, first - 300), first))) return null;
  for (const { danger, named, removes, confidence, tries, advice } of DANGERS) {
    if (!steps.some(({ wanted, to }) => to === '' && named.test(wanted))) continue;
    // One that takes `a/../b` for `b` works out a path, and does not clean it.
    const cleaned = run(removes);
    if (danger.test(cleaned) || cleaned[0] !== removes[0]) continue;
    const passes = tries.find((input) => danger.test(run(input)));
    if (passes === undefined) continue;
    const detail = `The text ${quoted(passes)} comes out as ${quoted(run(passes))}. ${advice}`;
    return { rule: { ...REMOVED_ONCE, confidence, detail }, input: removes };
  }
  return null;
}
