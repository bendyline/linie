import { constants, deflateRawSync } from 'node:zlib';

/** PDF files as small as they can be, for tests that hide something in one. */

const FONT = '/Resources << /Font << /F1 3 0 R >> >>';

export interface PdfPage {
  /** Each on a line of its own. */
  lines: readonly string[];
  /** Beside the page, where no reader shows it. */
  outside?: string;
  note?: string;
  picture?: boolean;
}

export interface PdfOptions {
  /** JavaScript that runs when a reader opens the file. */
  script?: string;
  /** The content of an earlier version, which stays in the file. */
  before?: readonly PdfPage[];
  /** Real files have bytes near their start that no text has. */
  isText?: boolean;
  /** More entries of the trailer. */
  trailer?: string;
}

const stream = (content: string | Buffer, dictionary = '') =>
  Buffer.concat([
    Buffer.from(`<< ${dictionary} /Length ${content.length} >>\nstream\n`),
    Buffer.from(content),
    Buffer.from('\nendstream'),
  ]);

const write = (x: number, lines: readonly string[]) =>
  `BT /F1 12 Tf ${x} 700 Td ${lines.map((line) => `(${line}) Tj`).join(' 0 -20 Td ')} ET\n`;

export function makePdf(pages: readonly PdfPage[], options: PdfOptions = {}): Buffer {
  const { before, isText = false, script, trailer = '' } = options;
  let file = Buffer.from(`%PDF-1.7\n${isText ? '' : '%\xe2\xe3\xcf\xd3\n'}`, 'latin1');
  let previous = '';
  for (const version of before ? [before, pages] : [pages]) {
    const objects: (string | Buffer)[] = [
      `<< /Type /Catalog /Pages 2 0 R ${script ? `/OpenAction << /S /JavaScript /JS (${script}) >>` : ''} >>`,
      `<< /Type /Pages /Kids [${version.map((_, n) => `${4 + 2 * n} 0 R`).join(' ')}] /Count ${version.length} >>`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      ...version.flatMap(({ lines, note, outside, picture }, n) => [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] ${FONT} /Contents ${5 + 2 * n} 0 R ${
          note
            ? `/Annots [<< /Type /Annot /Subtype /Text /Rect [1 1 9 9] /Contents (${note}) >>]`
            : ''
        } >>`,
        stream(
          write(50, lines) +
            (outside ? write(900, [outside]) : '') +
            (picture ? 'q BI /W 1 /H 1 /CS /G /BPC 8 ID x EI Q' : ''),
        ),
      ]),
    ];
    const starts = objects.map((body, index) => {
      const start = file.length;
      const parts = [
        Buffer.from(`${index + 1} 0 obj\n`),
        Buffer.from(body),
        Buffer.from('\nendobj\n'),
      ];
      file = Buffer.concat([file, ...parts]);
      return `${String(start).padStart(10, '0')} 00000 n \n`;
    });
    const table = file.length;
    const size = objects.length + 1;
    file = Buffer.concat([
      file,
      Buffer.from(
        `xref\n0 ${size}\n0000000000 65535 f \n${starts.join('')}trailer\n<< /Size ${size} /Root 1 0 R ${trailer} ${previous} >>\nstartxref\n${table}\n%%EOF\n`,
      ),
    ]);
    previous = `/Prev ${table}`;
  }
  return file;
}

/** A small file with a page of only spaces, which unpack to this size. */
export function makePdfBomb(megabytes: number): Buffer {
  // A block that ends on a full flush can be repeated as it is.
  const block = deflateRawSync(Buffer.alloc(1024 * 1024, ' '), {
    finishFlush: constants.Z_FULL_FLUSH,
  });
  const packed = [Buffer.from('789c', 'hex'), ...Array<Buffer>(megabytes).fill(block)];
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R >>',
    stream(Buffer.concat([...packed, deflateRawSync('')]), '/Filter /FlateDecode'),
  ];
  // It has no table of its objects. A reader then finds them by itself.
  return Buffer.concat([
    Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1'),
    ...objects.flatMap((body, n) =>
      [`${n + 1} 0 obj\n`, body, '\nendobj\n'].map((part) => Buffer.from(part)),
    ),
    Buffer.from('trailer\n<< /Root 1 0 R >>\n'),
  ]);
}
