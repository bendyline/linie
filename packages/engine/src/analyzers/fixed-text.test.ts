import { describe, expect, it } from 'vitest';
import { FixedTexts } from './fixed-text.ts';

/** Reads what stands after `value: `, with every name that the text declares. */
function read(text: string) {
  const texts = new FixedTexts(text);
  for (const { index } of text.matchAll(/\b(?:const|let|var)\b/g)) {
    texts.declare(text.indexOf(' ', index));
  }
  const value = texts.read(text.indexOf('value: ') + 7)?.value;
  if (!value) return null;
  return { text: 'text' in value ? value.text : value.pattern, hasGap: value.hasGap };
}

describe('texts put together from fixed parts', () => {
  it.each([
    ['one text', "value: 'a';", 'a'],
    ['a sum', 'value: \'a\' + "b" + `c`;', 'abc'],
    ['a sum over lines with comments', "value: 'a' + // first\n  /* then */ 'b',", 'ab'],
    ['a sum in brackets', "value: ('a' + ('b'));", 'ab'],
    ['escapes', "value: '\\\\s\\n\\x41\\u{42}';", '\\s\nAB'],
    ['a raw text', 'value: String.raw`\\s`;', '\\s'],
    ['a name', "const A = 'a'; value: A + 'b';", 'ab'],
    ['a name with a type', "const A: string = 'a'; value: A;", 'a'],
    ['a name that is declared later', "value: A; const A = 'a';", 'a'],
    ['a name made of a name', "const A = 'a'; const B = `(${A})`; value: `${B}+`;", '(a)+'],
    ['the source of a pattern', "const A = /a[/]b/g; value: A.source + 'c';", 'a[/]bc'],
    ['the source of a pattern that has no name', 'value: /a/.source;', 'a'],
  ])('reads %s', (_what, text, expected) => {
    expect(read(text)).toEqual({ text: expected, hasGap: false });
  });

  it.each([
    ['a name that is declared nowhere', "value: 'a' + b;", 'ax'],
    ['a property', "value: 'a' + b.c.d + 'e';", 'axe'],
    ['a name that is declared twice', "const A = 'a'; const A = 'b'; value: `${A}c`;", 'xc'],
    ['a name that is made of itself', "const A = A + 'a'; value: `${A}c`;", 'xac'],
    ['a call in a template', "value: `a${b(`}`, '}', { c })}d`;", 'axd'],
  ])('puts a letter for %s', (_what, text, expected) => {
    expect(read(text)).toEqual({ text: expected, hasGap: true });
  });

  it.each([
    ['a call', 'value: a();'],
    ['a text that goes on', "value: 'a'.repeat(3);"],
    ['a choice', "value: 'a' ? 'b' : 'c';"],
    ['a text that never closes', "value: 'a"],
    ['a template that never closes', 'value: `a${'],
    ['a number', 'value: 1;'],
    ['a text that is too long', `value: '${'a'.repeat(10_001)}';`],
  ])('passes over %s', (_what, text) => {
    expect(read(text)).toBeNull();
  });
});
