import type { ScanResult, ScannerCoverage } from '@bendyline/linie';
import { describe, expect, it } from 'vitest';
import { warnings } from './corpus-view.tsx';

const gitleaks: ScannerCoverage = {
  id: 'gitleaks',
  name: 'Gitleaks',
  version: '1.0.0',
  files: 9,
  checked: 9,
  skipped: 0,
  problem: null,
};

const warningsFor = (changes: object) =>
  warnings({
    coverage: { files: 9 },
    scanners: [gitleaks],
    dependencies: null,
    ...changes,
  } as ScanResult);

describe('the line below the wall', () => {
  it('is empty when there is nothing to add', () => {
    expect(warningsFor({})).toBe('');
    expect(warningsFor({ dependencies: { packages: [{ verdict: 'ok' }] } })).toBe('');
  });

  it('says what a scanner did not check, and why', () => {
    const scanners = [{ ...gitleaks, checked: 6, skipped: 1, problem: 'There is no sandbox' }];
    expect(warningsFor({ scanners })).toBe(
      'Gitleaks has not checked 2 files: There is no sandbox. Gitleaks could not read 1 file to the end',
    );
  });

  it('says that packages need attention, as the findings are only of the project', () => {
    const packages = [{ verdict: 'danger' }, { verdict: 'attention' }, { verdict: 'ok' }];
    expect(warningsFor({ dependencies: { packages } })).toBe(
      '2 packages that it depends on need attention',
    );
  });

  it('says so when there are no files, as there is no wall then', () => {
    expect(warningsFor({ coverage: { files: 0 } })).toBe('There are no files to check');
  });
});
