import { FILE_STAGES, type FileStage, type ScanProgress, type StageCounts } from '@bendyline/linie';
import type { CSSProperties } from 'react';

/** Files at each stage, in the order in which their blocks lie from left to right. */
type Part = readonly [stage: FileStage, files: number];

interface Work {
  parts: readonly Part[];
  /** What the scan turns files into right now, so the block after these fills up. */
  growing: FileStage | null;
  isWorking: boolean;
  /** A model reads some of these files, so the ones that no model reads stand apart. */
  usesModel: boolean;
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
/** The ground that carries a wall: one course of small square clods, two below each block. */
const FOUNDATION: readonly number[] = Array<number>(48).fill(1);

const sum = (numbers: readonly number[]) => numbers.reduce((all, number) => all + number, 0);
const sumOf = (parts: readonly Part[]) => sum(parts.map(([, files]) => files));

/**
 * The blocks of a wall for this many files. With fewer files than blocks, each file is a block, half
 * blocks too, and the wall ends early. A single file gets a whole block instead of half of one.
 */
export function wallFor(files: number): readonly number[] {
  if (files >= WALL.length) return WALL;
  return files === 1 ? [1] : WALL.slice(0, files);
}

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
  const growing = (current && progress && RESULTS[progress.stage]) ?? null;
  const usesModel = known.reviewed > 0 || growing === 'reviewed';
  // Without a model, the files that one could read are only checked, like the others.
  const counts = usesModel
    ? known
    : { ...known, unread: 0, analyzed: known.analyzed + known.unread };
  return {
    parts: FILE_STAGES.map((stage) => [stage, counts[stage]]),
    growing,
    isWorking: progress !== null,
    usesModel,
  };
}

/**
 * How far the current step is. A few files out of thousands are all that a model may have to read,
 * so this one can be nearly done while the wall of all files hardly changes.
 */
export function wallOfStep({ stage, done, total }: ScanProgress): Work {
  // What a model looks at has passed the built-in checks, and waits for it.
  const before = [
    'reviewing',
    'rechecking',
    'reviewing-wording',
    'reviewing-pictures',
    'assessing',
  ].includes(stage)
    ? 'unread'
    : 'pending';
  const growing =
    RESULTS[stage] ?? (['wording', 'scanning'].includes(stage) ? 'analyzed' : 'reviewed');
  return {
    parts: total
      ? [
          [growing, done],
          [before, total - done],
        ]
      : [['pending', 1]],
    growing: total ? growing : null,
    isWorking: true,
    usesModel: false,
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
  unread: 'checked, will be scanned by AI',
  analyzed: 'checked',
  pending: 'not checked yet',
  binary: 'not text',
  'too-large': 'too large to check',
  failed: 'could not be checked',
};

export interface WallProps {
  /** What a scan does now, with the project or with what it depends on. */
  progress: ScanProgress | null;
  /** What a check of only the packages does now, when that runs next to a scan of the project. */
  packagesProgress?: ScanProgress | null;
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
 * A project stands on what it depends on, so those packages are the ground below its wall.
 */
export function Wall({ progress, packagesProgress = null, counts, packages = null }: WallProps) {
  const isBelow = progress?.part === 'dependencies';
  const own = isBelow ? null : progress;
  const files = wallOfFiles(own, counts);
  const work = files ?? (own && wallOfStep(own));
  if (!work) return null;
  // Until Linie knows the files, the blocks are not files, so the wall is whole.
  const widths = files ? wallFor(sumOf(files.parts)) : WALL;
  // A short wall has a file in each block, so half blocks do not hold half as many.
  const shares = widths === WALL ? WALL : widths.map(() => 1);
  const blocks = layBlocks(work, shares);
  const below = wallOfPackages(isBelow ? progress : packagesProgress, packages);
  return (
    <>
      <Blocks work={work} blocks={blocks} widths={widths} shares={shares} />
      {files ? (
        <Labels
          parts={files.parts}
          usesModel={files.usesModel}
          blocks={blocks}
          widths={widths}
          whole={WALL}
          // Alone, the blocks can only be files.
          unit={below ? 'file' : undefined}
        />
      ) : (
        <div className="linie-wall-labels" />
      )}
      {below && <GroundOf work={below} />}
    </>
  );
}

/**
 * The place of a wall of this many files, until how far they are is there. Its blocks look like none
 * of the stages, because it does not know them.
 */
export function WallOutline({ files }: { files: number }) {
  if (files === 0) return null;
  const work: Work = { parts: [], growing: null, isWorking: true, usesModel: false };
  const widths = wallFor(files);
  return <Blocks work={work} blocks={widths.map(() => 'pending')} widths={widths} />;
}

/**
 * The packages that a project depends on alone, as the ground of its wall, for a view of them. It
 * shows a scan only while that works on them.
 */
export function Ground({ progress, packages }: Pick<WallProps, 'progress' | 'packages'>) {
  const work = wallOfPackages(
    progress?.part === 'dependencies' ? progress : null,
    packages ?? null,
  );
  return work && <GroundOf work={work} />;
}

/** Earth rather than stone, so its blocks and their labels take the colors of the ground. */
function GroundOf({ work }: { work: Work }) {
  const stones = layBlocks(work, FOUNDATION);
  return (
    <div className="linie-ground">
      <Blocks work={work} blocks={stones} widths={FOUNDATION} shape="foundation" />
      <Labels
        parts={work.parts}
        usesModel={work.usesModel}
        blocks={stones}
        widths={FOUNDATION}
        whole={FOUNDATION}
        unit="package"
      />
    </div>
  );
}

interface LabelsProps
  extends Pick<Work, 'parts' | 'usesModel'>,
    Pick<BlocksProps, 'blocks' | 'widths'> {
  /** The blocks of a whole wall. A short wall has labels only below its own blocks. */
  whole: readonly number[];
  /** What is counted, to say it with each number. */
  unit?: 'file' | 'package' | undefined;
}

function Labels({ parts, usesModel, blocks, widths, whole, unit }: LabelsProps) {
  const present = parts.filter(([, files]) => files > 0);
  // A share of the whole wall: labels that grow by less than all together leave the rest empty.
  const growthOf = (stage: FileStage) =>
    sum(widths.filter((_, place) => blocks[place] === stage)) / sum(whole);
  return (
    <ul
      className={usesModel ? 'linie-wall-labels linie-wall-by-model' : 'linie-wall-labels'}
      aria-label={`How far the ${unit ?? 'file'}s are`}
    >
      {present.map(([stage, files]) => (
        <li key={stage} style={{ flexGrow: growthOf(stage) }}>
          <span className={`linie-wall-${stage}`} aria-hidden="true" />
          <strong>{files.toLocaleString()}</strong> {labelOf(stage, files, unit, usesModel)}
        </li>
      ))}
    </ul>
  );
}

/** What a number of files or packages are, in words. A model reads only code, so then that matters. */
function labelOf(
  stage: FileStage,
  count: number,
  unit: LabelsProps['unit'],
  usesModel: boolean,
): string {
  const things = `${unit ?? 'file'}${count === 1 ? '' : 's'}`;
  const isWithoutCode = stage === 'analyzed' && usesModel;
  if (unit === 'package')
    return `${things} ${LABELS[stage]}${isWithoutCode ? ', without code' : ''}`;
  if (isWithoutCode) return `non-code ${things} ${LABELS[stage]}`;
  if (stage === 'unread') return `code ${things} ${LABELS[stage]}`;
  return unit ? `${things} ${LABELS[stage]}` : LABELS[stage];
}

/** The current step in one low course, for a list. Text next to it has to say the same in words. */
export function StepWall({ progress }: { progress: ScanProgress }) {
  const work = wallOfStep(progress);
  return <Blocks work={work} blocks={layBlocks(work, COURSE)} widths={COURSE} shape="small" />;
}

interface BlocksProps {
  work: Work;
  blocks: readonly FileStage[];
  /** How wide each block is. */
  widths: readonly number[];
  /** How many files each block holds, as a share, when that differs from how wide it is. */
  shares?: readonly number[];
  /** Without one, it is a wall of two courses. These have one. */
  shape?: 'small' | 'foundation';
}

function Blocks({ work, blocks, widths, shares = widths, shape }: BlocksProps) {
  const isWaiting = work.isWorking && !work.growing;
  const isShort = !shape && widths.length < WALL.length;
  const next = nextBlock(work, blocks, shares);
  const laid = blocks.map((stage, place) => {
    const names = [`linie-wall-${stage}`];
    if (widths[place] === 0.5) names.push('linie-wall-half');
    const style: CSSProperties & { '--fill'?: string; '--place'?: number } = {};
    if (place + 1 === next?.place) names.push('linie-wall-set');
    if (place === next?.place) {
      names.push('linie-wall-next', `linie-wall-to-${work.growing}`);
      style['--fill'] = `${next.share * 100}%`;
    }
    // One after the other, so that a wave runs through the wall.
    if (isWaiting) style['--place'] = place;
    return { place, style, className: names.join(' ') };
  });
  // A short wall can have nothing on its upper course yet, which still keeps its place.
  const courses = shape
    ? { one: laid }
    : {
        upper: laid.filter(({ place }) => !isInLowerCourse(place)),
        lower: laid.filter(({ place }) => isInLowerCourse(place)),
      };
  const kinds = ['linie-wall'];
  if (shape) kinds.push(`linie-wall-${shape}`);
  if (isShort) kinds.push('linie-wall-short');
  if (isWaiting) kinds.push('linie-wall-waiting');
  if (work.usesModel) kinds.push('linie-wall-by-model');
  return (
    <span className={kinds.join(' ')} aria-hidden="true">
      {Object.entries(courses).map(([height, course]) => (
        <span key={height}>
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
  const place = growing ? blocks.indexOf(growing === 'reviewed' ? 'unread' : 'pending') : -1;
  const width = widths[place];
  if (!width) return null;
  const finished = sumOf(parts.slice(0, parts.findIndex(([stage]) => stage === growing) + 1));
  const end = (finished * sum(widths)) / sumOf(parts);
  const share = (end - sum(widths.slice(0, place))) / width;
  return { place, share: Math.min(1, Math.max(0, share)) };
}
