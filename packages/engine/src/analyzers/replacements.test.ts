import { describe, expect, it } from 'vitest';
import { Budget, OutOfWork } from './regex-graph.ts';
import { readCode } from './regex-literals.ts';
import { chainsOf, replaceIn } from './replacements.ts';

const chains = (text: string) => chainsOf(readCode(text), text);
/** What the calls in a source text make of `input`. */
function make(text: string, input: string): string {
  const [chain, ...others] = chains(text);
  if (!chain || others.length > 0) throw new Error('Expected one chain.');
  return replaceIn(input, chain.steps, new Budget(100_000));
}

describe('replacements in source text', () => {
  // What each call returns when it runs is written out beside it.
  it.each([
    ['the first', "a.replace('b', 'c')", 'bb', 'cb'],
    ['every one', "a.replaceAll('b', 'c')", 'bb', 'cc'],
    ['the first of a pattern', "a.replace(/b/, 'c')", 'abb', 'acb'],
    ['every one of a pattern', "a.replace(/b/g, 'c')", 'abab', 'acac'],
    ['one after the other', "a.replace(/b/g, 'c').replace(/c/g, 'd')", 'abc', 'add'],
    ['the whole match', "a.replace(/[bc]/g, '<$&>')", 'abc', 'a<b><c>'],
    ['groups', "a.replace(/(a)(b)?/g, '$2$1')", 'aba', 'baa'],
    ['a dollar', "a.replace(/a/g, '$$')", 'aa', '$$'],
    ['a dollar before something else', "a.replace(/a/g, '$x')", 'a', '$x'],
    ['groups of a text, which has none', "a.replace('a', '$1')", 'a', '$1'],
    ['a match of nothing', "a.replace(/b*/g, '-')", 'abc', '-a--c-'],
    ['a text of nothing', "a.replaceAll('', '-')", 'ab', '-a-b-'],
    ['only what follows at once', "a.replace(/a/gy, 'b')", 'aaca', 'bbca'],
    ['characters beyond the first 65,536', "a.replace(/./gu, '-')", '😀a', '--'],
    ['names for the parts', "const B = /b/g; const C = 'c'; a.replace(B, C)", 'ab', 'ac'],
  ])('replaces %s', (_what, text, input, expected) => {
    expect(make(text, input)).toBe(expected);
  });

  it.each([
    ['a function', 'a.replace(/b/g, () => c)'],
    ['a name that is not known', "a.replace(b, 'c')"],
    ['a part of a text that is not known', "a.replace('b' + c, 'd')"],
    ['a group by its name', "a.replace(/(?<b>c)/, '$<b>')"],
    ['the text before', "a.replace(/b/, '$`')"],
    ['one call of several', "a.replace(/b/g, 'c').replace(d, e).replace(/f/g, 'g')"],
    ['one argument', 'a.replace(b)'],
  ])('passes over %s', (_what, text) => {
    expect(chains(text)).toEqual([]);
  });

  it('keeps chains apart, across lines and comments', () => {
    const text = `
      a.replace(/b/g, 'c') // the first
        .replace(/d/g, 'e',);
      f.replace(/g/g, 'h');`;
    expect(chains(text).map(({ steps }) => steps.map(({ wanted }) => wanted))).toEqual([
      ['b', 'd'],
      ['g'],
    ]);
  });

  it('keeps chains apart when one is an argument of the other', () => {
    const text = "a.replace(/b/g, 'c').concat(d.replace(/e/g, 'f'))";
    expect(chains(text)).toHaveLength(2);
  });

  it('ends when the work is used up, and keeps results short', () => {
    const [chain] = chains(`a${".replace(/a/g, 'aaaaaaaaaaaaaaaaaaaaaaaa')".repeat(20)}`);
    if (!chain) throw new Error('Expected a chain.');
    expect(() => replaceIn('a', chain.steps, new Budget(10_000))).toThrow(OutOfWork);
    expect(replaceIn('a', chain.steps, new Budget(10_000_000)).length).toBeLessThan(2_001);
  });
});
