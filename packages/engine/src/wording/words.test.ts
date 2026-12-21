import { cuss } from 'cuss';
import { describe, expect, it } from 'vitest';
import { isAmbiguous, phraseLength, wordKind } from './words.ts';

/** Never written down here: any word of the list that Linie does not call mild or ordinary. */
const strong = Object.keys(cuss).find(
  (word) => /^[a-z]{6,}$/.test(word) && wordKind(word) === 'strong',
) as string;

describe('wordKind', () => {
  it('knows strong words from the list, in any case and in the plural', () => {
    expect(wordKind(strong)).toBe('strong');
    expect(wordKind(strong.toUpperCase())).toBe('strong');
    expect(wordKind(`${strong}s`)).toBe('strong');
  });

  it('keeps mild words apart', () => {
    for (const word of ['dumb', 'Stupid', 'crap', 'sucks', 'idiots']) {
      expect(wordKind(word), word).toBe('mild');
    }
  });

  it('passes over ordinary words, also those the list is certain about', () => {
    for (const word of [
      'class',
      'assess',
      'pass',
      'slave',
      'slaves',
      'chunky',
      'jigs',
      'ho',
      'table',
    ]) {
      expect(wordKind(word), word).toBeNull();
    }
  });

  it('leaves ordinary words that can be meant badly to a model', () => {
    expect(isAmbiguous('slave')).toBe(true);
    expect(isAmbiguous('table')).toBe(false);
  });
});

it('recognizes phrases of several words', () => {
  const phrase = Object.keys(cuss).find(
    (words) => /^[a-z]+ [a-z]+$/.test(words) && cuss[words] === 2,
  ) as string;
  const words = ['a', ...phrase.split(' '), 'b'];
  expect(phraseLength(words, 1)).toBe(2);
  expect(phraseLength(words, 0)).toBe(0);
  expect(phraseLength(words.slice(0, 2), 1)).toBe(0);
});
