import { describe, expect, it } from 'vitest';
import { Invalid, cleanFileName, email, integer, listOf, optional, text } from '../src/validation/text.js';

describe('text', () => {
  it('trims and keeps what is within bounds', () => {
    expect(text({ min: 1, max: 10 })('  pump ', 'title')).toBe('pump');
  });

  it('names the field that is wrong', () => {
    try {
      text({ min: 1, max: 10 })('', 'title');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(Invalid);
      expect((error as Invalid).field).toBe('title');
    }
  });

  it('refuses what is not text, and what is too long', () => {
    expect(() => text({ max: 3 })(12, 'note')).toThrow(Invalid);
    expect(() => text({ max: 3 })('four', 'note')).toThrow(Invalid);
  });
});

describe('email', () => {
  it('lowers the case of an address', () => {
    expect(email()('Info@Example.COM', 'email')).toBe('info@example.com');
  });

  it('refuses what cannot be an address', () => {
    for (const wrong of ['', 'info', 'info@', 'a b@example.com', 'a@b', 'a@example.com, c@example.com']) {
      expect(() => email()(wrong, 'email')).toThrow(Invalid);
    }
  });
});

describe('lists and numbers', () => {
  it('checks every item of a list', () => {
    const quantities = listOf(integer({ min: 1, max: 9 }), { max: 3 });
    expect(quantities([1, 2], 'lines')).toEqual([1, 2]);
    expect(() => quantities([1, 20], 'lines')).toThrow(Invalid);
    expect(() => quantities([1, 2, 3, 4], 'lines')).toThrow(Invalid);
    expect(() => quantities([], 'lines')).toThrow(Invalid);
  });

  it('lets an optional field be missing', () => {
    expect(optional(integer({ min: 1, max: 9 }))(undefined, 'days')).toBeUndefined();
    expect(() => integer({ min: 1, max: 9 })('3', 'days')).toThrow(Invalid);
  });
});

describe('cleanFileName', () => {
  it('keeps the last part of a path', () => {
    expect(cleanFileName('C:\\photos\\boiler.jpg')).toBe('boiler.jpg');
    expect(cleanFileName('../../report.pdf')).toBe('report.pdf');
  });

  it('gives a name to what has none', () => {
    expect(cleanFileName('')).toBe('file');
    expect(cleanFileName('..')).toBe('file');
  });
});
