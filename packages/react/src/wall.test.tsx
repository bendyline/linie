import { type ScanProgress, noStages } from '@bendyline/linie';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  StepWall,
  Wall,
  type WallProps,
  layBlocks,
  nextBlock,
  wallOfFiles,
  wallOfStep,
} from './wall.tsx';

const FILES = { ...noStages(), reviewed: 10, analyzed: 20, pending: 60, binary: 9, failed: 1 };

const whole = (count: number) => Array<number>(count).fill(1);

/** The blocks of each kind, from left to right. */
function wall(files: Partial<typeof FILES>, count = 48): string {
  const work = wallOfFiles(null, { ...noStages(), ...files });
  return work ? counted(layBlocks(work, whole(count))) : 'nothing';
}

function counted(blocks: readonly string[]): string {
  return [...new Set(blocks)]
    .map((kind) => `${blocks.filter((block) => block === kind).length} ${kind}`)
    .join(', ');
}

describe('layBlocks', () => {
  it('gives every stage its share, the deepest look first', () => {
    expect(wall({ analyzed: 20 })).toBe('48 analyzed');
    expect(wall({ analyzed: 15, pending: 5 })).toBe('36 analyzed, 12 pending');
    expect(wall({ reviewed: 1, analyzed: 1, pending: 1, failed: 1 }, 16)).toBe(
      '4 reviewed, 4 analyzed, 4 pending, 4 failed',
    );
    expect(wall({ pending: 3 })).toBe('48 pending');
  });

  it('is never whole while something is missing', () => {
    expect(wall({ analyzed: 89_999, pending: 1 })).toBe('47 analyzed, 1 pending');
    expect(wall({ reviewed: 89_999, analyzed: 1 })).toBe('47 reviewed, 1 analyzed');
    expect(wall({ analyzed: 89_998, pending: 1, failed: 1 })).toBe(
      '46 analyzed, 1 pending, 1 failed',
    );
    expect(wall({ pending: 1, failed: 89_999 })).toBe('1 pending, 47 failed');
  });

  it('rounds down what a model read, and shows every other stage', () => {
    expect(wall({ reviewed: 5, analyzed: 37_248, binary: 432, 'too-large': 18 })).toBe(
      '46 analyzed, 1 binary, 1 too-large',
    );
    expect(wall({ reviewed: 3, analyzed: 1, 'too-large': 900, failed: 1 }, 16)).toBe(
      '15 too-large, 1 failed',
    );
  });

  it('gives half a block half as many files', () => {
    const lay = (analyzed: number) => {
      const work = wallOfFiles(null, { ...noStages(), analyzed, pending: 6 - analyzed });
      return work && counted(layBlocks(work, [0.5, 1, 0.5, 1]));
    };
    expect(lay(0)).toBe('4 pending');
    expect(lay(1)).toBe('1 analyzed, 3 pending');
    expect(lay(2)).toBe('1 analyzed, 3 pending');
    expect(lay(3)).toBe('2 analyzed, 2 pending');
    expect(lay(4)).toBe('3 analyzed, 1 pending');
    expect(lay(5)).toBe('3 analyzed, 1 pending');
    expect(lay(6)).toBe('4 analyzed');
  });
});

describe('nextBlock', () => {
  const at = (progress: ScanProgress) => {
    const work = wallOfFiles(progress, null) ?? wallOfStep(progress);
    return nextBlock(work, layBlocks(work, whole(10)), whole(10));
  };

  it('fills the block after the ones that the step makes', () => {
    const files = { ...noStages(), reviewed: 12, analyzed: 33, pending: 55 };
    const close = (value: number) => expect.closeTo(value, 5);
    const step = { done: 1, total: 2, files };
    expect(at({ ...step, stage: 'reviewing' })).toEqual({ place: 1, share: close(0.2) });
    expect(at({ ...step, stage: 'checking' })).toEqual({ place: 4, share: close(0.5) });
    expect(at({ ...step, stage: 'assessing' })).toBeNull();
    expect(at({ stage: 'downloading', done: 3, total: 4 })).toEqual({ place: 7, share: 0.5 });
  });

  it('fills half a block twice as fast', () => {
    const fill = (reviewed: number) => {
      const files = { ...noStages(), reviewed, analyzed: 40 - reviewed };
      const work = wallOfFiles({ stage: 'reviewing', done: 1, total: 2, files }, null);
      const widths = [0.5, 1, 0.5, 2];
      return work && nextBlock(work, layBlocks(work, widths), widths);
    };
    expect(fill(0)).toEqual({ place: 0, share: 0 });
    expect(fill(1)).toEqual({ place: 0, share: 0.2 });
    expect(fill(5)).toEqual({ place: 1, share: 0 });
    expect(fill(10)).toEqual({ place: 1, share: 0.5 });
    expect(fill(16)).toEqual({ place: 2, share: expect.closeTo(0.2, 5) });
  });

  it('is gone when everything is done', () => {
    const files = { ...noStages(), reviewed: 4, binary: 1 };
    expect(at({ stage: 'reviewing', done: 4, total: 4, files })).toBeNull();
  });
});

describe('wallOfFiles', () => {
  it('prefers what the scan says over the last result', () => {
    const progress = { stage: 'checking', done: 1, total: 2 } as const;
    const files = { ...noStages(), pending: 1 };
    const parts = (work: ReturnType<typeof wallOfFiles>) => work?.parts.filter(([, n]) => n > 0);
    expect(parts(wallOfFiles({ ...progress, files }, FILES))).toEqual([['pending', 1]]);
    expect(parts(wallOfFiles(progress, FILES))).toHaveLength(5);
    // Nothing is being laid on a wall that shows the last result.
    expect(wallOfFiles(progress, FILES)).toMatchObject({ growing: null, isWorking: true });
  });

  it('is not there when there is nothing to show', () => {
    expect(wallOfFiles(null, null)).toBeNull();
    expect(wallOfFiles(null, noStages())).toBeNull();
  });
});

describe('the wall', () => {
  const textOf = (props: WallProps) =>
    renderToStaticMarkup(<Wall {...props} />)
      .replace(/<[^>]+>/g, '|')
      .replace(/\|+/g, '|');

  /** How full each block is and its classes, from left to right. */
  const coursesOf = (reviewed: number, total: number) => {
    const files = { ...noStages(), reviewed, analyzed: total - reviewed };
    const progress = { stage: 'reviewing', done: reviewed, total, files } as const;
    const html = renderToStaticMarkup(<Wall progress={progress} counts={null} />);
    const [upper = [], lower = []] = html
      .slice(0, html.indexOf('<ul'))
      .split('<span><span')
      .slice(1)
      .map((course) => [...course.matchAll(/(?:style="--fill:([^"]+)%" )?class="([^"]+)"/g)]);
    return { upper, lower };
  };

  it('starts with the half block at the lower left', () => {
    // 48 blocks for 192 files, so a file is half of half a block.
    const { upper, lower } = coursesOf(1, 192);
    expect(upper).toHaveLength(24);
    expect(lower).toHaveLength(25);
    expect(lower[0]?.[2]).toContain('linie-wall-next');
    expect(lower[0]?.[1]).toBe('50');
    const others = [...upper, ...lower.slice(1)].map(([, , names]) => names);
    expect(new Set(others)).toEqual(new Set(['linie-wall-analyzed']));
  });

  it('lays a block as soon as the two below it are there, and no sooner', () => {
    const laid = (course: readonly RegExpExecArray[]) =>
      course.filter(([, , names]) => names?.includes('linie-wall-reviewed')).length;
    const order = new Set<string>();
    // A file is half a block, the smallest there is.
    for (let files = 0; files <= 96; files++) {
      const { upper, lower } = coursesOf(files, 96);
      order.add(`${laid(lower)}/${laid(upper)}`);
    }
    const steps = Array.from({ length: 24 }, (_, above) => [
      `${above + 2}/${above}`,
      `${above + 2}/${above + 1}`,
    ]);
    expect([...order]).toEqual(['0/0', '1/0', ...steps.flat()]);
  });

  it('says in words what the blocks show', () => {
    expect(textOf({ progress: null, counts: { ...FILES, analyzed: 1200 } })).toBe(
      `|10| read by AI|${(1200).toLocaleString()}| checked, not read by AI|60| not checked yet|9| not text, only recorded|1| could not be checked|`,
    );
  });

  it('does not mention AI when no model read anything', () => {
    expect(textOf({ progress: null, counts: { ...noStages(), analyzed: 2 } })).toBe('|2| checked|');
  });

  it('stands on the packages that the project depends on', () => {
    const counts = { ...noStages(), analyzed: 2 };
    const packages = { ...noStages(), analyzed: 1, pending: 11 };
    expect(textOf({ progress: null, counts, packages })).toBe(
      '|2| files checked|1| package checked|11| packages not checked yet|',
    );
    const html = renderToStaticMarkup(<Wall progress={null} counts={counts} packages={packages} />);
    const below = html.slice(html.indexOf('linie-wall-foundation'), html.lastIndexOf('<ul'));
    expect(below.match(/class="linie-wall-(analyzed|pending)"/g)).toHaveLength(12);
    // Without packages there is nothing below it.
    const alone = renderToStaticMarkup(<Wall progress={null} counts={counts} packages={null} />);
    expect(alone).not.toContain('foundation');
  });

  it('builds on the part that a scan works on, and leaves the other as it was', () => {
    const counts = { ...noStages(), analyzed: 5, pending: 5 };
    const packages = { ...noStages(), analyzed: 6, pending: 6 };
    const step = { stage: 'checking', done: 1, total: 2 } as const;
    const halves = (progress: ScanProgress) => {
      const props = { progress, counts, packages };
      const html = renderToStaticMarkup(<Wall {...props} />);
      const at = html.indexOf('linie-wall-foundation');
      return [html.slice(0, at), html.slice(at)].map((half) => half.includes('linie-wall-next'));
    };
    const files = { ...noStages(), analyzed: 90, pending: 10 };
    expect(halves({ ...step, files })).toEqual([true, false]);
    expect(halves({ ...step, files, packages, part: 'dependencies' })).toEqual([false, true]);
    // The files of the packages are not files of the project.
    const props = { counts, packages, progress: { ...step, files, packages } };
    const text = textOf({ ...props, progress: { ...props.progress, part: 'dependencies' } });
    expect(text).toContain('|5| files checked|5| files not checked yet|6| packages checked');
  });

  it('says nothing about files before it knows them', () => {
    const steps = [
      { stage: 'downloading', done: 300, total: 687 },
      { stage: 'reading', done: 7, total: null },
    ] as const;
    for (const progress of steps) expect(textOf({ progress, counts: null })).toBe('|');
    expect(renderToStaticMarkup(<Wall progress={null} counts={null} />)).toBe('');
  });

  it('shows the step in a list, however few files it is about', () => {
    const files = { ...noStages(), reviewed: 20, analyzed: 9_980 };
    const html = renderToStaticMarkup(
      <StepWall progress={{ stage: 'reviewing', done: 20, total: 40, files }} />,
    );
    expect(html.match(/linie-wall-reviewed/g)).toHaveLength(8);
    expect(html.match(/linie-wall-analyzed/g)).toHaveLength(8);
  });
});
