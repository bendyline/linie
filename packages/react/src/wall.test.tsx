import { type ScanProgress, noStages } from '@bendyline/linie';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  Ground,
  StepWall,
  Wall,
  type WallProps,
  layBlocks,
  nextBlock,
  wallFor,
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
    // A file that a model has yet to read is a gap too.
    expect(wall({ reviewed: 89_999, unread: 1 })).toBe('47 reviewed, 1 unread');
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

describe('wallFor', () => {
  it('counts half a block as one, but never gives one file only half', () => {
    expect(wallFor(1)).toEqual([1]);
    expect(wallFor(2)).toEqual([0.5, 1]);
    expect(wallFor(5)).toEqual([0.5, 1, 1, 1, 1]);
    expect(wallFor(48)).toHaveLength(48);
    expect(wallFor(48).at(-1)).toBe(0.5);
    expect(wallFor(49)).toHaveLength(49);
    expect(wallFor(90_000)).toBe(wallFor(49));
  });
});

describe('nextBlock', () => {
  const at = (progress: ScanProgress) => {
    const work = wallOfFiles(progress, null) ?? wallOfStep(progress);
    return nextBlock(work, layBlocks(work, whole(10)), whole(10));
  };

  it('fills the block after the ones that the step makes', () => {
    const files = { ...noStages(), reviewed: 12, unread: 33, pending: 55 };
    const close = (value: number) => expect.closeTo(value, 5);
    const step = { done: 1, total: 2, files };
    expect(at({ ...step, stage: 'reviewing' })).toEqual({ place: 1, share: close(0.2) });
    expect(at({ ...step, stage: 'checking' })).toEqual({ place: 4, share: close(0.5) });
    expect(at({ ...step, stage: 'assessing' })).toBeNull();
    expect(at({ stage: 'downloading', done: 3, total: 4 })).toEqual({ place: 7, share: 0.5 });
  });

  it('fills half a block twice as fast', () => {
    const fill = (reviewed: number) => {
      const files = { ...noStages(), reviewed, unread: 40 - reviewed };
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
    const files = { ...noStages(), reviewed, unread: total - reviewed };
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
    expect(lower[0]?.[2]).toContain('linie-wall-half');
    expect(lower[0]?.[1]).toBe('50');
    const others = [...upper, ...lower.slice(1)].map(([, , names]) => names);
    expect(new Set(others)).toEqual(
      new Set(['linie-wall-unread', 'linie-wall-unread linie-wall-half']),
    );
    // Only the ends of the lower course are halves.
    expect(lower.at(-1)?.[2]).toContain('linie-wall-half');
    expect(others.filter((names) => names?.includes('half'))).toHaveLength(1);
  });

  it('has a block for each file when there are fewer files than blocks', () => {
    const blocksOf = (analyzed: number, pending = 0) => {
      const counts = { ...noStages(), analyzed, pending };
      const html = renderToStaticMarkup(<Wall progress={null} counts={counts} />);
      const wall = html.slice(0, html.indexOf('<ul'));
      return {
        isShort: wall.includes('linie-wall-short'),
        blocks: wall.match(/class="linie-wall-(analyzed|pending)[^"]*"/g) ?? [],
      };
    };
    const five = blocksOf(3, 2);
    expect(five.isShort).toBe(true);
    expect(five.blocks).toEqual([
      // The upper course first, then the lower one that starts with half a block.
      'class="linie-wall-analyzed"',
      'class="linie-wall-pending"',
      'class="linie-wall-analyzed linie-wall-half"',
      'class="linie-wall-analyzed"',
      'class="linie-wall-pending"',
    ]);
    // A single file is a whole block.
    expect(blocksOf(1).blocks).toEqual(['class="linie-wall-analyzed"']);
    expect(blocksOf(48)).toMatchObject({ isShort: true, blocks: { length: 48 } });
    expect(blocksOf(49)).toMatchObject({ isShort: false, blocks: { length: 49 } });
    expect(blocksOf(5_000)).toMatchObject({ isShort: false, blocks: { length: 49 } });
  });

  it('lays a block for each file of a short wall', () => {
    const files = { ...noStages(), reviewed: 2, unread: 3 };
    const progress = { stage: 'reviewing', done: 2, total: 5, files } as const;
    const html = renderToStaticMarkup(<Wall progress={progress} counts={null} />);
    expect(html.match(/linie-wall-reviewed/g)).toHaveLength(2 + 1);
    // The next file has not begun, though half a block came before it.
    expect(html).toContain('style="--fill:0%" class="linie-wall-unread linie-wall-next');
  });

  it('keeps the labels of a short wall below it', () => {
    const counts = { ...noStages(), analyzed: 3, pending: 2 };
    const html = renderToStaticMarkup(<Wall progress={null} counts={counts} />);
    const growth = [...html.matchAll(/flex-grow:([\d.]+)/g)].map(([, share]) => Number(share));
    expect(growth).toEqual([2.5 / 48, 2 / 48]);
    const whole = renderToStaticMarkup(
      <Wall progress={null} counts={{ ...counts, analyzed: 300 }} />,
    );
    const shares = [...whole.matchAll(/flex-grow:([\d.]+)/g)].map(([, share]) => Number(share));
    expect(shares.reduce((all, share) => all + share)).toBeCloseTo(1);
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
    expect(textOf({ progress: null, counts: { ...FILES, unread: 1200, analyzed: 300 } })).toBe(
      `|10| read by AI|${(1200).toLocaleString()}| code files checked, will be scanned by AI|300| non-code files checked|60| not checked yet|9| not text|1| could not be checked|`,
    );
  });

  it('does not mention AI when no model read anything', () => {
    const counts = { ...noStages(), unread: 3, analyzed: 2 };
    expect(textOf({ progress: null, counts })).toBe('|5| checked|');
    expect(renderToStaticMarkup(<Wall progress={null} counts={counts} />)).not.toContain(
      'linie-wall-unread',
    );
  });

  it('sets apart what a model may read from what it never does, once one reads', () => {
    const counts = { ...noStages(), unread: 3, analyzed: 2 };
    const markup = (props: WallProps) => renderToStaticMarkup(<Wall {...props} />);
    // The files that no model reads go no further, so they lose the blue of work in progress.
    expect(markup({ progress: null, counts }).match(/linie-wall-by-model/g)).toBeNull();
    const after = markup({ progress: null, counts: { ...counts, reviewed: 1 } });
    expect(after.match(/linie-wall-by-model/g)).toHaveLength(2);
    // From the moment a model starts, even before its first answer.
    const progress = { stage: 'reviewing', done: 0, total: 3, files: counts } as const;
    const text = textOf({ progress, counts: null });
    expect(text).toBe('|3| code files checked, will be scanned by AI|2| non-code files checked|');
    const packages = { ...noStages(), reviewed: 4, unread: 1, analyzed: 1 };
    expect(textOf({ progress, counts: null, packages })).toBe(
      '|3| code files checked, will be scanned by AI|2| non-code files checked|4| packages read by AI|1| package checked, will be scanned by AI|1| package checked, without code|',
    );
  });

  it('stands on the packages that the project depends on', () => {
    const counts = { ...noStages(), analyzed: 2 };
    const packages = { ...noStages(), analyzed: 1, pending: 11 };
    expect(textOf({ progress: null, counts, packages })).toBe(
      '|2| files checked|1| package checked|11| packages not checked yet|',
    );
    const html = renderToStaticMarkup(<Wall progress={null} counts={counts} packages={packages} />);
    const below = html.slice(html.indexOf('linie-wall-foundation'), html.lastIndexOf('<ul'));
    expect(below.match(/class="linie-wall-(analyzed|pending)"/g)).toHaveLength(48);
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
    // A check of only the packages can run next to a scan of the project.
    const both = renderToStaticMarkup(
      <Wall
        progress={{ ...step, files }}
        packagesProgress={{ ...step, packages, part: 'dependencies' }}
        counts={counts}
        packages={packages}
      />,
    );
    const at = both.indexOf('linie-wall-foundation');
    expect(
      [both.slice(0, at), both.slice(at)].map((half) => half.includes('linie-wall-next')),
    ).toEqual([true, true]);
    // The files of the packages are not files of the project.
    const props = { counts, packages, progress: { ...step, files, packages } };
    const text = textOf({ ...props, progress: { ...props.progress, part: 'dependencies' } });
    expect(text).toContain('|5| files checked|5| files not checked yet|6| packages checked');
  });

  it('shows the ground alone, with a scan only while that works on it', () => {
    const packages = { ...noStages(), analyzed: 6, pending: 6 };
    const html = renderToStaticMarkup(<Ground progress={null} packages={packages} />);
    expect(html).toContain('linie-ground');
    expect(html).toContain('<strong>6</strong> packages checked');
    const blocks = html.slice(0, html.indexOf('<ul'));
    expect(blocks.match(/class="linie-wall-(analyzed|pending)"/g)).toHaveLength(48);
    const step = { stage: 'checking', done: 1, total: 2, packages } as const;
    const working = (progress: ScanProgress) =>
      renderToStaticMarkup(<Ground progress={progress} packages={packages} />).includes(
        'linie-wall-next',
      );
    expect(working({ ...step, part: 'dependencies' })).toBe(true);
    expect(working(step)).toBe(false);
    expect(renderToStaticMarkup(<Ground progress={null} packages={noStages()} />)).toBe('');
    expect(renderToStaticMarkup(<Ground progress={null} packages={null} />)).toBe('');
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
    const files = { ...noStages(), reviewed: 20, unread: 9_980 };
    const html = renderToStaticMarkup(
      <StepWall progress={{ stage: 'reviewing', done: 20, total: 40, files }} />,
    );
    expect(html.match(/linie-wall-reviewed/g)).toHaveLength(8);
    expect(html.match(/linie-wall-unread/g)).toHaveLength(8);
  });
});
