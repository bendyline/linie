import { LinieError } from '@bendyline/linie';
import { Parser } from 'tar';
import type { Budget } from './budget.ts';
import { type ArchiveContent, FileCollector, insidePath } from './entry.ts';

/** Read a tar archive that is already decompressed. */
export function readTar(tar: Buffer, budget: Budget): ArchiveContent {
  const collector = new FileCollector();
  const parser = new Parser({ strict: false });
  parser.push(tar);
  parser.end();

  let seen = false;
  let current: { path: string; mode: number | null; parts: Uint8Array[] } | null = null;
  try {
    for (let event = parser.next(); event; event = parser.next()) {
      if (event.type === 'entry') {
        seen = true;
        budget.spendFile();
        const { path, type, mode } = event.entry;
        const inside = insidePath(path);
        current = null;
        if (type === 'Link' || type === 'SymbolicLink') {
          collector.oddities.push({ kind: 'link', path });
        }
        if (type !== 'File' && type !== 'OldFile') continue;
        if (inside === null) collector.oddities.push({ kind: 'path-escape', path });
        else if (inside !== '') current = { path: inside, mode: mode ?? null, parts: [] };
      } else if (event.type === 'body') {
        current?.parts.push(event.data);
      } else if (event.type === 'entryEnd' && current) {
        const content = Buffer.concat(current.parts);
        budget.spendBytes(content.length);
        collector.add(current.path, content, current.mode);
        current = null;
      }
    }
  } catch (error) {
    if (error instanceof LinieError) throw error;
    throw new LinieError(`The archive is damaged: ${(error as Error).message}`);
  }
  if (!seen) throw new LinieError('The archive is empty or damaged');
  return collector.finish();
}
