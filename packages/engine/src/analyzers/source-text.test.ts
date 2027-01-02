import { describe, expect, it } from 'vitest';
import { cpuMsOf } from '../test-cpu.ts';
import { type Rule, SourceText, linesAround } from './source-text.ts';

const around = (text: string, line: number) => {
  const lines = text.split('\n');
  return linesAround(line, (at) => lines[at - 1]);
};
const RULE: Rule = {
  ...{ id: 'a/b', severity: 'low', confidence: 'low', title: 'A', detail: '', cwe: null },
};

describe('linesAround', () => {
  it('looks at three lines on each side, and not at the line itself', () => {
    const text = '0\n1\n2\n3\nhere\n5\n6\n7\n8';
    const usual = around(text, 5);
    expect(usual).toMatch(/^[0-9a-f]{16}$/);
    for (const same of ['here', '0', '8']) {
      expect(around(text.replace(same, 'x'), 5), same).toBe(usual);
    }
    for (const other of ['1', '3', '5', '7']) {
      expect(around(text.replace(other, 'x'), 5), other).not.toBe(usual);
    }
    // Before is not after.
    expect(around('a\nhere', 2)).not.toBe(around('here\na', 1));
  });

  it('skips empty lines and indentation, but does not search forever', () => {
    expect(around('a\n\n\n  here\n\t\n    b', 4)).toBe(around('a\nhere\nb', 2));
    expect(around(`a${'\n'.repeat(50)}here`, 51)).toBe(around('here', 1));
  });

  it('cannot confirm a guess at a secret that a report hides', () => {
    const at = (password: string) => around(`db("postgres://me:${password}@db.example")\nhere`, 2);
    expect(at('tr0ub4dor')).toBe(at('tr0ub-4dr'));
    expect(at('tr0ub4dor')).not.toBe(at('much-longer-than-that'));
  });
});

describe('SourceText', () => {
  const report = (text: string, line: number, rule = RULE) => {
    const source = new SourceText(text);
    source.reportLine(rule, line, 'x');
    return source.findings[0]?.around;
  };

  it('says the same about a line as the lines themselves', () => {
    const text = 'one\ntwo\n\nhere\nthree\nfour';
    for (let line = 1; line <= 6; line++) expect(report(text, line)).toBe(around(text, line));
  });

  it('takes all of the file for a rule about all of it', () => {
    const rule: Rule = { ...RULE, id: 'suppression/config-file' };
    const text = `here\n${'\n'.repeat(100)}far away\n`;
    expect(report(text, 1, rule)).not.toBe(report(text.replace('far', 'not'), 1, rule));
    expect(report(text, 1, rule)).toBe(report(text.replaceAll('\n', '\r\n'), 1, rule));
  });

  it('stays quick on a file made to be slow', () => {
    // The largest file that is checked, as few and as many lines, with findings everywhere.
    for (const unit of ['eval(x) ', 'eval(x)\n', '\n']) {
      const source = new SourceText(unit.repeat((4 * 1024 * 1024) / unit.length));
      const start = performance.now();
      for (let id = 0; id < 40; id++) {
        for (let line = 1; line <= 25; line++) {
          source.reportLine({ ...RULE, id: `a/${id}` }, Math.min(line, source.lines), 'x');
        }
      }
      expect(performance.now() - start).toBeLessThan(2000);
    }
  });

  it('quotes the line at an offset, or the part near it when the line is long', () => {
    const evidenceAt = (text: string, offset: number) => {
      const source = new SourceText(text);
      source.report(RULE, offset);
      return source.findings[0]?.evidence;
    };
    const text = '\none\ntwo';
    expect([0, 1, 3, 4, 5, 7].map((offset) => evidenceAt(text, offset))).toEqual([
      '',
      'one',
      'one',
      'one',
      'two',
      'two',
    ]);
    const long = `a\n${'b'.repeat(1_000)}here${'c'.repeat(1_000)}\nd`;
    expect(evidenceAt(long, 1_002)).toMatch(/^b{40}herec+…?$/);
  });

  it('stays quick when a check goes on reporting on one long line', () => {
    const source = new SourceText('x'.repeat(4 * 1024 * 1024));
    const spent = cpuMsOf(() => {
      for (let i = 0; i < 100_000; i++) source.report(RULE, i * 40);
    });
    expect(spent).toBeLessThan(5_000);
  });
});
