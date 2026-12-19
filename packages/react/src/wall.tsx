import { FILE_STAGES, type FileStage, type ScanProgress, type StageCounts } from '@bendyline/linie';
import type { CSSProperties } from 'react';

/** Files at each stage, in the order in which their blocks lie from left to right. */
type Part = readonly [stage: FileStage, files: number];

interface Work {
  parts: readonly Part[];
  /** What the scan turns files into right now, so the block after these fills up. */
  growing: FileStage | null;
  isWorking: boolean;
}

/** What the steps of a scan turn files into. The others change nothing about a single file. */
const RESULTS: Partial<Record<ScanProgress['stage'], FileStage>> = {
  downloading: 'binary',
  checking: 'analyzed',
  reviewing: 'reviewed',
};

const sumOf = (parts: readonly Part[]) => parts.reduce((sum, [, files]) => sum + files, 0);

/** How far Linie is with all files, or null when it does not know them yet. */
export function wallOfFiles(
  progress: ScanProgress | null,
  counts: StageCounts | null,
): Work | null {
  const known = progress?.files ?? counts;
  if (!known || FILE_STAGES.every((stage) => known[stage] === 0)) return null;
  return {
    parts: FILE_STAGES.map((stage) => [stage, known[stage]]),
    growing: (progress?.files && RESULTS[progress.stage]) ?? null,
    isWorking: progress !== null,
  };
}

/**
 * How far the current step is. A few files out of thousands are all that a model may have to read,
 * so this one can be nearly done while the wall of all files hardly changes.
 */
export function wallOfStep({ stage, done, total }: ScanProgress): Work {
  // What a model looks at has passed the built-in checks.
  const before = ['reviewing', 'rechecking', 'assessing'].includes(stage) ? 'analyzed' : 'pending';
  const growing = RESULTS[stage] ?? 'reviewed';
  return {
    parts: total
      ? [
          [growing, done],
          [before, total - done],
        ]
      : [['pending', 1]],
    growing: total ? growing : null,
    isWorking: true,
  };
}

/**
 * The stages as `count` blocks. They never look better than they are: finished work rounds down,
 * and everything else gets a block, even for a single file.
 */
export function layBlocks({ parts, growing }: Omit<Work, 'isWorking'>, count: number): FileStage[] {
  const present = parts.filter(([, files]) => files > 0);
  const total = sumOf(present);
  const blocks: FileStage[] = [];
  let files = 0;
  for (const [index, [stage, own]] of present.entries()) {
    files += own;
    const later = present.length - 1 - index;
    const isFinished = stage === 'reviewed' || stage === 'analyzed' || stage === growing;
    const end = later === 0 ? count : Math.min(Math.floor((files * count) / total), count - later);
    while (blocks.length < end || (!isFinished && blocks.at(-1) !== stage)) blocks.push(stage);
  }
  return blocks;
}

const LABELS: Record<FileStage, string> = {
  reviewed: 'read by AI',
  analyzed: 'checked',
  pending: 'not checked yet',
  binary: 'not text, only recorded',
  'too-large': 'too large to check',
  failed: 'could not be checked',
};

export interface WallProps {
  progress: ScanProgress | null;
  /** How far the files were when Linie last looked, or null when it never did. */
  counts: StageCounts | null;
}

/**
 * All files as a wall that gets more solid the deeper Linie looks: hollow, then rough, then smooth.
 * Each label stands below its blocks, as far as there is room. Until Linie knows the files, the
 * wall shows the current step, and has no labels, because its blocks do not stand for files.
 */
export function Wall({ progress, counts }: WallProps) {
  const files = wallOfFiles(progress, counts);
  const work = files ?? (progress && wallOfStep(progress));
  if (!work) return null;
  const blocks = layBlocks(work, 48);
  return (
    <>
      <Blocks work={work} blocks={blocks} />
      {files ? (
        <Labels parts={files.parts} blocks={blocks} />
      ) : (
        <div className="linie-wall-labels" />
      )}
    </>
  );
}

function Labels({ parts, blocks }: Pick<Work, 'parts'> & Pick<BlocksProps, 'blocks'>) {
  const present = parts.filter(([, files]) => files > 0);
  const usedAi = present.some(([stage]) => stage === 'reviewed');
  return (
    <ul className="linie-wall-labels" aria-label="How far the files are">
      {present.map(([stage, files]) => (
        <li key={stage} style={{ flexGrow: blocks.filter((block) => block === stage).length }}>
          <span className={`linie-wall-${stage}`} aria-hidden="true" />
          <strong>{files.toLocaleString()}</strong>{' '}
          {stage === 'analyzed' && usedAi ? 'checked, not read by AI' : LABELS[stage]}
        </li>
      ))}
    </ul>
  );
}

/** The current step in one low course, for a list. Text next to it has to say the same in words. */
export function StepWall({ progress }: { progress: ScanProgress }) {
  const work = wallOfStep(progress);
  return <Blocks work={work} blocks={layBlocks(work, 16)} small />;
}

interface BlocksProps {
  work: Work;
  blocks: readonly FileStage[];
  small?: boolean;
}

function Blocks({ work, blocks, small }: BlocksProps) {
  const isWaiting = work.isWorking && !work.growing;
  const next = nextBlock(work, blocks);
  const laid = blocks.map((stage, place) => {
    const names = [`linie-wall-${stage}`];
    const style: CSSProperties & { '--fill'?: string } = {};
    if (place + 1 === next?.place) names.push('linie-wall-set');
    if (place === next?.place) {
      names.push('linie-wall-next', `linie-wall-to-${work.growing}`);
      style['--fill'] = `${next.share * 100}%`;
    }
    // A wave, but not before a second has passed: some steps are over by then.
    if (isWaiting) style.animationDelay = `${1000 + place * 40}ms`;
    return { place, style, className: names.join(' ') };
  });
  // The lower course starts with half a block, as in a real wall. Both fill from left to right.
  const courses = small
    ? [laid]
    : [
        laid.filter(({ place }) => place % 2 === 1),
        [
          { place: -1, style: undefined, className: `linie-wall-${blocks[0]}` },
          ...laid.filter(({ place }) => place % 2 === 0),
        ],
      ];
  return (
    <span
      className={`linie-wall${small ? ' linie-wall-small' : ''}${isWaiting ? ' linie-wall-waiting' : ''}`}
      aria-hidden="true"
    >
      {courses.map((course) => (
        <span key={course[0]?.place}>
          {course.map(({ place, ...block }) => (
            <span key={place} {...block} />
          ))}
        </span>
      ))}
    </span>
  );
}

/** The block that is being laid. It can stand for many files, so it fills bit by bit. */
export function nextBlock(
  { parts, growing }: Omit<Work, 'isWorking'>,
  blocks: readonly FileStage[],
): { place: number; share: number } | null {
  const place = growing ? blocks.indexOf(growing === 'reviewed' ? 'analyzed' : 'pending') : -1;
  if (place === -1) return null;
  const finished = sumOf(parts.slice(0, parts.findIndex(([stage]) => stage === growing) + 1));
  const share = (finished * blocks.length) / sumOf(parts) - place;
  return { place, share: Math.min(1, Math.max(0, share)) };
}
