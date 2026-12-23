import { describe, expect, it } from 'vitest';
import { pageOf, paged } from '../src/util/pagination.js';

describe('pageOf', () => {
  it('starts at the beginning with fifty rows', () => {
    expect(pageOf({})).toEqual({ limit: 50, offset: 0 });
  });

  it('takes what the query says, within bounds', () => {
    expect(pageOf({ limit: '20', offset: '40' })).toEqual({ limit: 20, offset: 40 });
    expect(pageOf({ limit: '5000' })).toEqual({ limit: 200, offset: 0 });
    expect(pageOf({ limit: '0' })).toEqual({ limit: 1, offset: 0 });
  });

  it('ignores what is not a whole number', () => {
    expect(pageOf({ limit: '-3', offset: '1e9' })).toEqual({ limit: 50, offset: 0 });
    expect(pageOf({ limit: ['10', '20'] })).toEqual({ limit: 50, offset: 0 });
  });
});

describe('paged', () => {
  it('knows that there is more from one extra row', () => {
    expect(paged([1, 2, 3], { limit: 2, offset: 4 })).toEqual({ items: [1, 2], next: 6 });
  });

  it('ends when the rows run out', () => {
    expect(paged([1, 2], { limit: 2, offset: 4 })).toEqual({ items: [1, 2], next: null });
  });
});
