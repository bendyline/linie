import type { ChatStepField } from '@bendyline/gezel-app-kit/react';
import { REMEDIATION_SECTION_TITLES, printable } from '@bendyline/linie';

/**
 * The arguments of a tool call as named values, so that a person reads a note
 * and the files it is about, not the JSON the model wrote. Every value is the
 * model's and made printable. Null when the arguments are not a JSON object,
 * such as when they were cut: then the chat shows them as written.
 */
export function stepFields(tool: string, input: string): ChatStepField[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const own = OWN_NAMES[tool] ?? {};
  return Object.entries(parsed as Record<string, unknown>).flatMap(([key, value]) => {
    const shown = shownValue(key, value);
    if (shown === null) return [];
    return [
      {
        label: own[key] ?? NAMES[key] ?? words(key),
        value: shown,
        ...(CODE.has(key) ? { code: true } : {}),
      },
    ];
  });
}

/** What arguments are called, whichever tool takes them. */
const NAMES: Record<string, string> = {
  text: 'Text',
  path: 'File',
  paths: 'Files',
  folder: 'Folder',
  pattern: 'Pattern',
  files: 'In files like',
  in: 'Where',
  place: 'Which files',
  regex: 'As a regular expression',
  caseSensitive: 'Case sensitive',
  context: 'Lines around each',
  offset: 'Skipped',
  start: 'From line',
  end: 'To line',
  line: 'Line',
  quote: 'Line as quoted',
  entryPath: 'Where data enters',
  entryQuote: 'Entry line as quoted',
  minimumSeverity: 'At least',
  query: 'Looked for',
  id: 'Article',
  part: 'Part',
  cites: 'Cited lines',
};

/** Names that differ by tool. */
const OWN_NAMES: Record<string, Record<string, string>> = {
  note: { text: 'Note' },
  grep: { pattern: 'Looked for' },
  list_files: { pattern: 'Paths like' },
  list_findings: { path: 'In' },
  write_report: { text: 'Section text' },
};

/** Values drawn as code: paths, patterns and quoted lines. */
const CODE = new Set([
  'path',
  'paths',
  'folder',
  'pattern',
  'files',
  'quote',
  'entryPath',
  'entryQuote',
  'id',
  'rule',
  'cites',
]);

const SECTIONS: Record<string, string> = REMEDIATION_SECTION_TITLES;

function shownValue(key: string, value: unknown): string | string[] | null {
  if (value === null || value === undefined) return null;
  if (key === 'in') return value === 'attached' ? 'The attached files' : 'The project';
  if (key === 'section' && typeof value === 'string') return SECTIONS[value] ?? printable(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return Number.isFinite(value) ? value.toLocaleString() : null;
  if (typeof value === 'string') return printableLines(value);
  if (Array.isArray(value)) return value.map(itemOf);
  return printableLines(JSON.stringify(value, null, 2));
}

/** One item of a list: a path, or a cited line as "path: line". */
function itemOf(item: unknown): string {
  if (typeof item === 'string') return printableLines(item);
  if (item && typeof item === 'object' && 'path' in item && 'quote' in item) {
    const { path, quote } = item as { path: unknown; quote: unknown };
    return printableLines(`${String(path)}: ${String(quote)}`);
  }
  return printableLines(JSON.stringify(item));
}

/** Untrusted text made printable a line at a time, so it keeps its lines. */
export function printableLines(text: string): string {
  return text.split('\n').map(printable).join('\n');
}

/** "entryQuote" as "Entry quote". */
function words(key: string): string {
  const spaced = printable(key)
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
