import { printable } from '@bendyline/linie';
import { type FileKind, isExecutable } from './file-kind.ts';
import type { Rule, SourceText } from './source-text.ts';

const BIDI: Rule = {
  id: 'unicode/bidi-control',
  severity: 'high',
  confidence: 'medium',
  title: 'Hidden characters change the order text is shown in',
  detail:
    'Direction-control characters can make code look different from what runs. They are normal only in text that mixes left-to-right and right-to-left languages.',
  cwe: 'CWE-1007',
};
const INVISIBLE_RUN: Rule = {
  id: 'unicode/invisible-run',
  severity: 'high',
  confidence: 'high',
  title: 'A run of invisible characters',
  detail:
    'Several invisible characters in a row can hide data or instructions. Malware and prompt injection both use this. No ordinary text needs it.',
  cwe: 'CWE-506',
};
const INVISIBLE: Rule = {
  id: 'unicode/invisible-character',
  severity: 'medium',
  confidence: 'medium',
  title: 'An invisible character in code',
  detail:
    'It can make two names that look the same differ, split a word so that a search misses it, or be a name nobody can see. It is sometimes an accident of copy and paste.',
  cwe: 'CWE-1007',
};
const LOOKALIKE: Rule = {
  id: 'unicode/lookalike-name',
  severity: 'high',
  confidence: 'medium',
  title: 'A name mixes Latin letters with lookalikes from another alphabet',
  detail:
    'The name looks like an ordinary one but is different. This can disguise a second function, variable or address.',
  cwe: 'CWE-1007',
};

/** Not the start of a range of characters, as regular expressions in text libraries have. */
const BIDI_PATTERN = /[\u202a-\u202e\u2066-\u2069](?!-[\u2100-\uffff])/g;
/** Lines longer than this are minified code or data, which people do not read. */
const READABLE_CHARS = 2000;

// Flags of England, Scotland and Wales are a black flag followed by tag characters.
const INVISIBLE_RUN_PATTERN =
  // biome-ignore lint/suspicious/noMisleadingCharacterClass: each of these is matched on its own
  /(?<!\u{1f3f4}|[\u{e0020}-\u{e007f}])(?:[\u115f\u1160\u180e\u200b-\u200d\u2060-\u2064\u3164\ufeff\uffa0\ufe00-\ufe0f]|[\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]){4,}/gu;
/** Inside a word, or alone where a name would be. Tables of such characters are fine. */
const INVISIBLE_PATTERN =
  /(?<=[\w$])[\u180e\u200b\u2060-\u2064\ufeff]+(?=[\w$])|(?<=[\s,;=.(){}[\]])[\u115f\u1160\u3164\uffa0]+(?=[\s,;=.(){}[\]])/g;

/** Cyrillic and Greek letters that look like Latin ones. */
const LOOKALIKES = /[аеорсухіјѕԁһӏкАВЕКМНОРСТУХІЈЅοΑΒΕΖΗΙΚΜΝΟΡΤΥΧ]/;
const WORD = /[\p{L}\p{N}_]{2,}/gu;

export function checkUnicode(source: SourceText, kind: FileKind): void {
  // Most files are plain ASCII, so one test settles them all.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the range is ASCII
  if (!/[^\u0000-\u007f]/.test(source.text)) return;

  const inLongLines = new Set<string>();
  /** These tricks fool people who read code. In a line nobody can read, one mention is enough. */
  const report = (rule: Rule, offset: number, evidence: string): boolean => {
    if (rule === INVISIBLE_RUN || source.lineLength(offset) <= READABLE_CHARS) {
      return source.report(rule, offset, evidence);
    }
    if (!inLongLines.has(rule.id)) {
      inLongLines.add(rule.id);
      source.report(
        {
          ...rule,
          severity: 'low',
          confidence: 'low',
          detail: `${rule.detail} It is in a very long line, so it is more likely part of a library's data than a trick.`,
        },
        offset,
        evidence,
      );
    }
    return true;
  };
  const reportMatches = (rule: Rule, pattern: RegExp) => {
    for (const { index } of source.text.matchAll(pattern)) {
      const around = source.text.slice(Math.max(0, index - 40), index + 60);
      if (!report(rule, index, printable(around.replaceAll('\n', ' ')))) return;
    }
  };
  reportMatches(BIDI, BIDI_PATTERN);
  reportMatches(INVISIBLE_RUN, INVISIBLE_RUN_PATTERN);
  if (!isExecutable(kind)) return;

  reportMatches(INVISIBLE, INVISIBLE_PATTERN);
  if (!LOOKALIKES.test(source.text)) return;
  for (const match of source.text.matchAll(WORD)) {
    const others = match[0].replace(/[\w]/g, '');
    const latin = match[0].replace(/[^A-Za-z]/g, '');
    if (latin.length >= 2 && others && [...others].every((letter) => LOOKALIKES.test(letter))) {
      if (!report(LOOKALIKE, match.index, spellOut(match[0]))) return;
    }
  }
}

/** Show which letters are not Latin, since they look the same. */
function spellOut(word: string): string {
  return [...word]
    .map((letter) =>
      LOOKALIKES.test(letter)
        ? `${letter}(U+${letter.codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0')})`
        : letter,
    )
    .join('');
}
