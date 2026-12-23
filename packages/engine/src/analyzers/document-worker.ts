import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serveWorker } from '@bendyline/linie-store';
import { type ContentRequest, contentOf } from '../content.ts';
import type { FileAnalysis } from './analyze-content.ts';
import type { DocumentText } from './document.ts';
import { analyzeDocument, readDocument } from './read-document.ts';

export type DocumentRequest = ContentRequest & { want: 'checks' | 'text' };
/** Null when there is no text. */
export type DocumentReply = { analysis: FileAnalysis } | { read: DocumentText | null };

/** The app has these beside its code. Everywhere else they are found in the package of pdf.js. */
const CMAPS = fileURLToPath(new URL('../cmaps/', import.meta.url));
const options = existsSync(CMAPS) ? { cMapUrl: CMAPS } : {};

serveWorker(async (request: DocumentRequest): Promise<DocumentReply> => {
  const content = contentOf(request);
  if (request.want === 'checks') {
    return {
      analysis: content
        ? await analyzeDocument(content, options)
        : { status: 'failed', reason: 'The file changed during the scan' },
    };
  }
  const document = content && (await readDocument(content, options));
  if (!document || 'status' in document) return { read: null };
  return { read: { text: document.text, sections: document.sections } };
});
