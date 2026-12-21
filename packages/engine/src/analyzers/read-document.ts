import type { UnreadParts } from '@bendyline/linie';
import {
  ConversionError,
  type DocumentTextKind,
  type UnreadPart,
  ZipSafetyError,
  extractDocumentText,
} from '@bendyline/squisq-formats/text';
import { type FileAnalysis, MAX_TEXT_BYTES } from './analyze-content.ts';
import {
  type DocumentFacts,
  type DocumentText,
  type Section,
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
  deleted: ', before its tracked changes',
  formula: ', formulas',
  link: ', links',
  detail: ', details',
};

type Unreadable = Extract<FileAnalysis, { status: 'binary' | 'too-large' }>;

/** All the text of a document, or why there is none. */
export async function readDocument(
  content: Buffer,
): Promise<(DocumentText & DocumentFacts) | Unreadable> {
  try {
    const { format, pieces, unread } = await extractDocumentText(content, LIMITS);
    let text = '';
    let line = 1;
    const sections: Section[] = [];
    for (const piece of pieces) {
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
    // An archive of another kind, such as a NuGet package.
    if (error instanceof ConversionError) return { status: 'binary' };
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

/** Run the checks that apply to any text on the text of a document. */
export async function analyzeDocument(content: Buffer): Promise<FileAnalysis> {
  const document = await readDocument(content);
  if ('status' in document) return document;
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
