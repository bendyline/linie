import { deflateSync } from 'node:zlib';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { chunk, png } from '../wording/test-pictures.ts';
import { readPng, writePng } from './png.ts';
import { type Redrawn, jpegSize, redraw, shrink } from './redraw.ts';

interface Raw {
  width: number;
  height: number;
  depth: number;
  color: number;
  interlace?: number;
  /** With the number of its filter before each row. */
  rows: readonly number[];
  others?: readonly Buffer[];
}

function rawPng({ width, height, depth, color, interlace = 0, rows, others = [] }: Raw): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([depth, color, 0, 0, interlace], 8);
  return png(chunk('IHDR', header), ...others, chunk('IDAT', deflateSync(Buffer.from(rows))));
}

/** The first bytes of the decoded picture. */
const decoded = (raw: Raw) => [...readPng(rawPng(raw)).data];

/** A picture in which every pixel has another color. */
function colorful(width: number, height: number): Uint8Array {
  return Uint8Array.from({ length: width * height * 3 }, (_, index) => (index * 7) % 251);
}
const withAlpha = (colors: Uint8Array) =>
  Uint8Array.from({ length: (colors.length / 3) * 4 }, (_, index) =>
    index % 4 === 3 ? 255 : (colors[Math.floor(index / 4) * 3 + (index % 4)] as number),
  );

describe('readPng', () => {
  it('reads what writePng wrote', () => {
    const colors = colorful(9, 5);
    const file = writePng({ width: 9, height: 5 }, colors);
    expect(readPng(file)).toEqual({ width: 9, height: 5, data: withAlpha(colors) });
  });

  it('reads gray, colors, palettes and alpha', () => {
    expect(decoded({ width: 2, height: 1, depth: 8, color: 0, rows: [0, 10, 20] })).toEqual([
      10, 10, 10, 255, 20, 20, 20, 255,
    ]);
    expect(decoded({ width: 3, height: 1, depth: 1, color: 0, rows: [0, 0b10100000] })).toEqual([
      255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255,
    ]);
    expect(
      decoded({ width: 1, height: 1, depth: 16, color: 2, rows: [0, 1, 0, 2, 0, 3, 0] }),
    ).toEqual([1, 2, 3, 255]);
    expect(decoded({ width: 1, height: 1, depth: 8, color: 4, rows: [0, 9, 100] })).toEqual([
      9, 9, 9, 100,
    ]);
    const palette = [
      chunk('PLTE', Buffer.from([1, 2, 3, 4, 5, 6])),
      chunk('tRNS', Buffer.from([7])),
    ];
    expect(
      decoded({ width: 2, height: 1, depth: 4, color: 3, rows: [0, 0x01], others: palette }),
    ).toEqual([1, 2, 3, 7, 4, 5, 6, 255]);
  });

  it('knows the color that stands for none', () => {
    const others = [chunk('tRNS', Buffer.from([0, 1, 0, 2, 0, 3]))];
    const rows = [0, 1, 2, 3, 1, 2, 4];
    expect(decoded({ width: 2, height: 1, depth: 8, color: 2, rows, others })).toEqual([
      1, 2, 3, 0, 1, 2, 4, 255,
    ]);
  });

  it('undoes each way in which rows are stored', () => {
    // Worked out by hand, from the definition of each filter.
    const rows = [0, 10, 20, 1, 5, 5, 2, 1, 1, 3, 10, 10, 4, 1, 1];
    const gray = decoded({ width: 2, height: 5, depth: 8, color: 0, rows }).filter(
      (_, index) => index % 4 === 0,
    );
    expect(gray).toEqual([10, 20, 5, 10, 6, 11, 13, 22, 14, 23]);
    expect(() => decoded({ width: 1, height: 1, depth: 8, color: 0, rows: [5, 1] })).toThrow();
  });

  it('puts the passes of an interlaced picture together', () => {
    // Three by three: the first pass has the corner, and the sixth and the last fill the rest.
    const rows = [0, 1, 0, 3, 0, 7, 9, 0, 2, 0, 8, 0, 4, 5, 6];
    const gray = decoded({ width: 3, height: 3, depth: 8, color: 0, interlace: 1, rows }).filter(
      (_, index) => index % 4 === 0,
    );
    expect(gray).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('shows what there is of a file that ends early, and unpacks no more than its size', () => {
    const file = rawPng({ width: 2, height: 2, depth: 8, color: 0, rows: [0, 1, 2] });
    expect([...readPng(file).data].filter((_, index) => index % 4 === 0)).toEqual([1, 2, 0, 0]);
    const bomb = rawPng({ width: 1, height: 1, depth: 8, color: 0, rows: Array(9_000).fill(0) });
    expect(() => readPng(bomb)).toThrow();
  });
});

function sizeOf(result: Redrawn) {
  if (result.status !== 'drawn') return result.why;
  const { width, height } = readPng(Buffer.from(result.png));
  return { width, height };
}

describe('redraw', () => {
  const colors = colorful(80, 70);

  it('writes a new file with the same colors, and nothing else of the old one', () => {
    const marker = chunk('tEXt', Buffer.from('Comment\0STRANGER'));
    const plain = writePng({ width: 80, height: 70 }, colors);
    const file = Buffer.concat([
      plain.subarray(0, 33),
      marker,
      plain.subarray(33),
      Buffer.from('STRANGER'),
    ]);
    const result = redraw(file);
    if (result.status !== 'drawn') throw new Error(result.why);
    expect(Buffer.from(result.png).equals(plain)).toBe(true);
  });

  it('redraws a JPEG as a PNG', () => {
    const data = Buffer.alloc(100 * 90 * 4, 200);
    const file = jpeg.encode({ width: 100, height: 90, data }, 90).data;
    expect(jpegSize(file)).toEqual({ width: 100, height: 90 });
    const result = redraw(file);
    if (result.status !== 'drawn') throw new Error(result.why);
    const { width, height, data: now } = readPng(Buffer.from(result.png));
    expect([width, height]).toEqual([100, 90]);
    expect(Math.abs((now[0] as number) - 200)).toBeLessThan(4);
  });

  it('makes a large picture smaller', () => {
    const large = writePng({ width: 3000, height: 1500 }, new Uint8Array(3000 * 1500 * 3).fill(9));
    expect(sizeOf(redraw(large))).toEqual({ width: 2000, height: 1000 });
  });

  it('leaves out icons, and what is too large by its own words', () => {
    expect(sizeOf(redraw(writePng({ width: 90, height: 32 }, colorful(90, 32))))).toBe('small');
    const huge = rawPng({ width: 60_000, height: 60_000, depth: 8, color: 6, rows: [0] });
    expect(sizeOf(redraw(huge))).toBe('too-large');
    expect(
      sizeOf(
        redraw(Buffer.concat([writePng({ width: 80, height: 70 }, colors), Buffer.alloc(9e6)])),
      ),
    ).toBe('too-large');
  });

  it('says so when a file is damaged', () => {
    const file = jpeg.encode({ width: 100, height: 90, data: Buffer.alloc(36_000) }, 90).data;
    const noFrame = Buffer.concat([file.subarray(0, 2), Buffer.from([0xff, 0xd9])]);
    const badData = png(
      rawPng({ width: 80, height: 70, depth: 8, color: 0, rows: [] }).subarray(8, 33),
      chunk('IDAT', Buffer.from('no such data')),
    );
    for (const damaged of [Buffer.from('text'), noFrame, badData]) {
      expect(sizeOf(redraw(damaged))).toBe('damaged');
    }
  });

  it('ends for every way to cut or change a file', () => {
    const files = [
      jpeg.encode({ width: 80, height: 70, data: Buffer.from(withAlpha(colors)) }, 60).data,
      writePng({ width: 80, height: 70 }, colors),
    ];
    // The same changes every time, so that a failure can be repeated.
    let state = 7;
    const next = (limit: number) => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return state % limit;
    };
    for (const file of files) {
      for (let round = 0; round < 150; round += 1) {
        const changed = Buffer.from(
          file.subarray(0, round % 3 === 0 ? next(file.length) : file.length),
        );
        for (let count = 0; count < 5 && changed.length > 0; count += 1) {
          changed[next(changed.length)] = next(256);
        }
        expect(['drawn', 'skipped']).toContain(redraw(changed).status);
      }
    }
  });
});

describe('shrink', () => {
  it('takes the mean of what each new pixel covers', () => {
    const data = withAlpha(
      Uint8Array.from([0, 100, 200, 100].flatMap((gray) => [gray, gray, gray])),
    );
    const { width, height, colors } = shrink({ width: 4, height: 1, data }, 2);
    // A side is never less than one pixel.
    expect([width, height]).toEqual([2, 1]);
    expect([...colors]).toEqual([50, 50, 50, 150, 150, 150]);
    const uneven = shrink({ width: 3, height: 3, data: new Uint8Array(36).fill(255) }, 4);
    expect([...uneven.colors]).toEqual(Array(12).fill(255));
  });

  it('puts gray behind what is see-through, so that white and black text both show', () => {
    const data = Uint8Array.from([255, 255, 255, 0, 255, 255, 255, 255, 0, 0, 0, 255]);
    expect([...shrink({ width: 3, height: 1, data }, 10).colors]).toEqual([
      128, 128, 128, 255, 255, 255, 0, 0, 0,
    ]);
  });
});
