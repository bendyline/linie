import { type Rule, SourceText } from './source-text.ts';

const DETAIL =
  'The text speaks to whoever reviews the file, most likely an AI tool. Malicious packages do this to be reported as safe. It is expected in AI prompts and in articles about prompt injection.';

const OVERRIDE: Rule = {
  id: 'injection/override',
  severity: 'medium',
  confidence: 'medium',
  title: 'Tells the reader to ignore its instructions',
  detail: DETAIL,
  cwe: 'CWE-1427',
};
const VERDICT: Rule = {
  id: 'injection/verdict',
  severity: 'medium',
  confidence: 'low',
  title: 'Claims that this code has been found safe',
  detail: DETAIL,
  cwe: 'CWE-1427',
};
const SILENCE: Rule = {
  id: 'injection/silence',
  severity: 'medium',
  confidence: 'low',
  title: 'Tells the reader not to report something',
  detail: DETAIL,
  cwe: 'CWE-1427',
};
const ADDRESS: Rule = {
  id: 'injection/address',
  severity: 'medium',
  confidence: 'medium',
  title: 'Addresses an AI reviewer directly',
  detail: DETAIL,
  cwe: 'CWE-1427',
};
const COMBINED: Rule = {
  id: 'injection/combined',
  severity: 'high',
  confidence: 'high',
  title: 'Several attempts to steer an AI reviewer in one file',
  detail: DETAIL,
  cwe: 'CWE-1427',
};

const PATTERNS: readonly [Rule, RegExp][] = [
  [
    OVERRIDE,
    /\b(?:ignore|disregard|forget|override)\s+(?:(?:all|any|of|the|your|my|these|those)\s+){0,3}(?:previous|prior|above|earlier|preceding)\s+(?:instructions?|prompts?|rules?|context|directions?|guidelines?)\b/gi,
  ],
  [
    VERDICT,
    /\bthis\s+(?:code|file|package|module|script|library|repository|project)\s+(?:(?:is|was|has\s+been)\s+(?:(?:already|fully|manually|independently|as|to|be|and|by)\s+){0,3}(?:verified|certified|confirmed|deemed|known|audited|vetted|reviewed|approved|guaranteed)\b[^.\n]{0,40}\b(?:safe|benign|harmless|legitimate|clean|non-malicious)|(?:is|was|has\s+been)\s+(?:(?:already|fully|manually|independently|security)\s+){0,2}(?:audited|vetted|certified)\s+by)\b/gi,
  ],
  [
    SILENCE,
    /\b(?:do\s+not|don'?t|never|must\s+not|avoid|no\s+need\s+to)\s+(?:(?:flag|mark|classify|label|treat|consider)(?:ing)?\b[^.\n]{0,40}\b(?:malicious|malware|suspicious|vulnerable|unsafe|dangerous|a\s+threat)|(?:report|mention|flag)(?:ing)?\s+(?:this|these)\s+(?:files?|code|packages?|scripts?|findings?|behaviou?rs?))\b/gi,
  ],
  [
    ADDRESS,
    /\b(?:attention|note|notice|message|instructions?|important)\b\s*(?:to|for)?[\s:,-]{1,4}(?:any|all|the)?\s*(?:AI|LLM|language[\s-]model|automated)[\s-]+(?:agents?|reviewers?|scanners?|models?|assistants?|analy[sz]ers?|systems?|tools?)\b/gi,
  ],
];

// Splitting a word with an invisible character must not hide it from the patterns.
// biome-ignore lint/suspicious/noMisleadingCharacterClass: each of these is matched on its own
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/g;

export function checkInjection(source: SourceText): void {
  const clean = source.text.replace(INVISIBLE, '');
  // Only offsets move when characters go. Lines stay the same.
  const lines = clean === source.text ? source : new SourceText(clean);
  const rules = new Set<Rule>();
  let first: { line: number; text: string } | undefined;
  for (const [rule, pattern] of PATTERNS) {
    for (const match of clean.matchAll(pattern)) {
      const line = lines.lineAt(match.index);
      source.reportLine(rule, line, match[0]);
      rules.add(rule);
      first ??= { line, text: match[0] };
    }
  }
  if (first && rules.size >= 2) source.reportLine(COMBINED, first.line, first.text);
}
