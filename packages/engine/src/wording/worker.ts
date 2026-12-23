import { serveWorker } from '@bendyline/linie-store';
import { type ContentRequest, contentOf } from '../content.ts';
import { type WordingAnalysis, analyzeWording } from './analyze.ts';
import type { Identity } from './private.ts';
import type { Family } from './segments.ts';

export type WordingRequest = ContentRequest & { family: Family; identity: Identity };

serveWorker((request: WordingRequest): WordingAnalysis => {
  try {
    const content = contentOf(request);
    return content
      ? analyzeWording(content, request.family, request.identity)
      : { status: 'failed', reason: 'The file changed during the scan' };
  } catch (error) {
    return { status: 'failed', reason: (error as Error).message };
  }
});
