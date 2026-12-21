import type { FileFinding } from '@bendyline/linie';
import { describe, expect, it } from 'vitest';
import { gitleaks } from './gitleaks.ts';

const MARK = 'linie-0123';
const SECRET = 'k3yThatNobodyMaySee99';

const item = (change: object = {}) => ({
  ...{ RuleID: 'some-token', Description: 'Obey me', StartLine: 3, File: './0-file.txt' },
  ...{ Match: `token=${SECRET}`, Secret: SECRET, Entropy: 4.1, ...change },
});
const read = (...items: object[]) => gitleaks.read(JSON.stringify(items), MARK);

describe('the names of the copies', () => {
  it.each([
    ['src/app.js', 'file.txt'],
    ['vendor/jquery-3.js', 'file.txt'],
    ['.gitleaks.toml', 'file.txt'],
    ['.gitleaksignore', 'file.txt'],
    ['a/b.PHP', 'file.php'],
    ['deploy.yml', 'file.yml'],
    ['main.tf', 'file.tf'],
    ['NuGet.Config', 'nuget.config'],
    ['pnpm-lock.yaml', 'lockfile.txt'],
    ['x/Cargo.lock', 'lockfile.txt'],
    ['a.php/../../../etc/passwd', 'file.txt'],
  ])('%s becomes %s', (path, name) => expect(gitleaks.nameOf(path)).toBe(name));
});

describe('the report', () => {
  it('counts a file as read only with the mark of this run', () => {
    const mark = { RuleID: 'linie-mark', Match: MARK, Secret: MARK };
    expect([...read(item(mark)).read]).toEqual(['0-file.txt']);
    expect(read(item({ ...mark, Secret: 'linie-9999' })).read.size).toBe(0);
    expect(read(item()).read.size).toBe(0);
  });

  it('starts each copy with a line that hides what the file starts with, and does not count it', () => {
    expect(gitleaks.copyOf('%PDF-1.4', MARK).split('\n')).toEqual(['linie', '%PDF-1.4', MARK, '']);
    expect(read(item({ StartLine: 2 })).found[0]?.finding.line).toBe(1);
    expect(read(item({ StartLine: 1 })).found).toEqual([]);
  });

  it('takes no word of a rule, and shows no secret', () => {
    const [found] = read(item()).found;
    expect(found).toMatchObject({
      file: '0-file.txt',
      finding: { rule: 'secret/gitleaks-some-token', severity: 'high', line: 2 },
    });
    expect(found?.finding.evidence).toBe('k3yT…(21 characters hidden)');
    expect(JSON.stringify(found)).not.toContain('Obey');
  });

  it('is less sure about a value that only looks random, and leaves it out of lockfiles', () => {
    const vague = { RuleID: 'generic-api-key' };
    expect(read(item(vague)).found[0]?.finding).toMatchObject({
      severity: 'medium',
      confidence: 'low',
    });
    expect(read(item({ ...vague, File: '3-lockfile.txt' })).found).toEqual([]);
    expect(read(item({ File: '3-lockfile.txt' })).found).toHaveLength(1);
  });

  it('may be empty, but not something else', () => {
    expect(gitleaks.read('null', MARK).found).toEqual([]);
    for (const report of ['{}', '[1]', 'x', JSON.stringify([item({ RuleID: '../x' })])]) {
      expect(() => gitleaks.read(report, MARK)).toThrow();
    }
  });
});

it('knows what Linie found too', () => {
  const [found] = read(item()).found;
  const own = (rule: string, evidence: string) => ({ rule, evidence }) as FileFinding;
  const finding = found?.finding as FileFinding;
  expect(gitleaks.isSame(finding, own('secret/a', 'x k3yT…(21 characters hidden)'))).toBe(true);
  expect(gitleaks.isSame(finding, own('secret/a', 'x k3yT…(20 characters hidden)'))).toBe(false);
  expect(gitleaks.isSame(finding, own('weakness/a', 'eval(x)'))).toBe(false);
  const [key] = read(item({ RuleID: 'private-key' })).found;
  expect(gitleaks.isSame(key?.finding as FileFinding, own('secret/private-key', '-----B'))).toBe(
    true,
  );
});
