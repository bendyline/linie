import { constants, crc32, deflateSync, inflateSync } from 'node:zlib';

/** A picture as plain colors. */
export interface Pixels {
  width: number;
  height: number;
  /** Red, green, blue and alpha of each pixel, row by row. */
  data: Uint8Array;
}

export interface Size {
  width: number;
  height: number;
}

const START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_CHUNKS = 100_000;

/** How many samples a pixel has, and how many bits each may take, for each type of color. */
const COLORS: Readonly<Record<number, { samples: number; depths: readonly number[] }>> = {
  0: { samples: 1, depths: [1, 2, 4, 8, 16] },
  2: { samples: 3, depths: [8, 16] },
  3: { samples: 1, depths: [1, 2, 4, 8] },
  4: { samples: 2, depths: [8, 16] },
  6: { samples: 4, depths: [8, 16] },
};
const PALETTE = 3;

/** Where the pixels of each pass go: first column and row, and the steps between them. */
type Pass = readonly [left: number, top: number, across: number, down: number];
const ALL_AT_ONCE: readonly Pass[] = [[0, 0, 1, 1]];
const INTERLACED: readonly Pass[] = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

interface Header extends Size {
  depth: number;
  color: number;
  samples: number;
  passes: readonly Pass[];
}

function readHeader(content: Buffer): Header | null {
  if (content.length < 33 || !content.subarray(0, 8).equals(START)) return null;
  if (content.toString('latin1', 12, 16) !== 'IHDR') return null;
  const [depth = 0, color = 0, compression, filter, interlace = 0] = content.subarray(24, 29);
  const known = COLORS[color];
  if (!known?.depths.includes(depth) || compression !== 0 || filter !== 0 || interlace > 1) {
    return null;
  }
  const width = content.readUInt32BE(16);
  const height = content.readUInt32BE(20);
  if (width === 0 || height === 0) return null;
  const passes = interlace === 1 ? INTERLACED : ALL_AT_ONCE;
  return { width, height, depth, color, samples: known.samples, passes };
}

/** The size that a PNG file claims to have. Nothing is decoded. */
export function pngSize(content: Buffer): Size | null {
  return readHeader(content);
}

/**
 * Decode a PNG file. The caller has checked its size. The file is untrusted: what it says about
 * itself decides how much is unpacked, never the data. Throws when it is damaged.
 */
export function readPng(content: Buffer): Pixels {
  const header = readHeader(content);
  if (!header) throw new Error('Not a PNG file that can be read');
  const { width, height, depth, color, samples, passes } = header;
  const chunks = readChunks(content);
  const palette = chunks.get('PLTE')?.[0] ?? Buffer.alloc(0);
  const clear = chunks.get('tRNS')?.[0] ?? null;

  const bits = samples * depth;
  const sizes = passes.map(([left, top, across, down]) => ({
    columns: Math.ceil((width - left) / across),
    rows: Math.ceil((height - top) / down),
  }));
  const rowBytes = (columns: number) => Math.ceil((columns * bits) / 8);
  const expected = sizes.reduce(
    (sum, { columns, rows }) =>
      columns > 0 && rows > 0 ? sum + rows * (rowBytes(columns) + 1) : sum,
    0,
  );
  const raw = inflateSync(Buffer.concat(chunks.get('IDAT') ?? []), {
    maxOutputLength: expected + 1024,
    // Many viewers show a file whose colors are all there and whose checksum is not.
    finishFlush: constants.Z_SYNC_FLUSH,
  });
  // A picture that is only half there would count as looked at.
  if (raw.length < expected) throw new Error('The file ends too early');

  const data = new Uint8Array(width * height * 4);
  const most = 2 ** depth - 1;
  /** A sample with the bits that the file gives it. */
  const sampleAt = (row: Buffer, index: number): number => {
    if (depth === 8) return row[index] as number;
    if (depth === 16) return row.readUInt16BE(index * 2);
    const byte = row[(index * depth) >> 3] as number;
    return (byte >> (8 - depth - ((index * depth) & 7))) & most;
  };
  const toByte = (sample: number) =>
    depth === 8 ? sample : depth === 16 ? sample >> 8 : Math.round((sample * 255) / most);
  /** One color can stand for no color at all, where pixels have no alpha of their own. */
  const clearColor =
    clear && samples !== 2 && samples !== 4 && color !== PALETTE && clear.length >= samples * 2
      ? Array.from({ length: samples }, (_, index) => clear.readUInt16BE(index * 2))
      : null;

  const put = (row: Buffer, column: number, at: number) => {
    const first = sampleAt(row, column * samples);
    if (color === PALETTE) {
      data[at] = palette[first * 3] ?? 0;
      data[at + 1] = palette[first * 3 + 1] ?? 0;
      data[at + 2] = palette[first * 3 + 2] ?? 0;
      data[at + 3] = clear?.[first] ?? 255;
      return;
    }
    const isGray = samples < 3;
    const green = isGray ? first : sampleAt(row, column * samples + 1);
    const blue = isGray ? first : sampleAt(row, column * samples + 2);
    data[at] = toByte(first);
    data[at + 1] = toByte(green);
    data[at + 2] = toByte(blue);
    const isClear =
      clearColor?.[0] === first && (isGray || (clearColor[1] === green && clearColor[2] === blue));
    data[at + 3] =
      samples === 2 || samples === 4
        ? toByte(sampleAt(row, column * samples + samples - 1))
        : isClear
          ? 0
          : 255;
  };

  let at = 0;
  for (const [index, [left, top, across, down]] of passes.entries()) {
    const { columns, rows } = sizes[index] as { columns: number; rows: number };
    if (columns <= 0 || rows <= 0) continue;
    const length = rowBytes(columns);
    let above = Buffer.alloc(length);
    for (let y = 0; y < rows; y += 1) {
      const row = raw.subarray(at + 1, at + 1 + length);
      undoFilter(raw[at] as number, row, above, Math.max(1, bits >> 3));
      const start = (top + y * down) * width + left;
      for (let x = 0; x < columns; x += 1) put(row, x, (start + x * across) * 4);
      above = row;
      at += length + 1;
    }
  }
  return { width, height, data };
}

function readChunks(content: Buffer): Map<string, Buffer[]> {
  const chunks = new Map<string, Buffer[]>();
  let at = START.length;
  for (let count = 0; count < MAX_CHUNKS && at + 8 <= content.length; count += 1) {
    const length = content.readUInt32BE(at);
    const type = content.toString('latin1', at + 4, at + 8);
    if (type === 'IEND') break;
    const known = chunks.get(type);
    const data = content.subarray(at + 8, at + 8 + length);
    if (known) known.push(data);
    else chunks.set(type, [data]);
    at += 12 + length;
  }
  return chunks;
}

/** Each row is stored as the difference to its neighbors, in one of five ways. */
function undoFilter(filter: number, row: Buffer, above: Buffer, step: number): void {
  if (filter === 0) return;
  if (filter > 4) throw new Error('A row has an unknown filter');
  for (let index = 0; index < row.length; index += 1) {
    const left = index >= step ? (row[index - step] as number) : 0;
    const up = above[index] as number;
    const corner = index >= step ? (above[index - step] as number) : 0;
    const guess =
      filter === 1
        ? left
        : filter === 2
          ? up
          : filter === 3
            ? (left + up) >> 1
            : nearest(left, up, corner);
    row[index] = (row[index] as number) + guess;
  }
}

function nearest(left: number, up: number, corner: number): number {
  const guess = left + up - corner;
  const toLeft = Math.abs(guess - left);
  const toUp = Math.abs(guess - up);
  const toCorner = Math.abs(guess - corner);
  if (toLeft <= toUp && toLeft <= toCorner) return left;
  return toUp <= toCorner ? up : corner;
}

/** Write a PNG file with nothing but the colors, three bytes for each pixel. */
export function writePng({ width, height }: Size, colors: Uint8Array): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  const rows = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y += 1) {
    rows.set(colors.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  }
  return Buffer.concat([
    START,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
}
