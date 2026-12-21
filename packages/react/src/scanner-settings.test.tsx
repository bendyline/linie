import type { ScannerState } from '@bendyline/linie';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ScannerList } from './scanner-settings.tsx';

const SCANNER: ScannerState = {
  id: 'gitleaks',
  name: 'Gitleaks',
  version: '8.0.0',
  what: 'Finds secrets.',
  origin: 'github.com/gitleaks/gitleaks',
  license: 'MIT',
  downloadBytes: 8_000_000,
  since: null,
  problem: null,
};

const show = (change: Partial<ScannerState>, busy: 'gitleaks' | null = null) =>
  renderToStaticMarkup(
    <ScannerList
      scanners={[{ ...SCANNER, ...change }]}
      busy={busy}
      onAdd={() => {}}
      onRemove={() => {}}
    />,
  );

it('offers a scanner with the size of its download', () => {
  const html = show({});
  expect(html).toContain('Version 8.0.0, 8.0 MB to download');
  expect(html).toContain('Add Gitleaks…');
  expect(html).not.toContain('Remove');
});

it('offers to remove one that was added, and to add it again when it cannot run', () => {
  const since = Date.now();
  expect(show({ since })).toContain('Remove Gitleaks');
  expect(show({ since })).not.toContain('Add Gitleaks');
  const broken = show({ since, problem: 'It is not on this computer yet' });
  expect(broken).toContain('It is not on this computer yet.');
  expect(broken).toContain('Add Gitleaks…');
  expect(broken).toContain('Remove Gitleaks');
});

it('offers nothing where the scanner cannot run', () => {
  const html = show({ downloadBytes: null, problem: 'Linie can run it only on a Mac so far' });
  expect(html).toContain('Linie can run it only on a Mac so far.');
  expect(html).not.toContain('<button');
});

it('takes no second click while it works', () => {
  expect(show({}, 'gitleaks')).toContain('disabled=""');
});
