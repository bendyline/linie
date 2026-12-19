import type { Coverage, ScanProgress } from '@bendyline/linie';

type Block = 'laid' | 'gap' | 'failed';

interface Work {
  done: number;
  failed: number;
  total: number;
}

export interface WallProps extends Work {
  /** `counting` while it is not yet known how much there is to do. */
  state: 'counting' | 'running' | 'finished';
  small?: boolean;
}

/** What the wall shows: the work that goes on, or else what the last check left behind. */
export function wallFor(
  progress: ScanProgress | null,
  coverage: Coverage | null,
): WallProps | null {
  if (progress?.total) {
    return { done: progress.done, failed: 0, total: progress.total, state: 'running' };
  }
  // Files that are not text are dealt with: there is nothing in them to check.
  const last = coverage?.files
    ? {
        done: coverage.analyzed + coverage.binary,
        failed: coverage.failed,
        total: coverage.files,
      }
    : null;
  if (progress) return { ...(last ?? { done: 0, failed: 0, total: 1 }), state: 'counting' };
  return last && { ...last, state: 'finished' };
}

/**
 * Work as `count` blocks. It never looks better than it is: finished files
 * round down, and even a single gap or failure gets a block.
 */
export function wallBlocks({ done, failed, total }: Work, count: number): Block[] {
  const gaps = total - done - failed;
  const kinds = Number(gaps > 0) + Number(failed > 0);
  const laid = Math.min(Math.floor((done * count) / total), count - kinds);
  const rest = count - laid;
  const share = Math.max(1, Math.round((failed * count) / total));
  const broken = failed === 0 ? 0 : gaps === 0 ? rest : Math.min(share, rest - 1);
  return Array.from({ length: count }, (_, place) =>
    place < laid ? 'laid' : place < count - broken ? 'gap' : 'failed',
  );
}

/** A wall that is built while Linie works. Text next to it has to say the same in words. */
export function Wall({ state, small, ...work }: WallProps) {
  const count = small ? 16 : 48;
  const looks = wallBlocks(work, count);
  const laid = looks.lastIndexOf('laid') + 1;
  const blocks = looks.map((look, place) => {
    const names = [`linie-wall-${look}`];
    let style: { backgroundSize: string } | { animationDelay: string } | undefined;
    if (state === 'running' && place === laid - 1) names.push('linie-wall-set');
    if (state === 'running' && place === laid) {
      names.push('linie-wall-next');
      // One block can stand for many files, so it fills bit by bit.
      style = { backgroundSize: `${((work.done * count) / work.total - laid) * 100}% 100%` };
    }
    // A wave, but not before a second has passed: most counts are over by then.
    if (state === 'counting') style = { animationDelay: `${1000 + place * 40}ms` };
    return { place, style, className: names.join(' ') };
  });
  // The lower course starts with half a block, as in a real wall. Both fill from left to right.
  const courses = small
    ? [blocks]
    : [
        blocks.filter(({ place }) => place % 2 === 1),
        [
          { place: -1, style: undefined, className: `linie-wall-${looks[0]}` },
          ...blocks.filter(({ place }) => place % 2 === 0),
        ],
      ];
  return (
    <span
      className={`linie-wall linie-wall-${state}${small ? ' linie-wall-small' : ''}`}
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
