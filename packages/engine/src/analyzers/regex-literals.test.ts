import { describe, expect, it } from 'vitest';
import { findRegexes, readCode } from './regex-literals.ts';

const patterns = (text: string) =>
  findRegexes(text).map(({ pattern, flags }) => (flags ? `${pattern} ${flags}` : pattern));

describe('finding regular expressions in source text', () => {
  it.each([
    ['one with flags', 'const a = /b+/gi;', ['b+ gi']],
    ['one after a word that takes a value', 'return /a/.test(b)', ['a']],
    ['a slash in brackets', 'x = /[/]a/;', ['[/]a']],
    ['an escaped slash', 'x = /a\\/b/;', ['a\\/b']],
    ['one as an argument', "s.replace(/a/, 'b')", ['a']],
    ['one in a template', 'const a = `x ${b.replace(/c/g, `${/d/}`)} /e/`;', ['c g', 'd']],
    ['one after braces in a template', 'const a = `${{ b: { c: 1 } }} /x/`; d = /e/;', ['e']],
    ['a call with a text', "new RegExp('a\\\\s\\u0062', 'g')", ['a\\sb g']],
    ['a call without new', 'RegExp("a")', ['a']],
    ['a call with a raw text', 'new RegExp(String.raw`\\s`, "u")', ['\\s u']],
    ['a call with a template that is whole', 'new RegExp(`a|b`)', ['a|b']],
    ['one after a line that has an apostrophe', "<p>Don't</p>\nx = /a/;", ['a']],
    ['one after a line that has a stray slash', '<br />\nx = /a/;', ['a']],
  ])('finds %s', (_what, text, expected) => {
    expect(patterns(text)).toEqual(expected);
  });

  it.each([
    ['a division', 'const a = b / c / d;'],
    ['a division of a call', 'f(a) / b / c'],
    ['a property with the name of a keyword', 'a.in / b / c'],
    ['a line comment', '// x = /a/;'],
    ['a comment over lines', '/*\n x = /a/;\n*/'],
    ['a text', '\'x = /a/\' + "y = /b/"'],
    ['a template', '`x = /a/`'],
    ['a pattern that comes from a call', "new RegExp('a' + b())"],
  ])('passes over %s', (_what, text) => {
    expect(patterns(text)).toEqual([]);
  });

  it('says when a letter stands for a part that is not known', () => {
    const text = 'const b = "c"; new RegExp(`a${b}`); new RegExp(`a${d}`);';
    expect(findRegexes(text)).toMatchObject([
      { pattern: 'ac', hasGap: false },
      { pattern: 'ax', hasGap: true },
    ]);
  });

  it('tells where they are', () => {
    expect(findRegexes("a(/b/, new RegExp('c'))").map(({ offset }) => offset)).toEqual([2, 11]);
  });
});

describe('finding calls of methods in source text', () => {
  const calls = (text: string) =>
    readCode(text).calls.map(
      ({ name, dot, argument }) => `${text.slice(dot, dot + 2)} ${name} ${text.slice(argument)}`,
    );

  it.each([
    ['a call', 'a.b(c)', ['.b b c)']],
    ['one with spaces', 'a\n  .b (c)', ['.b b c)']],
    ['one that may not be there', 'a?.b(c)', ['.b b c)']],
    ['one in a template', '`${a.b(c)}`', ['.b b c)}`']],
    ['one in another', 'a.b(c.d())', ['.b b c.d())', '.d d ))']],
  ])('finds %s', (_what, text, expected) => {
    expect(calls(text)).toEqual(expected);
  });

  it.each([
    ['a property', 'a.b + (c)'],
    ['a function', 'b(c)'],
    ['a comment', '// a.b(c)'],
    ['a text', "'a.b(c)'"],
  ])('passes over %s', (_what, text) => {
    expect(calls(text)).toEqual([]);
  });
});
