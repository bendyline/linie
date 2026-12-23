/** What the file of a picture says about where it was taken, and by whom. */
export interface PictureDetail {
  what: 'position' | 'person' | 'device';
  /** What it says, for people. A position is rounded to about a kilometer. */
  text: string;
}

// Pictures come from strangers too. Every loop here ends after so many steps, and every read
// stays inside the bytes that are there.
const MAX_SEGMENTS = 1_000;
const MAX_ENTRIES = 200;
const MAX_TEXT = 200;
const MAX_XMP = 256 * 1024;
const MAX_DETAILS = 10;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function pictureFormat(content: Buffer): 'jpeg' | 'png' | null {
  if (content.length > 3 && content.readUIntBE(0, 3) === 0xffd8ff) return 'jpeg';
  return content.subarray(0, PNG.length).equals(PNG) ? 'png' : null;
}

/** Read what a JPEG or PNG file says about itself. The picture is never decoded. */
export function pictureDetails(content: Buffer): PictureDetail[] {
  const format = pictureFormat(content);
  const blocks =
    format === 'jpeg' ? jpegBlocks(content) : format === 'png' ? pngBlocks(content) : [];
  const details = new Map<string, PictureDetail>();
  for (const block of blocks) {
    const found =
      block.kind === 'exif'
        ? fromExif(block.data)
        : block.kind === 'xmp'
          ? fromXmp(block.data.toString('utf8', 0, MAX_XMP))
          : named(block.kind, block.data.toString('utf8', 0, MAX_TEXT * 4));
    for (const detail of found) {
      // Exif and XMP often say the same.
      details.set(
        detail.what === 'position' ? 'position' : `${detail.what} ${detail.text}`,
        detail,
      );
      if (details.size >= MAX_DETAILS) return [...details.values()];
    }
  }
  return [...details.values()];
}

interface Block {
  /** `person` is plain text with the name of one. */
  kind: 'exif' | 'xmp' | 'person';
  data: Buffer;
}

const EXIF = Buffer.from('Exif\0\0', 'latin1');
const XMP = Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1');

function* jpegBlocks(content: Buffer): Generator<Block> {
  let at = 2;
  for (let count = 0; count < MAX_SEGMENTS && at + 4 <= content.length; count += 1) {
    if (content[at] !== 0xff) return;
    const marker = content[at + 1] as number;
    // The picture itself starts here, or the file ends.
    if (marker === 0xda || marker === 0xd9) return;
    const length = content.readUInt16BE(at + 2);
    if (length < 2) return;
    const data = content.subarray(at + 4, at + 2 + length);
    if (marker === 0xe1 && startsWith(data, EXIF)) {
      yield { kind: 'exif', data: data.subarray(EXIF.length) };
    } else if (marker === 0xe1 && startsWith(data, XMP)) {
      yield { kind: 'xmp', data: data.subarray(XMP.length) };
    }
    at += 2 + length;
  }
}

function* pngBlocks(content: Buffer): Generator<Block> {
  let at = PNG.length;
  for (let count = 0; count < MAX_SEGMENTS && at + 12 <= content.length; count += 1) {
    const length = content.readUInt32BE(at);
    const type = content.toString('latin1', at + 4, at + 8);
    if (type === 'IEND') return;
    const data = content.subarray(at + 8, at + 8 + length);
    if (type === 'eXIf') yield { kind: 'exif', data };
    else if (type === 'tEXt' || type === 'iTXt') yield* pngText(type, data);
    at += 12 + length;
  }
}

function* pngText(type: 'tEXt' | 'iTXt', data: Buffer): Generator<Block> {
  const end = data.indexOf(0);
  if (end < 1 || end > 79) return;
  const keyword = data.toString('latin1', 0, end);
  let from = end + 1;
  if (type === 'iTXt') {
    // Compressed text stays unread: unpacking it is not worth the risk.
    if (data[from] !== 0) return;
    const language = data.indexOf(0, from + 2);
    const translated = language === -1 ? -1 : data.indexOf(0, language + 1);
    if (translated === -1) return;
    from = translated + 1;
  }
  const value = data.subarray(from);
  if (keyword === 'XML:com.adobe.xmp') yield { kind: 'xmp', data: value };
  else if (keyword === 'Author') yield { kind: 'person', data: value };
}

const startsWith = (data: Buffer, start: Buffer) => data.subarray(0, start.length).equals(start);

/** The fields of Exif that say something about a person, in the parts that they are in. */
const NAMES: Readonly<Record<number, PictureDetail['what']>> = {
  315: 'person', // Artist
  316: 'device', // HostComputer
  40093: 'person', // XPAuthor, as Windows writes it
  42032: 'person', // CameraOwnerName
};
const EXIF_PART = 0x8769;
const GPS_PART = 0x8825;
const ASCII = 2;
const RATIONAL = 5;
const SIZES: Readonly<Record<number, number>> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };

interface Entry {
  type: number;
  data: Buffer;
}

function* fromExif(data: Buffer): Generator<PictureDetail> {
  if (data.length < 8) return;
  const order = data.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return;
  const isLittle = order === 'II';
  const u16 = (at: number) => (isLittle ? data.readUInt16LE(at) : data.readUInt16BE(at));
  const u32 = (from: Buffer, at = 0) => (isLittle ? from.readUInt32LE(at) : from.readUInt32BE(at));

  const readPart = (start: number): Map<number, Entry> => {
    const entries = new Map<number, Entry>();
    if (start < 8 || start + 2 > data.length) return entries;
    const count = Math.min(u16(start), MAX_ENTRIES);
    for (let index = 0; index < count; index += 1) {
      const at = start + 2 + index * 12;
      if (at + 12 > data.length) break;
      const type = u16(at + 2);
      const size = (SIZES[type] ?? 0) * u32(data, at + 4);
      const from = size <= 4 ? at + 8 : u32(data, at + 8);
      if (size === 0 || from + size > data.length) continue;
      entries.set(u16(at), { type, data: data.subarray(from, from + size) });
    }
    return entries;
  };
  const partAt = (entry: Entry | undefined) =>
    entry && entry.data.length >= 4 ? readPart(u32(entry.data)) : new Map<number, Entry>();

  const main = readPart(u32(data, 4));
  for (const part of [main, partAt(main.get(EXIF_PART))]) {
    for (const [tag, { type, data: value }] of part) {
      const what = NAMES[tag];
      if (!what) continue;
      yield* named(what, value.toString(type === ASCII ? 'utf8' : 'utf16le', 0, MAX_TEXT * 4));
    }
  }

  const gps = partAt(main.get(GPS_PART));
  const degrees = (tag: number, reference: number) => {
    const entry = gps.get(tag);
    if (entry?.type !== RATIONAL || entry.data.length < 24) return null;
    const [whole = 0, minutes = 0, seconds = 0] = [0, 8, 16].map((at) => {
      const under = u32(entry.data, at + 4);
      return under === 0 ? 0 : u32(entry.data, at) / under;
    });
    const value = whole + minutes / 60 + seconds / 3600;
    return /^[SW]/.test(gps.get(reference)?.data.toString('latin1') ?? '') ? -value : value;
  };
  yield* position(degrees(2, 1), degrees(4, 3));
}

function* position(latitude: number | null, longitude: number | null): Generator<PictureDetail> {
  if (latitude === null || longitude === null) return;
  // Cameras without a signal write zeros.
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || (!latitude && !longitude)) return;
  yield { what: 'position', text: `${latitude.toFixed(2)}, ${longitude.toFixed(2)}` };
}

function* named(what: PictureDetail['what'], text: string): Generator<PictureDetail> {
  const clean = text
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
    .trim()
    .slice(0, MAX_TEXT);
  if (/[\p{L}\p{N}]/u.test(clean)) yield { what, text: clean };
}

/** `59,54.6N`, or degrees as a number. */
function degreesInXmp(text: string | undefined): number | null {
  const match = /^(\d{1,3}),(\d{1,2}(?:\.\d{1,12})?)([NSEW])$/.exec(text ?? '');
  if (!match) return null;
  const value = Number(match[1]) + Number(match[2]) / 60;
  return match[3] === 'S' || match[3] === 'W' ? -value : value;
}

function* fromXmp(text: string): Generator<PictureDetail> {
  const fieldIn = (name: string) =>
    new RegExp(`\\b${name}(?:="([^"<]{1,${MAX_TEXT}})"|>([^<]{1,${MAX_TEXT}})<)`).exec(text);
  const creators = /<dc:creator>\s{0,200}<rdf:Seq>\s{0,200}<rdf:li[^>]{0,100}>([^<]{1,200})</.exec(
    text,
  );
  if (creators?.[1]) yield* named('person', creators[1]);
  for (const name of ['aux:OwnerName', 'exifEX:CameraOwnerName', 'tiff:Artist']) {
    const match = fieldIn(name);
    if (match) yield* named('person', match[1] ?? match[2] ?? '');
  }
  const [latitude, longitude] = ['exif:GPSLatitude', 'exif:GPSLongitude'].map((name) => {
    const match = fieldIn(name);
    return degreesInXmp(match?.[1] ?? match?.[2]);
  });
  yield* position(latitude ?? null, longitude ?? null);
}
