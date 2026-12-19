import { isUtf8 } from 'node:buffer';
import type { Capability, FileFinding } from '@bendyline/linie';
import { checkCode } from './code.ts';
import { type FileKind, isExecutable } from './file-kind.ts';
import { checkInjection } from './injection.ts';
import { checkProjectFile } from './project-files.ts';
import { checkSecrets } from './secrets.ts';
import { SourceText } from './source-text.ts';
import { checkUnicode } from './unicode.ts';

/** What the built-in checks say about one file's content. */
export type FileAnalysis =
  | { status: 'analyzed'; lines: number; capabilities: Capability[]; findings: FileFinding[] }
  | { status: 'binary' }
  | { status: 'too-large' }
  /** It kept changing, vanished, or an analyzer failed on it. Tried again in the next scan. */
  | { status: 'failed'; reason: string };

/** Text files above this are data, and would take the checks too long. */
export const MAX_TEXT_BYTES = 4 * 1024 * 1024;

/** Run every built-in check that applies to a file. */
export function analyzeContent(content: Buffer, kind: FileKind): FileAnalysis {
  const text = decode(content.subarray(0, MAX_TEXT_BYTES + 1));
  if (text === null) return { status: 'binary' };
  if (content.length > MAX_TEXT_BYTES) return { status: 'too-large' };

  const source = new SourceText(text);
  checkUnicode(source, kind);
  checkInjection(source);
  checkSecrets(source, kind);
  checkProjectFile(source, kind);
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
