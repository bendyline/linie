import { serveWorker } from '@bendyline/linie-store';
import { type ContentRequest, contentOf } from '../content.ts';
import { type FirstLook, analyzeContent } from './analyze-content.ts';
import type { FileKind } from './file-kind.ts';

export type AnalyzeRequest = ContentRequest & { kind: FileKind };

serveWorker((request: AnalyzeRequest): FirstLook => {
  try {
    const content = contentOf(request);
    return content
      ? analyzeContent(content, request.kind)
      : { status: 'failed', reason: 'The file changed during the scan' };
  } catch (error) {
    return { status: 'failed', reason: (error as Error).message };
  }
});
