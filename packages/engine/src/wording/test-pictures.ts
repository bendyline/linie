/** Files of pictures for tests, with only the parts that say something about them. */

export function jpeg(...segments: readonly Buffer[]): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...segments, Buffer.from([0xff, 0xda, 0, 2])]);
}

export function segment(marker: number, start: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(start, 'latin1'), data]);
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

export function png(...chunks: readonly Buffer[]): Buffer {
  const start = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([start, ...chunks, chunk('IEND', Buffer.alloc(0))]);
}

/** Without a checksum, which nothing here looks at. */
export function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
}

type Degrees = readonly [degrees: number, minutes: number, seconds: number];

export interface ExifOptions {
  artist?: string;
  computer?: string;
  owner?: string;
  latitude?: Degrees;
  longitude?: Degrees;
  west?: boolean;
  isLittle?: boolean;
}

/** What cameras write: a main part, one about the exposure and one about the position. */
export function exif({ isLittle = true, ...options }: ExifOptions): Buffer {
  const u16 = (value: number) => {
    const data = Buffer.alloc(2);
    if (isLittle) data.writeUInt16LE(value);
    else data.writeUInt16BE(value);
    return data;
  };
  const u32 = (value: number) => {
    const data = Buffer.alloc(4);
    if (isLittle) data.writeUInt32LE(value);
    else data.writeUInt32BE(value);
    return data;
  };
  type Field = [tag: number, type: number, count: number, data: Buffer];
  const text = (tag: number, value: string | undefined): Field[] =>
    value === undefined ? [] : [[tag, 2, value.length + 1, Buffer.from(`${value}\0`)]];
  const degrees = (tag: number, value: Degrees | undefined): Field[] =>
    value ? [[tag, 5, 3, Buffer.concat(value.flatMap((part) => [u32(part), u32(1)]))]] : [];

  /** One part, for a place in the file. What does not fit in four bytes goes after it. */
  const part = (fields: readonly Field[], at: number): Buffer => {
    const after = at + 2 + fields.length * 12 + 4;
    const rest: Buffer[] = [];
    let size = 0;
    const entries = fields.map(([tag, type, count, data]) => {
      const isShort = data.length <= 4;
      const value = isShort
        ? Buffer.concat([data, Buffer.alloc(4 - data.length)])
        : u32(after + size);
      if (!isShort) {
        rest.push(data);
        size += data.length;
      }
      return Buffer.concat([u16(tag), u16(type), u32(count), value]);
    });
    return Buffer.concat([u16(fields.length), ...entries, u32(0), ...rest]);
  };
  const main = (exposureAt: number, positionAt: number): Field[] => [
    ...text(0x013b, options.artist),
    ...text(0x013c, options.computer),
    [0x8769, 4, 1, u32(exposureAt)],
    [0x8825, 4, 1, u32(positionAt)],
  ];
  const exposureAt = 8 + part(main(0, 0), 8).length;
  const exposure = part(text(0xa430, options.owner), exposureAt);
  const positionAt = exposureAt + exposure.length;
  const position = part(
    [
      ...text(1, 'N'),
      ...degrees(2, options.latitude),
      ...text(3, options.west ? 'W' : 'E'),
      ...degrees(4, options.longitude),
    ],
    positionAt,
  );
  const start = Buffer.concat([Buffer.from(isLittle ? 'II' : 'MM'), u16(42), u32(8)]);
  return Buffer.concat([start, part(main(exposureAt, positionAt), 8), exposure, position]);
}
