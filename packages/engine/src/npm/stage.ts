import { type FileStage, type StageCounts, noStages } from '@bendyline/linie';

/** How far the files of one package are. */
export interface PackageFiles extends StageCounts {
  /** Files that a model could usefully read and has not. They count as `analyzed` too. */
  unread: number;
}

export function noFiles(): PackageFiles {
  return { ...noStages(), unread: 0 };
}

/** The package a file is in, as `name@version`, from its path in a corpus that holds packages. */
export function packageOf(path: string): string {
  return /^(?:@[^/]+\/)?[^/]+/.exec(path)?.[0] ?? '';
}

/**
 * The stage of a package as a whole. It is as far as its file that is furthest behind, so it never
 * looks better than it is. Pictures and programs inside do not count, unless there is nothing else.
 */
export function stageOfPackage(files: PackageFiles): FileStage {
  if (files.pending > 0) return 'pending';
  if (files.failed > 0) return 'failed';
  if (files.reviewed > 0 && files.unread === 0) return 'reviewed';
  if (files.reviewed + files.analyzed > 0) return 'analyzed';
  if (files['too-large'] > 0) return 'too-large';
  return files.binary > 0 ? 'binary' : 'failed';
}
