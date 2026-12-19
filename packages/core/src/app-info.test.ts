import { describe, expect, it } from 'vitest';
import { AppInfoSchema } from './index.ts';

describe('AppInfoSchema', () => {
  it('accepts a name and version', () => {
    const info = { name: 'Linie', version: '1.2.3' };
    expect(AppInfoSchema.parse(info)).toEqual(info);
  });

  it('rejects unknown fields', () => {
    const result = AppInfoSchema.safeParse({ name: 'Linie', version: '1.2.3', extra: true });
    expect(result.success).toBe(false);
  });
});
