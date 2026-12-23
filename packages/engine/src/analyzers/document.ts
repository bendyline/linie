import type { UnreadParts } from '@bendyline/linie';

/**
 * Word files, workbooks, slide decks and PDF files. Their text is packed, so no check could read
 * them as they are. Linie reads the text in them instead: all of it, as one text with a heading for
 * each place (decision 0018).
 */

export type DocumentFormat = 'docx' | 'xlsx' | 'pptx' | 'pdf';

/** Where a part of a document's text begins, and what a person would call that place. */
export interface Section {
  /** The line of its heading. */
  line: number;
  /** Such as `Slide 3`. Can hold names from the document, so it is untrusted text. */
  name: string;
}

export interface DocumentText {
  text: string;
  sections: Section[];
}

export interface DocumentFacts {
  format: DocumentFormat;
  /** The size of its text. The file itself says little about that. */
  textBytes: number;
  unread: UnreadParts[];
}

const ZIP_START = Buffer.from('PK\x03\x04', 'latin1');
/** Every Office file since 2007 has this part. So do a few others, such as NuGet packages. */
const OFFICE_PART = '[Content_Types].xml';
const OLD_OFFICE_START = Buffer.from('d0cf11e0a1b11ae1', 'hex');

const PDF_START = '%PDF-';
/** Readers of PDF files accept anything before the header, up to here. */
const PDF_START_WITHIN = 1024;

/** Whether content looks like a document. Only reading it can tell for sure. */
export function isDocument(content: Buffer): boolean {
  return isOffice(content) || isPdf(content);
}

function isOffice(content: Buffer): boolean {
  return content.subarray(0, 4).equals(ZIP_START) && content.includes(OFFICE_PART);
}

/** Also true for a text that speaks of PDF files near its start. */
export function isPdf(content: Buffer): boolean {
  return !isOffice(content) && content.subarray(0, PDF_START_WITHIN).includes(PDF_START);
}

/** Why the text of an Office file cannot be read, or undefined for any other content. */
export function closedDocument(content: Buffer): string | undefined {
  if (!content.subarray(0, 8).equals(OLD_OFFICE_START)) return undefined;
  // The names of the streams in such a file. Installers and thumbnails have others.
  const holds = (name: string) => content.includes(name, 0, 'utf16le');
  if (holds('EncryptedPackage')) return 'It is protected with a password';
  return ['WordDocument', 'Workbook', 'PowerPoint Document'].some(holds)
    ? 'It is in the format that Office used before 2007'
    : undefined;
}

/** What a person would call the place of a line in a document's text. */
export function placeInDocument(sections: readonly Section[], line: number): string | undefined {
  return sections.findLast((section) => section.line <= line)?.name;
}
