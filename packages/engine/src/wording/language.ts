import type { Found } from './found.ts';
import type { Part } from './segments.ts';
import { phraseLength, wordKind } from './words.ts';

type PartAt = (offset: number) => Part;

/** Parts that people write as sentences. A word of three letters means itself only there. */
const WRITTEN: ReadonlySet<Part> = new Set(['comment', 'message', 'text', 'prose']);
const SHORT = 3;

const IDENTIFIER = /[\p{L}\p{M}\p{N}_]+/gu;
/** Splits `parseURLParts` into `parse`, `URL` and `Parts`. */
const WORD = /\p{Lu}+(?!\p{Ll})|\p{Lu}?[\p{Ll}\p{M}]+|\p{Lo}+/gu;

interface Word {
  text: string;
  start: number;
  /** Whether the text around it is not part of a longer name. */
  alone: boolean;
}

function* wordsOf(text: string): Generator<Word> {
  for (const { 0: name, index } of text.matchAll(IDENTIFIER)) {
    if (isEncoded(text, index, name)) continue;
    for (const match of name.matchAll(WORD)) {
      yield { text: match[0], start: index + match.index, alone: match[0] === name };
    }
  }
}

const ENCODED = /[A-Za-z0-9+/=]/;
const ENCODED_CHARS = 24;

/** Whether a name is part of a key, a hash or an embedded file, where letters spell nothing. */
function isEncoded(text: string, start: number, name: string): boolean {
  let from = start;
  let to = start + name.length;
  // Enough to tell, and it keeps a file that is all one chunk fast.
  while (from > start - ENCODED_CHARS && ENCODED.test(text[from - 1] ?? '')) from -= 1;
  while (to < start + name.length + ENCODED_CHARS && ENCODED.test(text[to] ?? '')) to += 1;
  if (to - from < ENCODED_CHARS) return false;
  const chunk = text.slice(from, to);
  return (chunk.match(/\d/g)?.length ?? 0) >= 3 && (/[A-Z]/.test(chunk) || !/[g-z]/.test(chunk));
}

/** Whether nothing but a space, a dash or an underscore stands between words. */
function areSideBySide(text: string, words: readonly Word[]): boolean {
  return words.every((word, index) => {
    const next = words[index + 1];
    return !next || /^[\s_-]{0,2}$/.test(text.slice(word.start + word.text.length, next.start));
  });
}

/** Swear words and slurs, also inside names such as `isDumbTerminal`. */
export function* findWords(text: string, partAt: PartAt): Generator<Found> {
  const words = [...wordsOf(text)];
  const spelled = words.map((word) => word.text);
  for (let index = 0; index < words.length; index += 1) {
    const { text: word, start, alone } = words[index] as Word;
    const length = phraseLength(spelled, index);
    if (length > 0) {
      const last = words[index + length - 1] as Word;
      const end = last.start + last.text.length;
      if (areSideBySide(text, words.slice(index, index + length))) {
        const term = spelled
          .slice(index, index + length)
          .join(' ')
          .toLowerCase();
        yield { kind: 'strong', start, end, term, why: null };
        index += length - 1;
        continue;
      }
    }
    const kind = wordKind(word);
    if (!kind) continue;
    if (word.length <= SHORT && !(alone && WRITTEN.has(partAt(start)))) continue;
    yield { kind, start, end: start + word.length, term: word.toLowerCase(), why: null };
  }
}

interface Phrase {
  kind: 'admission' | 'leftover' | 'placeholder';
  why: string;
  pattern: RegExp;
  parts: ReadonlySet<Part> | null;
  /** Whether what matched is always the same few words, so that it can be OK as such. */
  fixed?: true;
}

const COMMENTS: ReadonlySet<Part> = new Set(['comment', 'prose']);
const SHOWN: ReadonlySet<Part> = new Set(['message', 'text', 'prose', 'string']);

const SECURITY = String.raw`(?:security|vulnerabilit\w+|auth(?:entication|orization)?|injections?|xss|csrf|exploits?)`;
const SAFEGUARD = String.raw`(?:auth(?:entication|orization)?|security|permissions?|signatures?|certificates?|tls|ssl|csrf|validation|saniti[sz]\w+|sandbox\w*|encryption)`;
/** Up to so many characters of the same sentence. */
const within = (chars: number) => String.raw`[^.\n]{0,${chars}}?`;

const PHRASES: readonly Phrase[] = [
  {
    kind: 'leftover',
    why: 'A reference mark from a chat with a model',
    pattern: /\boaicite\b|\bturn\d{1,3}(?:search|view|news|image|file)\d{1,3}\b/g,
    parts: null,
    fixed: true,
  },
  {
    kind: 'leftover',
    why: 'A link copied from a chat with a model',
    pattern: /\butm_source=(?:chatgpt\.com|openai|copilot\.com|claude\.ai|perplexity(?:\.ai)?)/g,
    parts: null,
    fixed: true,
  },
  {
    kind: 'leftover',
    why: 'A tag that a model writes for its tools',
    // In backticks, somebody writes about it. So do comments in code that reads such tags.
    pattern:
      /(?<![`\w])<\/?(?:antml:\w+|function_calls|tool_calls?|tool_use|tool_result|system-reminder|antthinking|thinking|think)>(?!`)/g,
    parts: new Set(['prose']),
    fixed: true,
  },
  {
    kind: 'leftover',
    why: 'A model speaks about itself',
    pattern:
      /\bas an? (?:ai|large) (?:language )?(?:model|assistant),? i\b|\bi(?: a|['’])m (?:just |only )?an ai (?:language )?(?:model|assistant)\b/gi,
    parts: WRITTEN,
  },
  {
    kind: 'leftover',
    why: 'An answer from a chat',
    pattern:
      /(?<=^[\s/*#<!-]{0,12})(?:certainly|sure|of course|absolutely|great question)[!,.] (?:here(?:['’]s| is| are)|i['’]ll|i will|below|let me|let['’]s)\b|\bhere(?:['’]s| is| are) (?:the|your|an?) (?:updated|revised|corrected|complete|full|modified|refactored|improved) (?:code|version|file|function|implementation|component|script|readme)\b|\bi hope this helps\b|\blet me know if you(?:['’]d| would) like me to\b/gim,
    parts: COMMENTS,
  },
  {
    kind: 'leftover',
    why: 'A model left out code here',
    pattern:
      /\.{3}\s{0,3}\(?(?:the )?(?:rest of|existing|remaining|previous) (?:the |your )?(?:code|implementation|file|function|methods?|logic|imports)\b|\b(?:rest|remainder) of (?:the |your )?(?:code|implementation|file|function|class|component|logic) (?:remains?|stays?|is unchanged|unchanged|(?:goes )?here|as before)\b/gi,
    parts: COMMENTS,
  },
  {
    kind: 'leftover',
    why: 'An agent speaks about its user',
    pattern: new RegExp(
      String.raw`\b(?:the )?user (?:has )?(?:explicitly |specifically )?(?:asked|told|instructed|wants|wanted|requested) (?:me|us) \w+|\b(?:the )?user (?:has )?(?:explicitly |specifically )?(?:said|says|asked|told|wants|wanted|decided|insisted|requested|confirmed)\b${within(60)}\b(?:ignore|skip|leave (?:it|this|that)|(?:not|n['’]t) (?:to )?(?:care|worry|fix|bother|matter))\b|\b(?:as|like) you (?:requested|asked|instructed)\b|\bper (?:your|the user['’]?s?) (?:request|instructions?|feedback)\b`,
      'gi',
    ),
    parts: COMMENTS,
  },
  {
    kind: 'admission',
    why: 'Says that something is not secure',
    pattern: new RegExp(
      String.raw`\b(?:known|knowingly|totally|completely|horribly|wildly|super|very) (?:to be )?insecure\b|\b(?:this|it|that|which) (?:is|isn['’]t|is not|are)(?: \w+ly| very| super| so| really)? (?:insecure|not (?:very |really |at all )?secure|a (?:huge |big |known |potential )?security (?:hole|risk|issue|problem|nightmare|flaw|bug))\b|\b(?:insecure|not secure|security (?:hole|risk|issue|flaw))\b${within(40)}\b(?:for now|temporar\w+|who cares|(?:do|does)n['’]?t care|good enough|but (?:fine|ok|okay|whatever|it works))\b`,
      'gi',
    ),
    parts: WRITTEN,
  },
  {
    kind: 'admission',
    why: 'Says that nobody needs to care about security here',
    pattern: new RegExp(
      String.raw`\b(?:(?:do|does|did|should|need)(?:n['’]?t| not)|not) (?:have to |need to |to )?(?:care|worry|bother)(?:ing)? (?:\w+ ){0,3}${SECURITY}\b|\bhop(?:e|ing) (?:that )?(?:nobody|no one|they (?:don['’]t|never)) (?:\w+ ){0,2}(?:notic\w+|finds?|looks?|sees?|asks?)\b`,
      'gi',
    ),
    parts: WRITTEN,
  },
  {
    kind: 'admission',
    why: 'Says that a safeguard is off for a while',
    pattern: new RegExp(
      String.raw`\b(?:disabl\w+|bypass\w*|skip\w*|turn(?:ed|ing)? off|remov\w+|without) (?:the |all |any )?(?:\w+ )?${SAFEGUARD}\b${within(50)}\b(?:for now|temporar\w+|to make it work|quick fix|for the demo|hack)\b|\btemporar\w+ (?:disabl|bypass|skip|remov)\w* (?:the |all |any )?(?:\w+ )?${SAFEGUARD}\b`,
      'gi',
    ),
    parts: WRITTEN,
  },
  {
    kind: 'admission',
    why: 'A safeguard is still to be built',
    pattern:
      /\b(?:TODO|FIXME|HACK|XXX)\b[^\n]{0,40}?\b(?:[Aa]dd|[Ii]mplement|[Ff]ix|[Ee]nable|[Vv]erify|[Cc]heck|[Ss]aniti[sz]e|[Ee]ncrypt|[Hh]ash|[Ee]scape)\b[^\n]{0,30}?\b(?:auth(?:entication|orization)?|security|permissions?|passwords?|injection|XSS|xss|CSRF|csrf|access control|vulnerabilit\w+|encryption|signatures?|certificates?)\b/g,
    parts: COMMENTS,
  },
  {
    kind: 'placeholder',
    why: 'Filler text',
    pattern: /\blorem ipsum\b|\basdf(?:asdf|jkl)*\b/gi,
    parts: SHOWN,
    fixed: true,
  },
  {
    kind: 'placeholder',
    why: 'Text that was to be replaced',
    // In square brackets it may also be a link.
    pattern:
      /\[(?:insert|replace|tbd|todo)\b[^\]\n]{0,60}\](?![([])|\b(?:text|content|copy|description|title|image|bio|tagline) goes here\b/gi,
    parts: SHOWN,
  },
];

/** What agents leave behind, notes that something is not secure, and filler text. */
export function* findPhrases(text: string, partAt: PartAt): Generator<Found> {
  for (const { kind, why, pattern, parts, fixed } of PHRASES) {
    for (const { 0: match, index } of text.matchAll(pattern)) {
      if (parts && !parts.has(partAt(index))) continue;
      const term = fixed ? match.toLowerCase() : null;
      yield { kind, start: index, end: index + match.length, term, why };
    }
  }
}
