import jpeg from 'jpeg-js';
import { pictureFormat } from '../wording/picture-metadata.ts';
import { type Pixels, type Size, pngSize, readPng, writePng } from './png.ts';

/** Raise it when a model would now see something else. */
export const REDRAW_REVISION = 1;

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PIXELS = 20_000_000;
/** An icon has no room for anything that somebody could read. */
const MIN_SIDE = 64;
/** What a model gets of a larger one. Text in a screenshot of a whole screen can still be read. */
const SHOWN_PIXELS = 2_000_000;
/** What the JPEG decoder may take. */
const MAX_MEMORY_MB = 800;

export const NOT_DRAWN = ['small', 'too-large', 'damaged'] as const;

/** A new file with the same colors, or why there is none. */
export type Redrawn =
  | { status: 'drawn'; png: Uint8Array }
  | { status: 'skipped'; why: (typeof NOT_DRAWN)[number] };

/**
 * Decode a PNG or JPEG file here, where a mistake cannot overwrite memory, and write its colors to
 * a new file. The program that runs a model only ever opens the new one (decision 0020).
 */
export function redraw(content: Buffer): Redrawn {
  const format = pictureFormat(content);
  const size = format === 'png' ? pngSize(content) : format === 'jpeg' ? jpegSize(content) : null;
  if (!size) return { status: 'skipped', why: 'damaged' };
  // It goes by what the file says, before anything is decoded.
  if (content.length > MAX_BYTES || size.width * size.height > MAX_PIXELS) {
    return { status: 'skipped', why: 'too-large' };
  }
  if (Math.min(size.width, size.height) < MIN_SIDE) return { status: 'skipped', why: 'small' };
  try {
    const pixels = format === 'png' ? readPng(content) : readJpeg(content);
    const shown = shrink(pixels, SHOWN_PIXELS);
    return { status: 'drawn', png: writePng(shown, shown.colors) };
  } catch {
    return { status: 'skipped', why: 'damaged' };
  }
}

function readJpeg(content: Buffer): Pixels {
  return jpeg.decode(content, {
    useTArray: true,
    maxResolutionInMP: MAX_PIXELS / 1e6,
    maxMemoryUsageInMB: MAX_MEMORY_MB,
  });
}

const MAX_SEGMENTS = 10_000;

/** The size that a JPEG file claims to have. Nothing is decoded. */
export function jpegSize(content: Buffer): Size | null {
  let at = 2;
  for (let count = 0; count < MAX_SEGMENTS && at + 9 <= content.length; count += 1) {
    if (content[at] !== 0xff) return null;
    const marker = content[at + 1] as number;
    if (marker === 0xff) {
      // Filler between two parts.
      at += 1;
      continue;
    }
    // The frame, of any kind. The three others between them are tables.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const height = content.readUInt16BE(at + 5);
      const width = content.readUInt16BE(at + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (marker === 0xda || marker === 0xd9) return null;
    at += 2 + content.readUInt16BE(at + 2);
  }
  return null;
}

/** Behind what is see-through, so that both light and dark text on it can be read. */
const BEHIND = 128;

/**
 * Make a picture smaller, so that it has at most so many pixels, and leave nothing in it
 * see-through. Each new pixel is the mean of what it covers, so thin letters keep their shape.
 */
export function shrink(
  { width, height, data }: Pixels,
  maxPixels: number,
): Size & { colors: Uint8Array } {
  const scale = Math.min(1, Math.sqrt(maxPixels / (width * height)));
  const size = {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
  const across = overlaps(width, size.width);
  const down = overlaps(height, size.height);
  const sums = new Float32Array(size.width * size.height * 3);
  const line = new Float32Array(size.width * 3);
  for (let y = 0; y < height; y += 1) {
    line.fill(0);
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      const alpha = (data[from + 3] as number) / 255;
      const behind = BEHIND * (1 - alpha);
      const to = (across.first[x] as number) * 3;
      const share = across.share[x] as number;
      for (let color = 0; color < 3; color += 1) {
        const value = (data[from + color] as number) * alpha + behind;
        line[to + color] = (line[to + color] as number) + value * share;
        if (share < 1) {
          line[to + 3 + color] = (line[to + 3 + color] as number) + value * (1 - share);
        }
      }
    }
    const share = down.share[y] as number;
    addTo(sums, (down.first[y] as number) * line.length, line, share);
    if (share < 1) addTo(sums, ((down.first[y] as number) + 1) * line.length, line, 1 - share);
  }
  const area = (width / size.width) * (height / size.height);
  const colors = new Uint8Array(sums.length);
  for (let index = 0; index < sums.length; index += 1) {
    colors[index] = Math.min(255, Math.round((sums[index] as number) / area));
  }
  return { ...size, colors };
}

function addTo(sums: Float32Array, at: number, line: Float32Array, share: number): void {
  for (let index = 0; index < line.length; index += 1) {
    sums[at + index] = (sums[at + index] as number) + (line[index] as number) * share;
  }
}

/**
 * For each pixel along one side: the first new pixel that it is part of, and how much of it is in
 * there. The rest is in the next one, as a new pixel is never smaller than an old one.
 */
function overlaps(from: number, to: number): { first: Uint32Array; share: Float32Array } {
  const step = from / to;
  const first = new Uint32Array(from);
  const share = new Float32Array(from).fill(1);
  for (let index = 0; index < from; index += 1) {
    const target = Math.min(to - 1, Math.floor(index / step));
    first[index] = target;
    const inside = (target + 1) * step - index;
    if (inside < 1 - 1e-6 && target + 1 < to) share[index] = inside;
  }
  return { first, share };
}
