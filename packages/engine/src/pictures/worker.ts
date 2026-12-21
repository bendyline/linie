import { serveWorker } from '@bendyline/linie-store';
import { type ContentRequest, contentOf } from '../content.ts';
import { type Redrawn, redraw } from './redraw.ts';

serveWorker((request: ContentRequest): Redrawn | null => {
  const content = contentOf(request);
  return content && redraw(content);
});
