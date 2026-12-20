import type { FileStage, StageCounts } from '@bendyline/linie';

/** The package a file is in, as `name@version`, from its path in a corpus that holds packages. */
export function packageOf(path: string): string {
  return /^(?:@[^/]+\/)?[^/]+/.exec(path)?.[0] ?? '';
}

/**
 * The stage of a package as a whole, from the stages of its files. It is as far as its file that
 * is furthest behind, so it never looks better than it is. Pictures and programs inside do not
 * count, unless there is nothing else.
 */
export function stageOfPackage(files: StageCounts): FileStage {
  if (files.pending > 0) return 'pending';
  if (files.failed > 0) return 'failed';
  if (files.unread > 0) return 'unread';
  if (files.reviewed > 0) return 'reviewed';
  if (files.analyzed > 0) return 'analyzed';
  if (files['too-large'] > 0) return 'too-large';
  return files.binary > 0 ? 'binary' : 'failed';
}
