import { isUtf8 } from 'node:buffer';
import type { Capability, FileFinding } from '@bendyline/linie';
import { checkCode } from './code.ts';
import { type DocumentFacts, closedDocument, isDocument } from './document.ts';
import { type FileKind, isExecutable } from './file-kind.ts';
import { checkGuards } from './guards.ts';
import { checkInjection } from './injection.ts';
import { checkProjectFile } from './project-files.ts';
import { readCode } from './regex-literals.ts';
import { checkSecrets } from './secrets.ts';
import { checkRegexes } from './slow-regex.ts';
import { SourceText } from './source-text.ts';
import { checkUnicode } from './unicode.ts';

/** What the built-in checks say about one file's content. */
export type FileAnalysis =
  | {
      status: 'analyzed';
      lines: number;
      capabilities: Capability[];
      findings: FileFinding[];
      /** Only on a document. Its text is all that was checked. */
      document?: DocumentFacts;
    }
  /** With a reason when it is more than just not being text. A sentence without its full stop. */
  | { status: 'binary' | 'too-large'; reason?: string }
  /** It kept changing, vanished, or an analyzer failed on it. Tried again in the next scan. */
  | { status: 'failed'; reason: string };

/** Text files above this are data, and would take the checks too long. */
export const MAX_TEXT_BYTES = 4 * 1024 * 1024;

/** What a look at a file tells: how its checks went, or that it is a document to read first. */
export type FirstLook = FileAnalysis | { status: 'document' };

/** Run every built-in check that applies to a file. */
export function analyzeContent(content: Buffer, kind: FileKind): FirstLook {
  // What runs as code by its name is no document, whatever is in it.
  if (kind === 'text' && isDocument(content)) return { status: 'document' };
  return analyzeText(content, kind);
}

/** Run the checks on content as it is, whether it looks like a document or not. */
export function analyzeText(content: Buffer, kind: FileKind): FileAnalysis {
  const start = content.subarray(0, MAX_TEXT_BYTES + 1);
  // Git follows its settings whatever else is in the file, so a zero byte must not hide them.
  const text = decode(start) ?? (kind === 'git-config' ? start.toString('latin1') : null);
  if (text === null) {
    const reason = closedDocument(content);
    return { status: 'binary', ...(reason && { reason }) };
  }
  if (content.length > MAX_TEXT_BYTES) return { status: 'too-large' };

  const source = new SourceText(text);
  checkUnicode(source, kind);
  checkInjection(source);
  checkSecrets(source, kind);
  checkProjectFile(source, kind);
  if (kind === 'javascript') {
    const code = readCode(source.text);
    checkRegexes(source, code);
    checkGuards(source, code);
  }
  const capabilities = isExecutable(kind) ? checkCode(source, kind) : [];
  return {
    status: 'analyzed',
    lines: source.lines,
    capabilities,
    findings: source.findings,
  };
}

/** Decode text, or return null for anything that is not text. */
export function decode(content: Buffer): string | null {
  if (content[0] === 0xff && content[1] === 0xfe) return content.toString('utf16le', 2);
  if (content[0] === 0xfe && content[1] === 0xff) {
    const even = content.subarray(2, content.length - (content.length % 2));
    return Buffer.from(even).swap16().toString('utf16le');
  }
  if (content.subarray(0, 8192).includes(0)) return null;
  return content.toString(isUtf8(content) ? 'utf8' : 'latin1');
}
