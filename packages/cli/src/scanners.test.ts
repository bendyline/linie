import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeScanner } from '@bendyline/linie-engine';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createProgram } from './index.ts';

let scratch: string;
let project: string;
let fake: FakeScanner;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-cli-scanners-')));
  project = join(scratch, 'project');
  mkdirSync(project);
  writeFileSync(join(project, 'a.js'), 'x("fake_abcdef123456")');
  fake = new FakeScanner();
});

afterEach(() => rmSync(scratch, { recursive: true, force: true }));

async function linie(...args: string[]): Promise<string> {
  let output = '';
  const program = createProgram({
    home: join(scratch, 'home'),
    fetch: fake.fetch,
    scanners: [fake.scanner],
    sandbox: fake.sandbox,
    write: (text) => {
      output += text;
    },
  });
  await program.parseAsync(args, { from: 'user' });
  return output;
}

it('adds a scanner, checks with it and removes it', async () => {
  expect(await linie('scanners', 'list')).toContain('(not added, ');
  expect(await linie('scan', project)).not.toContain('Gitleaks');

  expect(await linie('scanners', 'add', 'gitleaks')).toContain('Added Gitleaks');
  expect(await linie('scanners', 'list')).toContain('(added ');
  const output = await linie('scan', project, '--fail-on', 'high');
  expect(output).toContain('checked 1 of 1 file\n');
  expect(output).toContain('1 finding: 1 high');
  expect(process.exitCode).toBe(1);
  process.exitCode = 0;
  const json = JSON.parse(await linie('scan', project, '--json'));
  expect(json.scanners).toMatchObject([{ id: 'gitleaks', files: 1, checked: 1 }]);

  await linie('scanners', 'remove', 'gitleaks');
  expect(await linie('scan', project)).toContain('No findings');
});

it('says why a scanner did not run', async () => {
  await linie('scanners', 'add', 'gitleaks');
  fake.refuses = 'This computer has no sandbox';
  const output = await linie('scan', project);
  expect(output).toContain('checked 0 of 1 file\n');
  expect(output).toContain('1 file not checked by Gitleaks: This computer has no sandbox');
});

it('knows only its own scanners', async () => {
  await expect(linie('scanners', 'add', '../evil')).rejects.toThrow('Linie knows no scanner');
  expect(fake.requests).toEqual([]);
});
