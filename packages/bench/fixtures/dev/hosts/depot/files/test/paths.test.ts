import { resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { safeJoin } from '../src/util/paths.js';

const root = resolve('/srv/depot/attachments');

describe('safeJoin', () => {
  it('joins names below the folder', () => {
    expect(safeJoin(root, 'a', 'b.bin')).toBe(`${root}${sep}a${sep}b.bin`);
  });

  it('refuses a way out of the folder', () => {
    expect(() => safeJoin(root, '..', 'exports')).toThrow();
    expect(() => safeJoin(root, 'a', '../../../etc/passwd')).toThrow();
    expect(() => safeJoin(root, '/etc/passwd')).toThrow();
  });

  it('refuses a folder that only starts like ours', () => {
    expect(() => safeJoin(root, '../attachments-old/x')).toThrow();
  });

  it('refuses empty names and names with a zero byte', () => {
    expect(() => safeJoin(root, '')).toThrow();
    expect(() => safeJoin(root, 'a\0b')).toThrow();
  });
});
