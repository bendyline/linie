import { resolveLinieHome } from '@bendyline/linie-store';
import { describe, expect, it } from 'vitest';
import { createEngine } from './index.js';

describe('createEngine', () => {
  it('uses the given data directory', () => {
    expect(createEngine({ home: '/data/linie' }).home).toBe('/data/linie');
  });

  it('falls back to the default data directory', () => {
    expect(createEngine().home).toBe(resolveLinieHome());
  });
});

describe('subpath exports', () => {
  it('resolve', async () => {
    await expect(
      Promise.all([
        import('@bendyline/linie-engine/analyzers'),
        import('@bendyline/linie-engine/ai'),
        import('@bendyline/linie-engine/report'),
      ]),
    ).resolves.toHaveLength(3);
  });
});
