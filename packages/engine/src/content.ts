import { join } from 'node:path';
import type { Corpus } from '@bendyline/linie';
import { type ContentStore, type SnapshotFile, readContent } from '@bendyline/linie-store';

/** Where a worker finds a file's content: on disk for folders, otherwise sent along. */
export type ContentRequest = { path: string; hash: string } | { content: Uint8Array | null };

export function contentRequest(
  store: ContentStore,
  { source }: Corpus,
  file: Pick<SnapshotFile, 'path' | 'hash'>,
): ContentRequest {
  return source.kind === 'folder'
    ? { path: join(source.path, file.path), hash: file.hash }
    : { content: store.getContent(file.hash) };
}

/** A file's content, or null when it is gone or has changed since the snapshot. */
export function contentOf(request: ContentRequest): Buffer | null {
  if ('content' in request) return request.content && Buffer.from(request.content);
  return readContent(request.path, request.hash);
}
