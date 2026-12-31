import { describe, expect, it } from 'vitest';
import { cpuMsOf } from '../test-cpu.ts';
import { readCode } from './regex-literals.ts';
import { checkRegexes } from './slow-regex.ts';
import { SourceText } from './source-text.ts';

function check(text: string) {
  const source = new SourceText(text);
  checkRegexes(source, readCode(text));
  return source.findings;
}
/** The pattern as text, so that this file holds no slow ones that run. */
const rulesOf = (pattern: string, flags = '') =>
  check(`x = /${pattern}/${flags};`).map(({ rule }) => rule);

describe('slow regular expressions', () => {
  it.each([
    ['a loop in a loop', '(a+)+$'],
    ['a loop in a loop that may read nothing', '(a*)*b'],
    ['two choices that are the same', '(a|a)*$'],
    ['choices that add up to another', '(a|aa)+$'],
    ['a separator that may be left out', '^(\\w+\\s?)*$'],
    ['neighbours that share characters', '(x+x+)+y'],
    ['a line break that counts as one or as two', '(?:\\r\\n|\\r|\\n)+$'],
    ['a loop in a lookahead', '(?=(a+)+b)a'],
    ['counted repeats', '^(?:a{10,20})*$'],
    ['a loop that ends after fifty rounds', '^(a+){1,50}$'],
    ['letters that differ only in case', '^(?:[A-Z]+[a-z]*)+$', 'i'],
    ['classes by Unicode name', '(\\p{L}+\\d?)+$', 'u'],
    [
      'characters beyond the first 65,536',
      '^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$',
      'u',
    ],
    ['a group that is asked for again', '(?<x>a+)+\\k<x>b'],
    ['comments between words', '^(?:--[^\\n]*\\n|\\/\\*[\\s\\S]*?\\*\\/|\\s)*select\\b', 'i'],
    // From squisq before 2.15.5, where 48 characters took 14 seconds. See its pull request 152.
    [
      'a quote that opens a text or is a character',
      `\\{\\[(?:"(?:[^"\\\\\\n]|\\\\[^\\n])*"|'(?:[^'\\\\\\n]|\\\\[^\\n])*'|\\\\[^\\n]|[^\\]\\\\\\n])*\\]\\}`,
      'g',
    ],
    [
      'the same past a lookahead',
      '^\\{\\[audio\\s(?:"(?:\\\\.|[^"\\\\])*"|(?!\\]\\}).)*\\]\\}\\s*$',
    ],
  ])('finds %s', (_what, pattern, flags = '') => {
    expect(rulesOf(pattern, flags)).toEqual(['weakness/slow-regex']);
  });

  it.each([
    ['three loops in a row', '^a*a*a*b'],
    ['two loops that a search can start anywhere in', 'a*a*b'],
    ['a row for a table, with spaces that three parts can read', '^\\s*\\|?[\\s:|-]+\\|?\\s*$'],
    ['any text between spaces', '^x\\s*(.+?)\\s*:'],
    ['three loops in a row and a flag for one place', 'a*a*a*b', 'y'],
    ['a repeat with a large upper limit', '^a{1,5000}a*a*b'],
  ])('finds %s, which take a long text', (_what, pattern, flags = '') => {
    expect(rulesOf(pattern, flags)).toEqual(['weakness/slow-regex-long-text']);
  });

  it.each([
    ['a loop in a loop after which nothing is needed', '(a+)+'],
    ['choices that differ', '^(a|b)*$'],
    ['a separator that is needed', '^(\\d+,)*$'],
    ['rounds of a fixed length', '^(?:a{10})*$'],
    ['a quoted text', '"(?:[^"\\\\]|\\\\.)*"'],
    ['a quoted text or any other character', '^(?:"[^"]*"|[^"])*$'],
    ['choices that a lookahead keeps apart', '^(?:a(?!a)|aa)*$'],
    ['spaces at both ends', '^\\s+|\\s+$'],
    ['two loops in a row', '^a*a*b'],
    ['two loops in a row and a flag for one place', 'a*a*b', 'y'],
    ['a third loop with a small upper limit', '^from\\s+([^.]{2,30})\\s+to'],
    ['loops that read different characters', '^\\d*[a-z]*\\s*$'],
    ['loops that something must stand between', '^\\w*,\\w*,\\w*$'],
    ['loops that a lookbehind keeps apart', '[ \\t]*(.*?)(?:(?<![ \\t])[ \\t]*)??\\n', 'y'],
    ['loops after which nothing is needed', 'a*a*a*'],
    ['classes by Unicode name that differ', '^(?:\\p{L}|\\p{N})+$', 'u'],
    ['what is no pattern', '(a+)+$('],
    ['sets within sets, which it cannot read', '([a-z--b]+)+$', 'v'],
  ])('accepts %s', (_what, pattern, flags = '') => {
    expect(rulesOf(pattern, flags)).toEqual([]);
  });

  it('says where the pattern is and what text it is slow on', () => {
    expect(check('const fine = /a/;\nconst slow = /^"(\\w+\\s?)*$/;')).toMatchObject([
      {
        rule: 'weakness/slow-regex',
        cwe: 'CWE-1333',
        line: 2,
        evidence: 'const slow = /^"(\\w+\\s?)*$/;',
        detail: expect.stringContaining(
          'text that starts with "\\"a" and then repeats "a" 100 times',
        ),
      },
    ]);
  });

  it('says how much text the milder ones take', () => {
    expect(check('x = /^a*a*a*b/;')).toMatchObject([
      {
        severity: 'low',
        confidence: 'medium',
        detail: expect.stringContaining('repeats "a" 10,000 times'),
      },
    ]);
  });

  it('finds one that is put together, and is less sure when a part is unknown', () => {
    const text = [
      "const WORD = '[a-z]+';",
      'const known = new RegExp(`^(?:${WORD}\\\\s?)+$`);',
      'const partly = new RegExp(`^${name}(?:${WORD}\\\\s?)+$`);',
    ].join('\n');
    expect(check(text)).toMatchObject([
      { rule: 'weakness/slow-regex', line: 2, confidence: 'medium' },
      { rule: 'weakness/slow-regex', line: 3, confidence: 'low' },
    ]);
  });

  it('says the same each time', () => {
    const text = 'x = /(a|aa)+$/; y = /^(\\w+\\s?)*$/;';
    expect(check(text)).toEqual(check(text));
  });

  it.each([
    ['many slow patterns', (i: number) => `/(?:a${i}|b+)+$/;`],
    ['many that are nearly slow', (i: number) => `/^(?:[a-z]+x?[a-z]*y${i}){1,9}$/;`],
    ['deep nesting', (i: number) => `/${'(a?'.repeat(40)}${i}${')*'.repeat(40)}b/;`],
    ['many optional parts', (i: number) => `/(?:${'a?'.repeat(1500)}${i})+$/;`],
    ['copies of copies', (i: number) => `/${'(?:'.repeat(9)}a${i}${'){4}'.repeat(9)}+b/;`],
    ['patterns that never close', () => '=/[a(b)+'],
    ['calls that never close', () => "RegExp('a)+', "],
    ['templates in templates', () => '`)+${'],
    ['quotes that never close', () => "'\\)+\n"],
    ['many loops in a row', (i: number) => `/^${'[a-z]*'.repeat(200)}${i}/;`],
    ['many that are nearly in a row', (i: number) => `/^a*(?=${i})a*(?!b)a*?c?/;`],
    ['lookbehinds in a search', (i: number) => `/a*(?<=a*b*)a*${i}/;`],
    ['names made of names', (i: number) => `const n${i + 1} = n${i} + n${i}; RegExp(n${i}+'a');`],
    ['holes that never close', () => 'RegExp(`${a('],
    [
      'long texts used again and again',
      (i: number) =>
        i === 0 ? `const t = '${'a*'.repeat(4000)}';` : 'RegExp(t + t[0]);RegExp(`${t}`);',
    ],
  ])('is not stalled by %s', (_what, line) => {
    let text = '';
    for (let i = 0; text.length < 3_000_000; i++) text += line(i);
    expect(cpuMsOf(() => check(text))).toBeLessThan(15_000);
  });
});
