import { describe, expect, it } from 'vitest';
import { csvCell, csvRow, toCsv } from '../src/util/csv.js';

describe('csvCell', () => {
  it('leaves plain words alone', () => {
    expect(csvCell('Boiler check')).toBe('Boiler check');
    expect(csvCell(12)).toBe('12');
  });

  it('writes nothing for a missing value', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  it('quotes commas, quotes and line breaks', () => {
    expect(csvCell('Smits, garage')).toBe('"Smits, garage"');
    expect(csvCell('the "old" pump')).toBe('"the ""old"" pump"');
    expect(csvCell('line one\nline two')).toBe('"line one\nline two"');
  });

  it('keeps a spreadsheet from reading a cell as a formula', () => {
    expect(csvCell('=SUM(A1:A9)')).toBe("'=SUM(A1:A9)");
    expect(csvCell('+31 30 123 45 67')).toBe("'+31 30 123 45 67");
    expect(csvCell('@home')).toBe("'@home");
  });
});

describe('toCsv', () => {
  it('ends every line the way spreadsheets expect', () => {
    expect(toCsv(['A', 'B'], [['1', '2']])).toBe('A,B\r\n1,2\r\n');
  });

  it('writes a header for an empty day', () => {
    expect(toCsv(['Reference'], [])).toBe('Reference\r\n');
    expect(csvRow(['a', null, 3])).toBe('a,,3');
  });
});
