import { execFile } from 'node:child_process';

const BINARY = '/usr/bin/wkhtmltopdf';

/** Always these. The page comes in on stdin and the PDF goes out on stdout. */
const ARGS = [
  '--quiet',
  '--disable-javascript',
  '--disable-local-file-access',
  '--disable-external-links',
  '--no-images',
  '--page-size',
  'A4',
  '--encoding',
  'utf-8',
  '-',
  '-',
];

const TIMEOUT_MS = 20_000;
const MAX_PDF_BYTES = 5 * 1024 * 1024;

/** Turns a page that we built ourselves into a PDF. */
export function htmlToPdf(html: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      BINARY,
      ARGS,
      { encoding: 'buffer', maxBuffer: MAX_PDF_BYTES, timeout: TIMEOUT_MS, env: {} },
      (error, stdout) => {
        if (error) reject(new Error('The PDF could not be made', { cause: error }));
        else resolve(stdout);
      },
    );
    child.stdin?.on('error', () => {
      // The program ended before it had read everything. The callback above reports that.
    });
    child.stdin?.end(html, 'utf8');
  });
}
