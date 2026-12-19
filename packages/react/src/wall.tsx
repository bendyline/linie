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

/**
 * How wide each block is, in the order in which they are laid. The lower course starts and ends
 * with half a block, as in a real wall. After the first half, a block of the lower course and the
 * one that it helps to carry take turns, so no block ever lies on a gap.
 */
const WALL: readonly number[] = [0.5, ...Array<number>(46).fill(1), 0.5, 1];
const isInLowerCourse = (place: number) => place === 0 || place % 2 === 1;
/** The one course of a small wall. */
const COURSE: readonly number[] = Array<number>(16).fill(1);
/** The one course that carries a wall: fewer and longer stones than the ones above. */
const FOUNDATION: readonly number[] = Array<number>(12).fill(1);

const sum = (numbers: readonly number[]) => numbers.reduce((all, number) => all + number, 0);
const sumOf = (parts: readonly Part[]) => sum(parts.map(([, files]) => files));

/** How far Linie is with all files, or null when it does not know them yet. */
export function wallOfFiles(
  progress: ScanProgress | null,
  counts: StageCounts | null,
): Work | null {
  return wallOf(progress, progress?.files, counts);
}

/** The same for packages. A scan reports both, but these are few enough to count one by one. */
export function wallOfPackages(
  progress: ScanProgress | null,
  counts: StageCounts | null,
): Work | null {
  return wallOf(progress, progress?.packages, counts);
}

function wallOf(
  progress: ScanProgress | null,
  current: StageCounts | undefined,
  last: StageCounts | null,
): Work | null {
  const known = current ?? last;
  if (!known || FILE_STAGES.every((stage) => known[stage] === 0)) return null;
  return {
    parts: FILE_STAGES.map((stage) => [stage, known[stage]]),
    growing: (current && progress && RESULTS[progress.stage]) ?? null,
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
 * The stages as blocks of these widths. They never look better than they are: finished work rounds
 * down, and everything else gets a block, even for a single file.
 */
export function layBlocks(
  { parts, growing }: Omit<Work, 'isWorking'>,
  widths: readonly number[],
): FileStage[] {
  const present = parts.filter(([, files]) => files > 0);
  const total = sumOf(present);
  const blocks: FileStage[] = [];
  let files = 0;
  for (const [index, [stage, own]] of present.entries()) {
    files += own;
    const later = present.length - 1 - index;
    const isFinished = stage === 'reviewed' || stage === 'analyzed' || stage === growing;
    const end = (files * sum(widths)) / total;
    while (blocks.length < widths.length - later) {
      const fits = sum(widths.slice(0, blocks.length + 1)) <= end;
      if (!fits && (isFinished || blocks.at(-1) === stage)) break;
      blocks.push(stage);
    }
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
  /** What a scan does now, with the project or with what it depends on. */
  progress: ScanProgress | null;
  /** How far the files were when Linie last looked, or null when it never did. */
  counts: StageCounts | null;
  /** The same for the packages that a project depends on, or null when there are none. */
  packages?: StageCounts | null;
}

/**
 * All files as a wall that gets more solid the deeper Linie looks: hollow, then rough, then smooth.
 * Each label stands below its blocks, as far as there is room. Until Linie knows the files, the
 * wall shows the current step, and has no labels, because its blocks do not stand for files.
 *
 * A project stands on what it depends on, so those packages are the foundation below its wall.
 */
export function Wall({ progress, counts, packages = null }: WallProps) {
  const isBelow = progress?.part === 'dependencies';
  const own = isBelow ? null : progress;
  const files = wallOfFiles(own, counts);
  const work = files ?? (own && wallOfStep(own));
  if (!work) return null;
  const blocks = layBlocks(work, WALL);
  const below = wallOfPackages(isBelow ? progress : null, packages);
  const stones = below && layBlocks(below, FOUNDATION);
  return (
    <>
      <Blocks work={work} blocks={blocks} />
      {files ? (
        <Labels
          parts={files.parts}
          blocks={blocks}
          widths={WALL}
          // Alone, the blocks can only be files.
          unit={below ? 'file' : undefined}
        />
      ) : (
        <div className="linie-wall-labels" />
      )}
      {below && stones && (
        <>
          <Blocks work={below} blocks={stones} shape="foundation" />
          <Labels parts={below.parts} blocks={stones} widths={FOUNDATION} unit="package" />
        </>
      )}
    </>
  );
}

interface LabelsProps extends Pick<Work, 'parts'>, Pick<BlocksProps, 'blocks'> {
  widths: readonly number[];
  /** What is counted, to say it with each number. */
  unit?: 'file' | 'package' | undefined;
}

function Labels({ parts, blocks, widths, unit }: LabelsProps) {
  const present = parts.filter(([, files]) => files > 0);
  const usedAi = present.some(([stage]) => stage === 'reviewed');
  return (
    <ul className="linie-wall-labels" aria-label={`How far the ${unit ?? 'file'}s are`}>
      {present.map(([stage, files]) => (
        <li
          key={stage}
          style={{ flexGrow: sum(widths.filter((_, place) => blocks[place] === stage)) }}
        >
          <span className={`linie-wall-${stage}`} aria-hidden="true" />
          <strong>{files.toLocaleString()}</strong> {unit && `${files === 1 ? unit : `${unit}s`} `}
          {stage === 'analyzed' && usedAi ? 'checked, not read by AI' : LABELS[stage]}
        </li>
      ))}
    </ul>
  );
}

/** The current step in one low course, for a list. Text next to it has to say the same in words. */
export function StepWall({ progress }: { progress: ScanProgress }) {
  const work = wallOfStep(progress);
  return <Blocks work={work} blocks={layBlocks(work, COURSE)} shape="small" />;
}

interface BlocksProps {
  work: Work;
  blocks: readonly FileStage[];
  /** Without one, it is a wall of two courses. These have one. */
  shape?: 'small' | 'foundation';
}

function Blocks({ work, blocks, shape }: BlocksProps) {
  const isWaiting = work.isWorking && !work.growing;
  const widths = shape === 'small' ? COURSE : shape === 'foundation' ? FOUNDATION : WALL;
  const next = nextBlock(work, blocks, widths);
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
  const courses = shape
    ? [laid]
    : [
        laid.filter(({ place }) => !isInLowerCourse(place)),
        laid.filter(({ place }) => isInLowerCourse(place)),
      ];
  return (
    <span
      className={`linie-wall${shape ? ` linie-wall-${shape}` : ''}${isWaiting ? ' linie-wall-waiting' : ''}`}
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
  widths: readonly number[],
): { place: number; share: number } | null {
  const place = growing ? blocks.indexOf(growing === 'reviewed' ? 'analyzed' : 'pending') : -1;
  const width = widths[place];
  if (!width) return null;
  const finished = sumOf(parts.slice(0, parts.findIndex(([stage]) => stage === growing) + 1));
  const end = (finished * sum(widths)) / sumOf(parts);
  const share = (end - sum(widths.slice(0, place))) / width;
  return { place, share: Math.min(1, Math.max(0, share)) };
}
