import { describe, expect, it } from 'vitest';
import { cpuMsOf } from '../test-cpu.ts';
import { isTranslation } from './collect.ts';

describe('paths of translations', () => {
  it.each([
    'locales/sv.json',
    'src/i18n/de/texts.json',
    'app/lang/messages.fr.yml',
    'translations/site/pages-pt_br.json',
  ])('knows %s', (path) => {
    expect(isTranslation(path)).toBe(true);
  });

  it.each(['locales/en.json', 'src/de/index.ts', 'i18n/index.ts', 'locales//sv.json'])(
    'passes over %s',
    (path) => {
      expect(isTranslation(path)).toBe(false);
    },
  );

  it.each([
    ['dashes', `i18n/${'a-'.repeat(120)}!`],
    ['folders', `${'i18n/a-/'.repeat(500)}!`],
  ])('is not stalled by a path with many %s', (_what, path) => {
    expect(cpuMsOf(() => isTranslation(path))).toBeLessThan(1_000);
  });
});
