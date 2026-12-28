// Draws the app icon: the INI of the wordmark, two towers with a gate between them.
// Run `node packages/desktop/scripts/make-icons.mjs` after changing a measure or color.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

const GROUND = '#1d4e60';
const STONE = '#f3efe4';

/**
 * In whole pixels, so that every edge is sharp: the stone beside a tower's
 * notch, the notch, the space between letters, a side of the gate, its opening,
 * the height of the gate, and how much lower the towers are. The opening starts
 * as low as the notches end. Windows asks for 20, 24 and 28 on screens at 125,
 * 150 and 175%. Larger icons are the last one, enlarged.
 *
 * There is no water as in the wordmark. It would push the letters up, out of
 * line with text next to the icon.
 */
const MEASURES = {
  16: [1, 1, 1, 2, 2, 10, 1],
  20: [1, 2, 1, 2, 2, 12, 2],
  24: [1, 2, 2, 3, 2, 14, 2],
  28: [2, 2, 2, 3, 2, 16, 2],
  32: [2, 2, 2, 4, 2, 18, 3],
  40: [3, 2, 2, 5, 2, 22, 3],
  48: [3, 3, 3, 6, 4, 26, 4],
  64: [4, 4, 4, 8, 4, 36, 6],
};

/** The stone, as rectangles: x, y, width and height. */
function shapes(size) {
  const drawn = MEASURES[size] ? size : 64;
  const [stone, notch, space, side, opening, height, step] = MEASURES[drawn].map(
    (measure) => (measure * size) / drawn,
  );
  const tower = 2 * stone + notch;
  const gate = 2 * side + opening;
  const width = 2 * (tower + space) + gate;
  const left = (size - width) / 2;
  const right = left + width - tower;
  const middle = left + tower + space;
  const top = (size - height) / 2;
  const roof = top + step;
  const tall = height - step;
  return [
    ...[left, right].flatMap((x) => [
      [x, roof, stone, tall],
      [x + stone, roof + notch, notch, tall - notch],
      [x + stone + notch, roof, stone, tall],
    ]),
    [middle, top, side, height],
    [middle + side, top, opening, step + notch],
    [middle + side + opening, top, side, height],
  ];
}

function svg(size) {
  const path = shapes(size).map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h-${w}z`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" fill="${GROUND}"/>
  <path fill="${STONE}" d="${path.join('')}"/>
</svg>
`;
}

/** The icon as a block in the middle of an image. What is around the block stays transparent. */
function png(size, block = size, corner = 0) {
  const margin = (size - block) / 2;
  const pixels = Buffer.alloc(size * size * 4);
  const paint = (x, y, color, alpha) => {
    const value = Number.parseInt(color.slice(1), 16) * 256 + alpha;
    pixels.writeUInt32BE(value, ((y + margin) * size + x + margin) * 4);
  };
  for (let y = 0; y < block; y++) {
    for (let x = 0; x < block; x++) {
      paint(x, y, GROUND, Math.round(255 * inside(x, y, block, corner)));
    }
  }
  for (const [left, top, width, height] of shapes(block)) {
    for (let y = top; y < top + height; y++) {
      for (let x = left; x < left + width; x++) paint(x, y, STONE, 255);
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6], 8); // 8 bits for each of red, green, blue and alpha
  // Every row starts with a byte that says it is not filtered.
  const rows = Array.from({ length: size }, (_, y) => [
    Buffer.alloc(1),
    pixels.subarray(y * size * 4, (y + 1) * size * 4),
  ]);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows.flat()), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** How much of a pixel lies within the rounded corners, from 0 to 1. */
function inside(x, y, size, corner) {
  const steps = 8;
  const beyond = (value) => Math.max(corner - value, value - (size - corner), 0);
  let hits = 0;
  for (let n = 0; n < steps * steps; n++) {
    const right = beyond(x + ((n % steps) + 0.5) / steps);
    const down = beyond(y + (Math.floor(n / steps) + 0.5) / steps);
    if (Math.hypot(right, down) <= corner) hits += 1;
  }
  return hits / steps ** 2;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, check]);
}

/** A Windows icon: a list of sizes, and then a PNG for each. */
function ico(sizes) {
  const images = sizes.map((size) => png(size));
  const list = Buffer.alloc(6 + 16 * sizes.length);
  list.writeUInt16LE(1, 2);
  list.writeUInt16LE(sizes.length, 4);
  let offset = list.length;
  for (const [index, image] of images.entries()) {
    const entry = 6 + 16 * index;
    list.set([sizes[index] % 256, sizes[index] % 256], entry); // 0 stands for 256
    list.writeUInt16LE(1, entry + 4);
    list.writeUInt16LE(32, entry + 6);
    list.writeUInt32LE(image.length, entry + 8);
    list.writeUInt32LE(offset, entry + 12);
    offset += image.length;
  }
  return Buffer.concat([list, ...images]);
}

const save = (name, data) => writeFileSync(resolve(import.meta.dirname, '../assets', name), data);
// Linie is blocky, so on Windows and Linux its icon is a plain square.
save('icon.svg', svg(64));
save('icon.png', png(1024));
save('icon.ico', ico([...Object.keys(MEASURES).map(Number), 256]));
// Linux menus look for the sizes that they draw, and some ignore one that is larger.
mkdirSync(resolve(import.meta.dirname, '../assets/icons'), { recursive: true });
for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) {
  save(`icons/${size}x${size}.png`, png(size));
}
// On a Mac, every app has round corners and some space around it. Apple's block is 824 pixels
// wide. This one is 832, because that is a multiple of 64, which keeps the edges sharp.
save('icon-mac.png', png(1024, 832, 182));
