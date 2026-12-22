import { isUtf8 } from 'node:buffer';
import type { UnreadParts } from '@bendyline/linie';
import {
  ConversionError,
  type DocumentTextKind,
  type DocumentTextPiece,
  type UnreadPart,
  ZipSafetyError,
  extractDocumentText,
} from '@bendyline/squisq-formats/text';
import { type FileAnalysis, MAX_TEXT_BYTES, analyzeText, decode } from './analyze-content.ts';
import {
  type DocumentFacts,
  type DocumentText,
  type Section,
  isPdf,
  placeInDocument,
} from './document.ts';
import { checkInjection } from './injection.ts';
import { checkSecrets, hideSecrets } from './secrets.ts';
import { SourceText } from './source-text.ts';
import { checkUnicode } from './unicode.ts';

const LIMITS = {
  /** As for text files. What comes after it is listed as unread. */
  maxTextLength: MAX_TEXT_BYTES,
  /** To parse a part takes up to 200 times its size in memory. */
  maxPartBytes: 16 * 1024 * 1024,
  /** Films and photographs count towards this, though none is unpacked. */
  maxUncompressedBytes: 4 * 1024 * 1024 * 1024,
};
const MAX_NAME = 120;
const MAX_NAMES = 5;

const KINDS: Readonly<Record<DocumentTextKind, string>> = {
  text: '',
  deleted: ', deleted text',
  formula: ', formulas',
  script: ', scripts',
  link: ', links',
  detail: ', details',
};

type Unreadable = Extract<FileAnalysis, { status: 'binary' | 'too-large' }>;

export interface ReadOptions {
  /** The character maps of pdf.js, where they are not in its own folder. */
  cMapUrl?: string | undefined;
}

/** All the text of a document, or why there is none. */
export async function readDocument(
  content: Buffer,
  { cMapUrl }: ReadOptions = {},
): Promise<(DocumentText & DocumentFacts) | Unreadable> {
  try {
    const { format, pieces, unread } = await extractDocumentText(content, {
      ...LIMITS,
      ...(cMapUrl !== undefined && { cMapUrl }),
    });
    let text = '';
    let line = 1;
    const sections: Section[] = [];
    for (const piece of [...pieces, ...plainText(content)]) {
      const name = nameOf(piece.source) + KINDS[piece.kind];
      sections.push({ line, name });
      // Lines are counted by line feeds alone, here and wherever the text goes.
      const part = `[${name}]\n${piece.text.replace(/\r\n?/g, '\n').trimEnd()}\n\n`;
      text += part;
      line += part.split('\n').length - 1;
    }
    text = text.trimEnd();
    if (!text && unread.some(({ reason }) => reason === 'limit')) {
      return { status: 'too-large', reason: 'All of its text is in parts that are too large' };
    }
    const textBytes = Buffer.byteLength(text);
    return { format, textBytes, text, sections, unread: groupUnread(unread) };
  } catch (error) {
    if (error instanceof ConversionError) {
      // An archive of another kind, such as a NuGet package.
      if (!isPdf(content)) return { status: 'binary' };
      const isLocked = error.code === 'unsupported-input';
      return {
        status: 'binary',
        reason: isLocked ? 'It is protected with a password' : 'It is damaged',
      };
    }
    if (!(error instanceof ZipSafetyError)) throw error;
    return TOO_LARGE.has(error.code)
      ? { status: 'too-large', reason: 'It is too large when it is unpacked' }
      : { status: 'binary', reason: 'It is damaged' };
  }
}

const TOO_LARGE: ReadonlySet<ZipSafetyError['code']> = new Set([
  'archive-too-large',
  'compression-ratio-exceeded',
  'entry-too-large',
  'too-many-entries',
]);

/**
 * A PDF can be a text at the same time, and then other programs show what a reader of PDF files
 * leaves out. Nearly all of them have bytes that no text has.
 */
function plainText(content: Buffer): Pick<DocumentTextPiece, 'source' | 'kind' | 'text'>[] {
  if (!isPdf(content) || content.length > MAX_TEXT_BYTES || !isUtf8(content)) return [];
  const text = decode(content);
  return text ? [{ source: 'The file as plain text', kind: 'text', text }] : [];
}

/** Run the checks that apply to any text on the text of a document. */
export async function analyzeDocument(
  content: Buffer,
  options?: ReadOptions,
): Promise<FileAnalysis> {
  const document = await readDocument(content, options);
  if ('status' in document) {
    // To start like a PDF file must not keep a text from being checked. One that is not UTF-8 may
    // as well be a PDF that cannot be read, which has to be said unless there is something to show.
    const asText = isPdf(content) ? analyzeText(content, 'text') : document;
    const isText = asText.status === 'analyzed' && (isUtf8(content) || asText.findings.length > 0);
    return isText ? asText : document;
  }
  const { text, sections, ...facts } = document;
  const source = new SourceText(text);
  checkUnicode(source, 'text');
  checkInjection(source);
  checkSecrets(source, 'text');
  return {
    status: 'analyzed',
    lines: source.lines,
    capabilities: [],
    findings: source.findings.map((finding) => {
      const where = placeInDocument(sections, finding.line);
      return where === undefined ? finding : { ...finding, where };
    }),
    document: facts,
  };
}

/** The author of a document chose some of these, and can have put anything there. */
function nameOf(source: string): string {
  const name = hideSecrets(source.replace(/\s+/g, ' '));
  return name.length > MAX_NAME ? `${name.slice(0, MAX_NAME)}…` : name;
}

function groupUnread(unread: readonly UnreadPart[]): UnreadParts[] {
  return [...Map.groupBy(unread, ({ reason }) => reason)].map(([reason, parts]) => ({
    reason,
    count: parts.length,
    names: [...new Set(parts.map(({ source }) => nameOf(source)))].slice(0, MAX_NAMES),
  }));
}
