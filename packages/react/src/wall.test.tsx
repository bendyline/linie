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

/** The blocks of each kind, from left to right. */
function wall(files: Partial<typeof FILES>, count = 48): string {
  const work = wallOfFiles(null, { ...noStages(), ...files });
  return work ? counted(layBlocks(work, count)) : 'nothing';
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
});

describe('nextBlock', () => {
  const at = (progress: ScanProgress) => {
    const work = wallOfFiles(progress, null) ?? wallOfStep(progress);
    return nextBlock(work, layBlocks(work, 10));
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

  it('says in words what the blocks show', () => {
    expect(textOf({ progress: null, counts: { ...FILES, analyzed: 1200 } })).toBe(
      `|10| read by AI|${(1200).toLocaleString()}| checked, not read by AI|60| not checked yet|9| not text, only recorded|1| could not be checked|`,
    );
  });

  it('does not mention AI when no model read anything', () => {
    expect(textOf({ progress: null, counts: { ...noStages(), analyzed: 2 } })).toBe('|2| checked|');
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
