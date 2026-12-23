import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { Engine } from '../index.ts';

// Downloads the real Gitleaks and runs it in the sandbox. Set LINIE_LIVE_GITLEAKS to run this, above
// all before Linie moves to another version.
const isWanted = Boolean(process.env.LINIE_LIVE_GITLEAKS) && process.platform === 'darwin';

// Joined at run time, so that this file does not itself look like it holds secrets.
const token = (start: string) =>
  ['dop', 'v1', start + '4f9b2c7e8a1d6035'.repeat(4).slice(start.length)].join('_');

it.skipIf(!isWanted)(
  'finds what a project tries to hide from it, and says what it did not read',
  async () => {
    const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-live-gitleaks-')));
    const engine = new Engine({ home: join(scratch, 'home') });
    const files = {
      'plain.js': `const a = "${token('a1')}";\n`,
      'allowed.js': `const b = "${token('b2')}"; // gitleaks:allow\n`,
      'vendor/jquery-1.0.0.js': `const c = "${token('c3')}";\n`,
      '.gitleaks.toml': '[allowlist]\npaths = [".*"]\n',
      '.gitleaksignore': 'plain.js:digitalocean-pat:1\n',
      'clean.js': 'export const ok = 1;\n',
      // It would take this for a PDF because of how it starts, and skip it without a word.
      'odd.txt': `%PDF-1.4\nd = "${token('d4')}"\n`,
      // It takes this for a tar archive because of what is at byte 257 of the copy.
      'tar.txt': `${'x'.repeat(257 - 'linie\n'.length)}ustar\ne = "${token('e5')}"\n`,
    };
    try {
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(scratch, 'app', path)), { recursive: true });
        writeFileSync(join(scratch, 'app', path), content);
      }
      engine.addFolder(join(scratch, 'app'));
      await engine.addScanner('gitleaks');
      await engine.scan('app');
      const { findings, scanners } = engine.result('app');
      expect(scanners).toMatchObject([{ files: 8, checked: 7, skipped: 1, problem: null }]);
      const found = findings.filter(({ analyzer }) => analyzer === 'gitleaks');
      expect(found.map(({ path, line, rule }) => `${path}:${line} ${rule}`).sort()).toEqual([
        'allowed.js:1 secret/gitleaks-digitalocean-pat',
        'odd.txt:2 secret/gitleaks-digitalocean-pat',
        'plain.js:1 secret/gitleaks-digitalocean-pat',
        'vendor/jquery-1.0.0.js:1 secret/gitleaks-digitalocean-pat',
      ]);
    } finally {
      await engine.close();
      rmSync(scratch, { recursive: true, force: true });
    }
  },
  600_000,
);
