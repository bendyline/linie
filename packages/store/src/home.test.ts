import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveLinieHome } from './index.ts';

describe('resolveLinieHome', () => {
  it('defaults to .linie in the home directory', () => {
    expect(resolveLinieHome({})).toBe(join(homedir(), '.linie'));
  });

  it('uses LINIE_HOME when it is absolute', () => {
    const home = join(tmpdir(), 'linie-home');
    expect(resolveLinieHome({ LINIE_HOME: home })).toBe(home);
  });

  it('rejects a relative LINIE_HOME, which would depend on the current folder', () => {
    expect(() => resolveLinieHome({ LINIE_HOME: 'relative/path' })).toThrow('absolute path');
  });
});
