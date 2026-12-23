import type { RemarkKind } from '@bendyline/linie';
import { MAX_TEXT_BYTES, decode } from '../analyzers/analyze-content.ts';
import { hideSecrets } from '../analyzers/secrets.ts';
import { SourceText } from '../analyzers/source-text.ts';
import type { Found } from './found.ts';
import { findPhrases, findWords } from './language.ts';
import { type PictureDetail, pictureDetails, pictureFormat } from './picture-metadata.ts';
import { type Identity, MANY_PEOPLE, findPrivate, hideNumbers, peopleInTable } from './private.ts';
import { type Family, type Part, partFinder, readParts } from './segments.ts';

/** A remark without what depends on the file's path. */
export interface FileRemark {
  kind: RemarkKind;
  term: string | null;
  quote: string;
  why: string | null;
  line: number;
  part: Part;
}

/** What the wording check says about one file's content. */
export type WordingAnalysis =
  | {
      status: 'checked';
      /** A program that was made smaller, so nobody wrote it like this. */
      built: boolean;
      remarks: FileRemark[];
      /** Places beyond the ones kept. */
      more: number;
      /** Contact details that were made up or are there for others to find. */
      publicContacts: number;
    }
  /** Only what its file says about it. Nothing here looks at the picture itself. */
  | { status: 'picture'; remarks: FileRemark[] }
  | { status: 'binary' }
  | { status: 'too-large' }
  | { status: 'failed'; reason: string };

/** Remarks of one kind kept for one file. Past this, more of the same adds nothing. */
export const MAX_PER_KIND = 25;
const MAX_QUOTE = 200;
/** What a long line shows before the place itself. */
const LEAD = 40;
/** Enough around a place to recognize a secret that starts or ends outside the quotation. */
const AROUND = 1000;

export function analyzeWording(
  content: Buffer,
  family: Family,
  identity: Identity,
): WordingAnalysis {
  if (pictureFormat(content)) return { status: 'picture', remarks: aboutPicture(content) };
  const text = decode(content.subarray(0, MAX_TEXT_BYTES + 1));
  if (text === null) return { status: 'binary' };
  if (content.length > MAX_TEXT_BYTES) return { status: 'too-large' };
  return { status: 'checked', built: isBuilt(text, family), ...checkText(text, family, identity) };
}

const PICTURE_WHY: Record<PictureDetail['what'], [label: string, why: string]> = {
  position: ['Position', 'Its file says where it was taken. The position is rounded here.'],
  person: ['Person', 'Its file says who made it or whose camera it was'],
  device: ['Device', 'Its file names the phone or computer that it is from'],
};

function aboutPicture(content: Buffer): FileRemark[] {
  return pictureDetails(content).map(({ what, text }) => {
    const [label, why] = PICTURE_WHY[what];
    const term = what === 'position' ? null : text;
    return { kind: 'picture', term, quote: `${label}: ${text}`, why, line: 1, part: 'text' };
  });
}

const LONG_LINE = 5_000;

/** Whether most of a program stands on very long lines, as in a bundle. */
function isBuilt(text: string, family: Family): boolean {
  if (family !== 'c' && family !== 'component' && family !== 'markup') return false;
  let long = 0;
  for (let at = 0; at < text.length; ) {
    const newline = text.indexOf('\n', at);
    const end = newline === -1 ? text.length : newline;
    if (end - at > LONG_LINE) long += end - at;
    at = end + 1;
  }
  return long > text.length / 2;
}

/** Run every fixed check on a text. */
export function checkText(
  text: string,
  family: Family,
  identity: Identity,
): { remarks: FileRemark[]; more: number; publicContacts: number } {
  const source = new SourceText(text);
  const runs = readParts(text, family);
  const { details, publicContacts } = privateDetails(text, family, identity);
  const found = [
    ...details,
    ...findPhrases(text, partFinder(runs)),
    ...findWords(text, partFinder(runs)),
  ].sort((a, b) => a.start - b.start);

  const partAt = partFinder(runs);
  const perKind = new Map<RemarkKind, number>();
  const seen = new Set<string>();
  const remarks: FileRemark[] = [];
  let more = 0;
  for (const { kind, start, end, term, why } of found) {
    const line = source.lineAt(start);
    // The same word twice on one line is one place to look at.
    const key = `${line}\0${kind}\0${term ?? why}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const count = perKind.get(kind) ?? 0;
    perKind.set(kind, count + 1);
    if (count >= MAX_PER_KIND) more += 1;
    else
      remarks.push({
        kind,
        term,
        quote: quoteAt(text, start, end),
        why,
        line,
        part: partAt(start),
      });
  }
  return { remarks, more, publicContacts };
}

/** Private details, with a file that lists many people as one remark. */
function privateDetails(
  text: string,
  family: Family,
  identity: Identity,
): { details: Found[]; publicContacts: number } {
  const all = [...findPrivate(text, identity)];
  const known = all.filter(({ isPublic }) => isPublic);
  const publicContacts = new Set(known.map(({ term }) => term)).size;
  const details = all.filter(({ isPublic }) => !isPublic);
  const contacts = details.filter(({ kind }) => kind === 'contact');
  const named = new Set(contacts.map(({ term }) => term)).size;
  const rows = family === 'data' ? peopleInTable(text) : 0;
  if (named < MANY_PEOPLE && rows === 0) return { details, publicContacts };
  const start = contacts[0]?.start ?? 0;
  const newline = text.indexOf('\n', start);
  const list: Found = {
    kind: 'people',
    start,
    end: contacts[0]?.end ?? (newline === -1 ? text.length : newline),
    term: null,
    why: `Details of about ${Math.max(named, rows)} people`,
  };
  return { details: [list, ...details.filter(({ kind }) => kind !== 'contact')], publicContacts };
}

/** The line around a place, or the part near it when the line is long. Hides secrets and numbers. */
export function quoteAt(text: string, start: number, end: number): string {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const newline = text.indexOf('\n', start);
  const lineEnd = newline === -1 ? text.length : newline;
  const from = Math.max(lineStart, start - AROUND);
  const around = text.slice(from, Math.min(lineEnd, end + AROUND));
  const shown = hideNumbers(hideSecrets(around)).trim();
  if (shown.length <= MAX_QUOTE) return shown;
  const match = text.slice(start, Math.min(end, lineEnd));
  const at = Math.max(0, shown.indexOf(match, Math.max(0, start - from - AROUND / 2)) - LEAD);
  const quote = shown.slice(at, at + MAX_QUOTE);
  return `${at > 0 ? '…' : ''}${quote}${at + MAX_QUOTE < shown.length ? '…' : ''}`;
}
