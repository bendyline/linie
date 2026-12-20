import { describe, expect, it } from 'vitest';
import { formatMoney, isCurrency, totalOf } from '../src/util/money.js';
import { isoDay, nextDay, parseDay } from '../src/util/time.js';

describe('money', () => {
  it('writes cents as an amount', () => {
    expect(formatMoney(123456, 'EUR')).toBe('EUR 1234.56');
    expect(formatMoney(5, 'USD')).toBe('USD 0.05');
    expect(formatMoney(-250, 'GBP')).toBe('-GBP 2.50');
  });

  it('adds up the lines of an invoice', () => {
    expect(
      totalOf([
        { description: 'Hours', quantity: 3, unitCents: 6500 },
        { description: 'Pump', quantity: 1, unitCents: 18900 },
      ]),
    ).toBe(38400);
    expect(totalOf([])).toBe(0);
  });

  it('knows the currencies we invoice in', () => {
    expect(isCurrency('EUR')).toBe(true);
    expect(isCurrency('eur')).toBe(false);
    expect(isCurrency(undefined)).toBe(false);
  });
});

describe('days', () => {
  it('reads a day and nothing that only looks like one', () => {
    expect(parseDay('2026-03-09')?.toISOString()).toBe('2026-03-09T00:00:00.000Z');
    expect(parseDay('2026-02-30')).toBeNull();
    expect(parseDay('2026-3-9')).toBeNull();
    expect(parseDay(20260309)).toBeNull();
  });

  it('steps over the end of a month', () => {
    const last = parseDay('2026-01-31');
    expect(last && isoDay(nextDay(last))).toBe('2026-02-01');
  });
});
