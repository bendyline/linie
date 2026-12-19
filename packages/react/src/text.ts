import type { Place, ScanProgress } from '@bendyline/linie';

export function amount(value: number, singular: string, plural = `${singular}s`): string {
  return `${value.toLocaleString()} ${value === 1 ? singular : plural}`;
}

export function progressText({ stage, done, total }: ScanProgress): string {
  if (stage === 'reading') return `Reading files: ${done.toLocaleString()}`;
  if (stage === 'downloading' && total === null) {
    return `Reading the site: ${amount(done, 'file')}`;
  }
  const verb = {
    downloading: 'Getting packages',
    checking: 'Checking files',
    reviewing: 'Reviewing files with a model',
    rechecking: 'Looking again with the files around',
    assessing: 'Assessing the project',
  }[stage];
  if (total === null) return `${verb}…`;
  return `${verb}: ${done.toLocaleString()} of ${total.toLocaleString()}`;
}

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

export function ago(time: number, now = Date.now()): string {
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  for (const [unit, length] of UNITS) {
    const value = Math.round((time - now) / length);
    if (value !== 0) return format.format(value, unit);
  }
  return 'just now';
}

export const PLACE_NAMES: Record<Place, string> = {
  source: 'Source code',
  test: 'Tests and examples',
  vendored: 'Third-party code',
  generated: 'Built or generated files',
};
